'use strict';
/* Сбор счётчиков — веб-приложение для монтажника.
   Данные хранятся в IndexedDB телефона; выгрузка — Excel (ExcelJS) в формате «Таблица счётчиков». */

const APP_VER = '1.9.37';
const PADDLE_READY = 'paddle-v6-small';
const RES = ['Тепло', 'ГВС', 'ХВС', 'Электро'];
const TABLE_NO = { 'Тепло': 1, 'ГВС': 2, 'ХВС': 3, 'Электро': 4 };
const CHAN_TABLE_NO = 5;
const KEY = 'meters.v1';
const $ = id => document.getElementById(id);
const abs = p => new URL(p, location.href).href;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DEF = {
  addr: '', worker: '',
  blds: ['Дом'], // подсказки для поля «Строение» (адрес / ЖК); секция выбирается отдельно
  types: ['Квартира', 'Офис', 'Ресторан', 'Фитнес', 'Мед.кабинет', 'МОП', 'ПУИ', 'С/У', 'Душевая'],
  meterTypes: [], // типы приборов учёта для ресурса «Электро»
  // Электро: типы счётчиков разные (8–15 цифр) — по умолчанию без маски, любое число от 6 цифр
  masks: { 'Тепло': '########', 'ГВС': '##_#######?', 'ХВС': '##_#######?', 'Электро': '' },
  pad: 3, sort: 'num', scanMode: 'auto', ocrEngine: 'paddle',
  bldAddr: {}, // строение → адрес для строки 1 Excel (из загруженного файла)
  recs: [], channels: [], ord: 0,
  cur: { res: 'Тепло', bld: 'Дом-Секция 1', type: 'Квартира', name: '001', meterType: '', riser: '1', floor: '1' },
};

// Старый ключ читается только при первом переносе. Версия и строки меняются в одной транзакции.
let S = structuredClone(DEF);
let revision = 0, pendingWrite = Promise.resolve(), prefsTimer;
class StaleState extends Error {
  constructor() { super('Данные изменились в другой вкладке. Обновите страницу и повторите правку.'); }
}
function normalizeState(data) {
  if (!Array.isArray(data.recs)) throw new Error('В копии нет списка счётчиков');
  const st = { ...structuredClone(DEF), ...data, masks: { ...DEF.masks, ...data.masks }, cur: { ...DEF.cur, ...data.cur } };
  for (const r of ['ГВС', 'ХВС']) if (st.masks[r] === '##_########') st.masks[r] = DEF.masks[r];
  st.blds = [...new Set((st.blds || []).map(b => splitBld(b).name).filter(Boolean))];
  st.meterTypes = normalizeMeterTypes([...(Array.isArray(st.meterTypes) ? st.meterTypes : []), ...st.recs.map(meterTypeOf)]);
  return st;
}
const PDB = {
  db: null,
  open() {
    if (this.db) return this.db;
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open('meterPhotos', 2);
      request.onupgradeneeded = () => {
        for (const name of ['p', 'records', 'meta']) {
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
        }
      };
      request.onblocked = () => { $('lockMsg').textContent = 'Для обновления базы закройте другие вкладки программы.'; };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); this.db = null; };
        resolve(db);
      };
    }).catch(e => { this.db = null; throw e; });
    return this.db;
  },
  async transaction(names, mode, run) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let result, failure;
      const abort = error => { failure = error; tx.abort(); };
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(failure || tx.error || new Error('Операция отменена'));
      try { result = run(tx, abort); } catch (e) { abort(e); }
    });
  },
  get(id) {
    return this.transaction(['p'], 'readonly', tx => {
      const read = tx.objectStore('p').get(id);
      return () => read.result;
    });
  },
  version() {
    return this.transaction(['meta'], 'readonly', tx => {
      const read = tx.objectStore('meta').get('current');
      return () => read.result?.revision;
    });
  },
  read() {
    return this.transaction(['meta', 'records'], 'readonly', tx => {
      const meta = tx.objectStore('meta').get('current'), rows = tx.objectStore('records').getAll();
      return () => meta.result && { revision: meta.result.revision, state: { ...meta.result.fields, recs: rows.result } };
    });
  },
  // Ключ строки — её позиция в массиве. Обычная запись обновляет только одну строку.
  commit(expected, fields, { all, row, photos, remove, clearPhotos } = {}) {
    return this.transaction(['meta', 'records', 'p'], 'readwrite', (tx, abort) => {
      const meta = tx.objectStore('meta'), rows = tx.objectStore('records'), pics = tx.objectStore('p');
      const current = meta.get('current');
      current.onsuccess = () => {
        try {
          if ((current.result?.revision || 0) !== expected) return abort(new StaleState());
          if (all) {
            rows.clear();
            all.forEach((value, i) => rows.add(value, i));
          } else if (row) rows.put(row[1], row[0]);
          if (clearPhotos) pics.clear();
          if (remove) pics.delete(remove);
          if (photos) for (const [id, file] of photos) {
            if (!(file instanceof Blob) || !file.size) throw new Error('Пустой снимок. Повторите съёмку.');
            pics.put(file, id);
          }
          meta.put({ revision: expected + 1, fields }, 'current');
        } catch (e) { abort(e); }
      };
      return () => expected + 1;
    });
  }
};
async function loadProject() {
  let snapshot = await PDB.read();
  if (!snapshot) {
    const raw = localStorage.getItem(KEY);
    const state = raw ? normalizeState(JSON.parse(raw)) : structuredClone(DEF);
    const { recs, ...fields } = state;
    let migrated = false;
    try {
      await PDB.commit(0, fields, { all: recs });
      migrated = true;
    } catch (e) { if (!(e instanceof StaleState)) throw e; }
    snapshot = await PDB.read();
    if (migrated && raw && snapshot.revision === 1 && JSON.stringify(snapshot.state.recs) === JSON.stringify(recs) && localStorage.getItem(KEY) === raw) {
      localStorage.removeItem(KEY);
    }
  }
  S = normalizeState(snapshot.state);
  revision = snapshot.revision;
}
function persist(change = {}) {
  clearTimeout(prefsTimer); prefsTimer = null;
  const { recs, ...fields } = S;
  const meta = structuredClone(fields);
  const task = pendingWrite.then(async () => { revision = await PDB.commit(revision, meta, change); });
  pendingWrite = task.catch(() => {});
  return task;
}
async function save(change) {
  try { await persist(change); renderHeader(); return true; }
  catch (e) { toast('Не удалось сохранить: ' + e.message, 7000); return false; }
}
// Смена полей формы не переписывает весь дом. Быстрые изменения объединяем.
function savePrefs() {
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(() => save(), 120);
}
window.addEventListener('pagehide', () => { if (started && prefsTimer) save(); });


/* ---------------- утилиты ---------------- */
function toast(t, ms = 2000) {
  const el = $('toast'); el.classList.remove('act'); el.textContent = t; el.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('on'), ms);
}
/* уведомление с кнопкой «Отменить» */
function toastUndo(t, undo, ms = 6000) {
  const el = $('toast');
  el.innerHTML = `<span>${esc(t)}</span><button type="button">Отменить</button>`;
  el.classList.add('on', 'act');
  el.querySelector('button').onclick = async () => {
    if (savingReading || SC.processing || photoBusy) return;
    el.classList.remove('on', 'act'); clearTimeout(toast._t);
    savingReading = Promise.resolve().then(undo);
    updateSaveButtons();
    try { await savingReading; }
    catch (e) { toast('Не удалось отменить запись: ' + e.message, 7000); }
    finally { savingReading = null; updateSaveButtons(); }
  };
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('on', 'act'), ms);
}
// «Деловой»: тихий тик раз в 960 мс и два восходящих тона при распознавании.
const scanAudio = { context: null, search: null, success: null, source: null, owner: null };
function addScanTone(buffer, offset, duration, frequency, volume) {
  const rate = buffer.sampleRate, samples = buffer.getChannelData(0);
  const start = Math.round(offset * rate);
  for (let i = 0; i < Math.round(duration * rate); i++) {
    const t = i / rate, phase = 2 * Math.PI * frequency * t;
    const attack = Math.sin(Math.min(1, t / .008) * Math.PI / 2) ** 2;
    const release = Math.sin(Math.min(1, (duration - t) / .028) * Math.PI / 2) ** 2;
    samples[start + i] = volume * attack * release * Math.exp(-19 * t) *
      (.8 * Math.sin(phase) + .2 * Math.sin(2 * phase));
  }
}
function prepareScanAudio() {
  try {
    if (!scanAudio.context) {
      const context = new (window.AudioContext || window.webkitAudioContext)();
      const buffer = seconds => context.createBuffer(1, Math.round(seconds * 44100), 44100);
      scanAudio.search = buffer(.96);
      addScanTone(scanAudio.search, .12, .075, 720, .16);
      scanAudio.success = buffer(.285);
      addScanTone(scanAudio.success, 0, .09, 880, .33);
      addScanTone(scanAudio.success, .125, .16, 1174.66, .35);
      scanAudio.context = context;
    }
    if (scanAudio.context.state !== 'running') scanAudio.context.resume().catch(() => {});
  } catch { /* Сканер работает и на устройствах без Web Audio. */ }
}
function stopScanAudio() {
  scanAudio.owner = null;
  if (scanAudio.source) {
    scanAudio.source.stop();
    scanAudio.source.disconnect();
    scanAudio.source = null;
  }
}
function playScanAudio(buffer, loop) {
  if (!scanAudio.context || document.hidden) return;
  try {
    const source = scanAudio.context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(scanAudio.context.destination);
    source.onended = () => {
      if (scanAudio.source === source) { source.disconnect(); scanAudio.source = null; }
    };
    source.start();
    scanAudio.source = source;
  } catch { /* Недоступное аудиоустройство не прерывает распознавание. */ }
}
function startScanAudio(owner) {
  stopScanAudio();
  scanAudio.owner = owner;
  playScanAudio(scanAudio.search, true);
}
function finishScanAudio(owner, found) {
  if (scanAudio.owner !== owner) return;
  stopScanAudio();
  if (found) playScanAudio(scanAudio.success, false);
}
function ask(title, html, yes = 'Да', no = 'Отмена') {
  return new Promise(res => {
    const d = $('dlgConfirm');
    $('cTitle').textContent = title; $('cText').innerHTML = html;
    $('cYes').textContent = yes; $('cNo').textContent = no;
    $('cYes').disabled = yes === null;
    $('cYes').style.display = yes === null ? 'none' : '';
    d.returnValue = '';
    d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true });
    d.showModal();
  });
}
const natCmp = (a, b) => String(a).localeCompare(String(b), 'ru', { numeric: true });
function roomNameKey(value) {
  const name = String(value ?? '').trim();
  return /^\d+$/.test(name) ? name.replace(/^0+(?=\d)/, '') : name;
}
function padName(s) {
  s = roomNameKey(s);
  return (/^\d+$/.test(s) && S.pad > 0) ? s.padStart(S.pad, '0') : s;
}
const maskOf = res => (S.masks[res] || '').trim();
/* Маска номера: # — обязательная цифра, ? — необязательная цифра (номера разной длины),
   остальные символы ставятся как есть. «##_#######?»: 20_3969714 и 24_13989086. */
const maskReq = m => (m.match(/#/g) || []).length;
const maskOpt = m => (m.match(/\?/g) || []).length;
const fitsLen = (d, m) => d.length >= maskReq(m) && d.length <= maskReq(m) + maskOpt(m);
const reEsc = c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const maskHint = m => m.replace(/#/g, '0').replace(/\?/g, '(0)');
function maskRe(m) {
  if (!m) return null;
  return new RegExp('^' + m.split('').map(c => c === '#' ? '\\d' : c === '?' ? '\\d?' : reEsc(c)).join('') + '$');
}
/* для поиска в распознанном тексте: разделители маски могут быть прочитаны как _ - . пробел или пропущены */
function looseRe(m) {
  return new RegExp('(?<!\\d)' + m.split('').map(c => c === '#' ? '(\\d)' : c === '?' ? '(\\d?)' : /[ _\-.:/]/.test(c) ? '[ _\\-.:/]?' : reEsc(c)).join('') + '(?!\\d)', 'g');
}
function applyMask(digits, m) {
  if (!m || !fitsLen(digits, m)) return digits;
  let i = 0, extra = digits.length - maskReq(m), out = '';
  for (const c of m) {
    if (c === '#') out += digits[i++];
    else if (c === '?') { if (extra > 0) { out += digits[i++]; extra--; } }
    else out += c;
  }
  return out;
}
function fitsMask(num, res) { const re = maskRe(maskOf(res)); return !re || re.test(num); }
/* приводим ручной ввод к маске: «24-13989086» / «24 1398 9086» → «24_13989086» */
function normalizeNum(v, res) {
  v = String(v ?? '').trim().replace(/\s+/g, '');
  if (!v) return '';
  const m = maskOf(res);
  if (m && !fitsMask(v, res)) {
    const d = v.replace(/\D/g, '');
    if (fitsLen(d, m) && /^[\d\-_.\/]+$/.test(v)) return applyMask(d, m);
  }
  return v;
}
/* показания с дисплея (00000346) и прочие числа с ведущими нулями номером не считаем */
const looksLikeReading = d => /^000/.test(d);
/* поиск номеров в распознанном тексте */
function extractNums(text, res) {
  const m = maskOf(res);
  text = String(text);
  const groups = [], hits = [];
  for (const line of text.split(/\n+/)) {
    for (const g of (line.match(/\d(?:[ \-_.]?\d)*/g) || [])) {
      const d = g.replace(/\D/g, '');
      if (d.length >= 4) groups.push(d);
    }
    if (m) for (const mm of line.matchAll(looseRe(m))) {
      const d = mm.slice(1).join('');
      if (fitsLen(d, m) && !looksLikeReading(d)) hits.push(applyMask(d, m));
    }
  }
  const uniq = [...new Set(groups)];
  if (!hits.length) // запасной путь: цифры, разорванные пробелами
    for (const d of uniq) if ((m ? fitsLen(d, m) : d.length >= 6) && !looksLikeReading(d)) hits.push(applyMask(d, m));
  return { hits: [...new Set(hits)], all: uniq };
}
function locationOf(r) {
  return {
    riser: String(r.riser ?? '').trim(),
    floor: String(r.floor ?? '').trim(),
  };
}
const placeKey = (r, resource = r.res) => JSON.stringify([resource, r.bld, r.type, roomNameKey(r.name)]);
function placeLabel(r) {
  const { riser, floor } = locationOf(r);
  return [`${r.type && r.type !== 'Квартира' ? r.type + ' ' : 'кв. '}${padName(r.name)}`, riser && 'ст. ' + riser, floor && 'эт. ' + floor].filter(Boolean).join(' · ');
}
function sameLocation(a, b) {
  const x = locationOf(a), y = locationOf(b);
  return x.riser === y.riser && x.floor === y.floor;
}
// В старом шаблоне у места может быть пустая строка без стояка или этажа.
function matchesSlot(r, p) {
  const loc = locationOf(r);
  return (!loc.riser || loc.riser === p.riser) && (!loc.floor || loc.floor === p.floor);
}
function availableSlot(slots, p) {
  const compatible = slots.filter(r => matchesSlot(r, p));
  return compatible.find(r => sameLocation(r, p)) ||
    compatible.find(r => locationOf(r).riser || locationOf(r).floor) || compatible[0];
}

function sortRecs(arr) {
  const places = new Map(arr.map(record => [record, splitBld(record.bld)]));
  const sectionNumber = place => place.sec ? Number(place.sec) : Number.MAX_SAFE_INTEGER;
  const placeType = record => record.type === 'Квартира' ? 0 : 1;
  return arr.slice().sort((a, b) => {
    const first = places.get(a), second = places.get(b);
    const sectionOrder = natCmp(first.name, second.name) ||
      first.name.localeCompare(second.name, 'ru') ||
      sectionNumber(first) - sectionNumber(second);
    if (sectionOrder) return sectionOrder;

    const entryOrder = a.ord - b.ord;
    if (S.sort === 'entry') return entryOrder;
    return placeType(a) - placeType(b) ||
      natCmp(a.type, b.type) || natCmp(a.name, b.name) || entryOrder;
  });
}
// Разделители цифрового номера могут отличаться в Excel и на наклейке.
// Ведущие нули номера прибора значимы, у номера квартиры — нет.
function serialKey(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  const s = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  return /^\d+(?:[-_.\/]+\d+)+$/.test(s) ? s.replace(/\D/g, '') : s;
}
function apartmentKey(r) {
  const type = String(r.type || '').trim();
  const room = roomNameKey(r.name);
  if (!room || (type && !/^(?:квартира|кв\.?)$/i.test(type))) return '';
  const { name, sec } = splitBld(r.bld);
  return JSON.stringify([name.replace(/\s+/g, ' ').toUpperCase(), sec, room.toUpperCase()]);
}
function numberMatch(place, num, exceptId) {
  const key = serialKey(num);
  if (!key) return;
  const here = apartmentKey(place);
  let first;
  for (const row of S.recs) {
    if (!row.num || (exceptId != null && row.id === exceptId) || serialKey(row.num) !== key) continue;
    const other = here && apartmentKey(row);
    if (other && other !== here) return { row, conflict: true };
    first ??= { row, conflict: false };
  }
  return first;
}
const meterLocation = r => [r.res, r.bld, placeLabel(r)].filter(Boolean).join(', ');
function matchText(match) {
  return (match.conflict ? 'Номер уже в другой квартире' : 'Уже записан') + ' — ' + meterLocation(match.row);
}
async function confirmMatch(match, place, num) {
  if (!match.conflict) return ask('Повтор номера',
    `Номер <b>${esc(num)}</b> уже записан.<br>${esc(meterLocation(match.row))}<br><br>Сохранить ещё раз?`, 'Сохранить повтор');
  await ask('Номер уже в другой квартире',
    `Счётчик <b>${esc(num)}</b><br><br>Уже записан<br><b>${esc(meterLocation(match.row))}</b><br><br>` +
    `Вы выбрали<br><b>${esc(meterLocation(place))}</b><br><br>Проверьте номер или место установки.`, null, 'Вернуться к проверке');
  return false;
}
// Второй адрес нужен, если в старой базе уже есть совпадения.
// Индекс строится за один проход даже для больших файлов.
function numberIndex(rows) {
  const index = new Map();
  for (const row of rows) {
    const key = serialKey(row.num);
    if (!key) continue;
    let group = index.get(key);
    if (!group) {
      index.set(key, { count: 1, first: row });
      continue;
    }
    if (++group.count === 2) group.address = apartmentKey(group.first);
    const address = apartmentKey(row);
    if (!address) continue;
    if (!group.address) { group.first = row; group.address = address; }
    else if (address !== group.address) group.other = row;
  }
  return index;
}
function importConflicts(incoming, append) {
  const index = numberIndex(append ? S.recs.concat(incoming) : incoming);
  const conflicts = new Map();
  for (const row of incoming) {
    const key = serialKey(row.num), group = index.get(key);
    if (!group?.other || conflicts.has(key)) continue;
    const address = apartmentKey(row);
    if (!address) continue;
    const other = group.address === address ? group.other : group.first;
    conflicts.set(key, [row, other]);
  }
  return conflicts;
}
function conflictSummary(conflicts) {
  const examples = [...conflicts.values()].map(([row, other]) =>
    `<b>${esc(row.num)}</b><br>${esc(meterLocation(row))}<br>${esc(meterLocation(other))}`);
  const more = examples.length > 3
    ? `<details><summary>Остальные совпадения (${examples.length - 3})</summary>${examples.slice(3).join('<br><br>')}</details>` : '';
  return `Номеров в разных квартирах — <b>${conflicts.size}</b>.<br><br>${examples.slice(0, 3).join('<br><br>')}${more}`;
}
function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

/* Тип ПУ хранится отдельно от типа места и используется только для электросчётчиков. */
function meterTypeOf(r) { return r.res === 'Электро' ? String(r.meterType || '').trim() : ''; }
function normalizeMeterTypes(items) { return [...new Set(items.map(x => String(x || '').trim()).filter(Boolean))]; }
function allMeterTypes() { return normalizeMeterTypes([...(S.meterTypes || []), ...S.recs.map(meterTypeOf), S.cur.meterType || '']); }
function rememberMeterType(value) {
  if (value && !S.meterTypes.includes(value)) S.meterTypes.push(value);
}
function meterTypeNote(r) { const t = meterTypeOf(r); return t ? `<div class="muted">Тип ПУ: ${esc(t)}</div>` : ''; }
function renderMeterTypes() {
  fillSelect($('inMeterType'), allMeterTypes(), S.cur.meterType || '', '<option value="">Не указан</option>');
  $('inMeterTypeBox').hidden = S.cur.res !== 'Электро';
  $('meterTypeList').innerHTML = allMeterTypes().map(t => `<option value="${esc(t)}">`).join('');
}
function saveMeterTypes(notify = true) {
  const before = S.meterTypes;
  S.meterTypes = normalizeMeterTypes($('meterTypes').value.split(/\r?\n/));
  if (notify) save().then(ok => { if (ok) toast('Типы ПУ сохранены'); });
  else if (JSON.stringify(before) !== JSON.stringify(S.meterTypes)) savePrefs();
  $('meterTypes').value = S.meterTypes.join('\n');
  renderMeterTypes();

  return true;
}
function renderEditMeterType() {
  $('eMeterTypeBox').hidden = $('eRes').value !== 'Электро';
  $('meterTypeList').innerHTML = allMeterTypes().map(t => `<option value="${esc(t)}">`).join('');
}


/* «говорящее» имя файла: ХВС_Дом-Секция-1_кв012_24_13989086 */
function photoBase(r) {
  const clean = s => String(s || '').replace(/[\\/:*?"<>|№,;]+/g, '-').trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const place = (!r.type || r.type === 'Квартира') ? 'кв' + clean(r.name) : clean(r.type) + (r.name ? '_' + clean(r.name) : '');
  return [r.res, clean(r.bld), place, clean(r.num) || 'без-номера'].filter(Boolean).join('_');
}
async function toJpeg(src, w, h, max = 1600, q = 0.8) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', q));
}
/* подпись на самом фото — привязка сохранится, даже если файл переименуют */
async function stampPhoto(blob, r) {
  try {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const fs = Math.max(16, Math.round(c.width / 38));
    const d = new Date(r.ts || Date.now());
    const lines = [`${r.res} · ${r.bld} · ${placeLabel(r)}`, `№ ${r.num || '—'} · ${d.toLocaleString('ru-RU')}${S.worker ? ' · ' + S.worker : ''}`];
    const ad = sheetAddr(bldNameOf(r));
    if (ad && ad !== bldNameOf(r)) lines.unshift(ad);
    const h = Math.round(fs * 1.35 * lines.length + fs * 0.6);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, c.height - h, c.width, h);
    g.fillStyle = '#fff'; g.font = `600 ${fs}px system-ui, sans-serif`; g.textBaseline = 'top';
    lines.forEach((t, i) => g.fillText(t, Math.round(fs * 0.5), c.height - h + Math.round(fs * 0.3) + i * Math.round(fs * 1.35), c.width - fs));
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
  } catch (e) { console.warn(e); return blob; }
}
let pending = null; // фото, снятое до сохранения записи
function setPending(blob) {
  if (pending && pending.url) URL.revokeObjectURL(pending.url);
  pending = blob ? { blob, url: URL.createObjectURL(blob) } : null;
  renderPending();
}
function renderPending() {
  const box = $('photoBox');
  if (!pending) { box.innerHTML = ''; return; }
  const p = Object.assign(curPlace(), { num: normalizeNum($('inNum').value, S.cur.res) });
  box.innerHTML = `<img src="${pending.url}" data-view="1" alt="Фото"><div class="pn"><span class="muted">Фото сохранится как</span><br>${esc(photoBase(p))}.jpg</div><button type="button" id="photoDrop">✕</button>`;
}
function viewPhoto(url) { $('photoViewImg').src = url; $('photoView').classList.add('on'); }

/* ---------------- шапка / вкладки ---------------- */
function renderHeader() {
  // шапка — по текущему строению (адрес / ЖК): у каждого строения свой Excel
  const b = splitBld(S.cur.bld).name, nb = buildingNames().length;
  $('hdrTitle').textContent = sheetAddr(b) || 'Сбор счётчиков';
  const mine = S.recs.filter(r => bldNameOf(r) === b);
  const parts = RES.map(res => {
    const all = mine.filter(r => r.res === res);
    if (!all.length) return null;
    return `${res} ${all.filter(r => r.num).length}/${all.length}`;
  }).filter(Boolean);
  $('hdrSub').textContent = (parts.length ? parts.join(' · ') : 'в этом строении записей нет') + (nb > 1 ? ` · строений: ${nb}` : '');
}
let curView = 'input';
function showView(v) {
  if (curView === 'list' && v !== 'list' && !saveMeterTypes(false)) return;
  if (v !== curView) stopScanAudio();
  curView = v;
  document.querySelectorAll('.view').forEach(e => e.classList.toggle('on', e.id === 'v-' + v));
  document.querySelector('nav.tabs').dataset.active = v;
  document.querySelectorAll('nav.tabs button').forEach(b => {
    const active = b.dataset.v === v;
    b.classList.toggle('on', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (v === 'list') renderList();
  if (v === 'file') renderFile();
  if (v === 'input') renderInput();
  window.scrollTo(0, 0);
}

/* ---------------- ВВОД ---------------- */
function fillSelect(sel, items, val, extra) {
  sel.innerHTML = (extra || '') + items.map(i => `<option${i === val ? ' selected' : ''}>${esc(i)}</option>`).join('');
  if (val != null && !items.includes(val) && !extra) { sel.insertAdjacentHTML('beforeend', `<option selected>${esc(val)}</option>`); }
}
/* «Строение» в таблице = строение/ЖК, введённое вручную + «-Секция N» */
const SEC_MAX = 50;
function glueBld(name, sec) {
  name = String(name || '').trim(); sec = String(sec || '').trim();
  if (!sec) return name;
  return name ? `${name}-Секция ${sec}` : `Секция ${sec}`;
}
function splitBld(b) {
  const m = String(b || '').match(/^(.*?)[\s\-–—,]*Секция\s*(\d+)\s*$/i);
  return m ? { name: m[1].trim(), sec: String(parseInt(m[2], 10)) } : { name: String(b || '').trim(), sec: '' };
}
function fillBldList() {
  const names = [...new Set([...S.blds, ...S.recs.map(r => splitBld(r.bld).name)].filter(Boolean))];
  $('bldList').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
}
function setBldFields(bld) {
  const s = splitBld(bld);
  $('inBld').value = s.name; setDrumValue($('inSec'), s.sec);
  updBldPreview();
}
function updBldPreview() {
  const g = glueBld($('inBld').value, $('inSec').value);
  $('bldPreview').textContent = g ? `В столбец «Строение»: ${g}` : 'Введите строение (адрес / ЖК) и/или выберите секцию';
}
function onBldChanged() {
  const n = $('inBld').value.trim();
  if (n && !S.blds.includes(n)) { S.blds.push(n); fillBldList(); }
  updBldPreview(); syncCur(); renderPlace();
}
function renderInput() {
  const c = S.cur;
  $('resSeg').innerHTML = RES.map(r => `<button data-r="${r}" class="${r === c.res ? 'on' : ''}">${r}</button>`).join('');
  fillBldList(); setBldFields(c.bld);
  $('typeList').innerHTML = S.types.map(t => `<option value="${esc(t)}">`).join('');
  $('inType').value = c.type;
  $('inName').value = padName(c.name);
  fillLocation('in', c);
  renderMeterTypes();
  $('inNum').placeholder = maskOf(c.res) ? 'формат ' + maskHint(maskOf(c.res)) : 'наведите камеру';
  renderPlace();
  renderRecent();
}
const locationRanges = { Riser: [0, 50, 'Без стояка'], Floor: [-10, 100, 'Без этажа'] };
const locationDrums = new WeakMap();
let activeDrum = null;
function setDrumValue(input, value) {
  input.value = value;
  locationDrums.get(input)?.align();
}
function fillLocation(prefix, record) {
  activeDrum?.close();
  const loc = locationOf(record);
  for (const field of Object.keys(locationRanges)) {
    setDrumValue($(prefix + field), loc[field.toLowerCase()]);
  }
}
function readLocation(prefix) {
  return locationOf({ riser: $(prefix + 'Riser').value, floor: $(prefix + 'Floor').value });
}
function curPlace() {
  return { res: S.cur.res, bld: glueBld($('inBld').value, $('inSec').value), type: $('inType').value.trim() || 'Квартира', name: padName($('inName').value), ...readLocation('in'), meterType: S.cur.res === 'Электро' ? $('inMeterType').value.trim() : '' };
}
function syncCur() { Object.assign(S.cur, curPlace()); savePrefs(); }
function renderPlace() {
  const p = curPlace(), k = placeKey(p);
  if (SC.on && !SC.target) refreshScanPlace(p);
  const here = sortRecs(S.recs.filter(r => placeKey(r) === k && (r.num ? sameLocation(r, p) : matchesSlot(r, p))));
  $('placeInfo').innerHTML = here.length
    ? `<span class="muted" style="align-self:center">${esc(p.res)}, ${esc(placeLabel(p))}:</span>` + here.map(r => `<span class="chip ${r.num ? '' : 'empty'}" data-id="${r.id}">${esc(r.num || 'пусто')}${r.photo ? ' 📷' : ''} ✎${meterTypeNote(r)}</span>`).join('')
    : `<span class="muted">${esc(p.res)}, ${esc(placeLabel(p))}: счётчиков ещё нет</span>`;
  const all = S.recs.filter(r => r.res === p.res);
  const empty = all.filter(r => !r.num).length;
  $('slotInfo').textContent = all.length ? `${p.res}: заполнено ${all.length - empty} из ${all.length}` : '';
  $('prevEmpty').disabled = $('nextEmpty').disabled = !empty;
  checkNumField();
}
function renderRecent() {
  const last = S.recs.filter(r => r.num && r.ts).sort((a, b) => b.ts - a.ts).slice(0, 6);
  $('recentTbl').querySelector('tbody').innerHTML = last.length
    ? last.map(r => `<tr data-id="${r.id}"><td>${esc(r.res)}</td><td>${esc(placeLabel(r))}</td><td class="muted">${esc(r.bld)}</td><td class="n">${esc(r.num)}${meterTypeNote(r)}</td></tr>`).join('')
    : '<tr><td class="muted">—</td></tr>';
}
function checkNumField() {
  const p = curPlace();
  const v = $('inNum').value.trim();
  const box = $('numMsg');
  if (!v) { box.innerHTML = ''; return; }
  const n = normalizeNum(v, p.res);
  const msgs = [];
  if (!fitsMask(n, p.res)) msgs.push(`<div class="msg warn">Не по формату ${esc(maskOf(p.res))}</div>`);
  const d = numberMatch(p, n);
  if (d) msgs.push(`<div class="msg bad">${esc(matchText(d))}</div>`);
  box.innerHTML = msgs.join('');
}
function stepName(delta) {
  const v = $('inName').value.trim();
  if (/^\d+$/.test(v)) {
    $('inName').value = padName(String(Math.max(1, parseInt(v, 10) + delta)));
  } else if (!v) $('inName').value = padName('1');
  onNameChanged();
}
function onNameChanged() {
  // Номера квартир повторяются в разных домах и секциях. Выбранное строение сохраняем.
  syncCur(); renderPlace();
}
function gotoSlot(r) {
  S.cur = { res: r.res, bld: r.bld, type: r.type || 'Квартира', name: r.name, ...locationOf(r), meterType: meterTypeOf(r) || S.cur.meterType || '' };
  savePrefs(); renderInput();
}
function jumpEmpty(dir) {
  const p = curPlace();
  const list = sortRecs(S.recs.filter(r => r.res === p.res));
  const k = placeKey(p);
  const isCurrent = r => placeKey(r) === k && sameLocation(r, p);
  let idx = list.findIndex(isCurrent);
  if (dir > 0 && idx >= 0) { while (idx + 1 < list.length && isCurrent(list[idx + 1])) idx++; }
  const n = list.length;
  for (let i = 1; i <= n; i++) {
    const j = idx < 0 ? (dir > 0 ? i - 1 : n - i) : (idx + dir * i + n * 2) % n;
    if (!list[j].num && !isCurrent(list[j])) return gotoSlot(list[j]);
  }
  const own = list.find(r => !r.num && placeKey(r) === k);
  if (own) return toast('Пустой счётчик есть только в этом месте');
  toast('Пустых нет — всё заполнено');
}
let savingReading = null;
function saveCurrent(advance) {
  if (photoBusy || savingReading || SC.processing) return savingReading;
  if (SC.on && !SC.target) return saveScan(advance);
  const draft = { place: curPlace(), num: normalizeNum($('inNum').value, S.cur.res),
    src: $('inNum').dataset.src || 'ручной', photo: pending?.blob };
  savingReading = storeReading(advance, draft).catch(e => {
    toast('Запись и фото не сохранены: ' + e.message, 7000);
  }).finally(() => { savingReading = null; updateSaveButtons(); });
  updateSaveButtons();
  return savingReading;
}
async function storeReading(advance, draft, retry = true) {
  const { place: p, num, src, photo } = draft;
  if (!p.name) { toast('Укажите имя места'); $('inName').focus(); return; }
  if (!num) { toast('Введите или отсканируйте номер'); return; }
  const dup = numberMatch(p, num);
  if (dup && !await confirmMatch(dup, p, num)) return;
  if (!fitsMask(num, p.res) && !await ask('Формат номера', `Номер <b>${esc(num)}</b> не соответствует формату <b>${esc(maskOf(p.res))}</b>. Всё равно сохранить?`, 'Сохранить')) return;
  const k = placeKey(p);
  const same = S.recs.filter(r => placeKey(r) === k);
  const slot = availableSlot(sortRecs(same.filter(r => !r.num)), p);
  const index = slot ? S.recs.indexOf(slot) : S.recs.length;
  const ord = same.length ? Math.max(...same.map(r => r.ord)) + 0.001 : S.ord + 1;
  const rec = slot ? { ...slot, num, src, ts: Date.now(), meterType: p.meterType, ...locationOf(p) }
    : { ...p, id: newId(), pos: '', num, src, ts: Date.now(), ord };
  const photos = photo ? [[rec.id, await stampPhoto(photo, rec)]] : null;
  if (photo) rec.photo = 1;
  const previous = slot?.photo && photo ? await PDB.get(slot.id) : null;
  const before = { ord: S.ord, types: S.types, meterTypes: S.meterTypes, cur: S.cur, blds: S.blds };
  if (!same.length) S.ord = ord;
  S.cur = { ...S.cur, ...p };
  if (!S.types.includes(p.type)) S.types = [...S.types, p.type];
  const building = bldNameOf(p);
  if (building && !S.blds.includes(building)) S.blds = [...S.blds, building];
  S.meterTypes = S.meterTypes.slice();
  rememberMeterType(p.meterType);
  try {
    await persist({ row: [index, rec], photos });
  } catch (e) {
    Object.assign(S, before);
    if (!(e instanceof StaleState) || !retry) throw e;
    // Повторно проверяем дубли и свободные места на актуальных данных.
    await loadProject();
    S.cur = { ...S.cur, ...p };
    renderHeader();
    if (slot && S.recs.find(x => x.id === slot.id)?.num !== '') {
      renderInput();
      throw new StaleState();
    }
    return storeReading(advance, draft, false);
  }
  S.recs[index] = rec;
  renderHeader();
  setPending(null);
  $('inNum').value = ''; delete $('inNum').dataset.src; $('numMsg').innerHTML = '';
  const savedText = SC.on ? `Сохранено · ${p.name} · ${num}` : `Сохранено: ${placeLabel(p)} — ${num}${photo ? ' + фото' : ''}`;
  toastUndo(savedText, async () => {
    if (S.recs[index] !== rec) return;
    const updated = S.recs.slice();
    if (slot) updated[index] = slot; else updated.splice(index, 1);
    const undo = { all: updated, remove: photo && rec.id, photos: previous && [[rec.id, previous]] };
    if (!await save(undo)) return;
    S.recs = updated; S.cur = { ...p };
    savePrefs(); renderHeader(); renderInput();
    if (SC.on && !SC.target) { SC.ignore = null; retryScan(); }
    else { $('inNum').value = num; checkNumField(); }
    toast('Запись отменена — можно пересканировать');
  });
  if (advance) {
    const hasEmpty = S.recs.some(r => r.res === p.res && !r.num);
    if (hasEmpty) {
      const leftHere = S.recs.some(r => !r.num && placeKey(r) === k && matchesSlot(r, p));
      if (leftHere) { toast('В этом месте есть ещё пустой счётчик'); renderInput(); return true; }
      jumpEmpty(1); return true;
    }
    stepName(1);
  }
  renderInput();
  return true;
}

/* ---------------- СПИСОК ---------------- */
function renderList() {
  $('meterTypes').value = (S.meterTypes || []).join('\n');
  const dm = numberIndex(S.recs);
  const repeated = r => dm.get(serialKey(r.num))?.count > 1;
  $('stats').innerHTML = RES.map(res => {
    const all = S.recs.filter(r => r.res === res);
    const f = all.filter(r => r.num).length;
    const d = all.filter(repeated).length;
    return `<div class="stat"><span class="muted">${res}</span><b>${f}/${all.length}</b><span class="muted">${d ? 'повторов ' + d : '&nbsp;'}</span></div>`;
  }).join('');
  const fr = $('fRes'), fb = $('fBld');
  if (!fr.options.length) fillSelect(fr, RES, S.cur.res, '<option value="">Все ресурсы</option>');
  const bv = fb.value;
  const bl = [...new Set(S.recs.map(r => r.bld).filter(Boolean))];
  bl.sort((a, b) => { const x = splitBld(a), y = splitBld(b); return natCmp(x.name, y.name) || (+x.sec || 9999) - (+y.sec || 9999); });
  fillSelect(fb, bl, bv || '', '<option value="">Все строения</option>');
  fb.value = bv;
  const q = $('fText').value.trim().toLowerCase(), st = $('fState').value;
  let list = S.recs.filter(r => (!fr.value || r.res === fr.value) && (!fb.value || r.bld === fb.value));
  if (q) list = list.filter(r => {
    const loc = locationOf(r);
    return [r.name, r.type, r.num, meterTypeOf(r), loc.riser && 'стояк ' + loc.riser, loc.floor && 'этаж ' + loc.floor].join(' ').toLowerCase().includes(q);
  });
  if (st === 'empty') list = list.filter(r => !r.num);
  if (st === 'dup') list = list.filter(repeated);
  if (st === 'conflict') list = list.filter(r => dm.get(serialKey(r.num))?.other && apartmentKey(r));
  if (st === 'bad') list = list.filter(r => r.num && !fitsMask(r.num, r.res));
  list = fr.value ? sortRecs(list) : RES.flatMap(res => sortRecs(list.filter(r => r.res === res)));
  const LIM = 400;
  $('listTbl').querySelector('tbody').innerHTML = list.slice(0, LIM).map(r => {
    const cls = !r.num ? 'emp' : (repeated(r) ? 'dup' : '');
    return `<tr data-id="${r.id}" class="${cls}"><td>${fr.value ? '' : `<span class="muted">${esc(r.res)}</span> `}${esc(placeLabel(r))}</td><td class="muted">${esc(r.bld)}</td><td class="n">${esc(r.num || 'пусто')}${r.num && !fitsMask(r.num, r.res) ? ' ⚠' : ''}${r.photo ? ' 📷' : ''}${meterTypeNote(r)}</td></tr>`;
  }).join('') || '<tr><td colspan="3" class="muted">Нет записей</td></tr>';
  $('listMore').textContent = list.length > LIM ? `Показано ${LIM} из ${list.length} — уточните фильтр` : `${list.length} шт.`;
}
let editId = null, editShot = null, editSession = 0, editPreview = 0;
function openEdit(id, draft = null, shot = null) {
  if (savingReading) return;
  const saved = S.recs.find(x => x.id === id); if (!saved) return;
  const r = draft ? { ...saved, ...draft } : saved;
  editId = id;
  ++editSession;
  editShot = shot;
  setEditPhotoBusy(false);
  fillSelect($('eRes'), RES, r.res);
  $('eMeterType').value = meterTypeOf(r); renderEditMeterType();
  fillLocation('e', r);
  fillBldList();
  const sb = splitBld(r.bld); $('eBld').value = sb.name; setDrumValue($('eSec'), sb.sec);
  $('eType').value = r.type; $('eName').value = draft ? r.name : padName(r.name); $('eNum').value = r.num;
  $('eMeta').textContent = r.ts ? `Записан ${new Date(r.ts).toLocaleString('ru-RU')} · источник: ${r.src || '—'}` : (r.src === 'import' ? 'Из загруженного файла' : '');
  const d = $('dlgEdit'); d.returnValue = ''; d.showModal();
  renderEditPhoto(r);
  checkEditNum();
}
let editPhotoUrl = null;
function clearEditPhoto() {
  ++editPreview;
  $('ePhoto').replaceChildren();
  if (editPhotoUrl) { URL.revokeObjectURL(editPhotoUrl); editPhotoUrl = null; }
}
async function renderEditPhoto(r) {
  clearEditPhoto();
  const preview = editPreview, box = $('ePhoto');
  $('ePhotoBtn').textContent = editShot || r.photo ? 'Переснять фото' : 'Сфотографировать счётчик';
  if (!editShot && !r.photo) return;
  const b = editShot || await PDB.get(r.id).catch(() => null);
  if (preview !== editPreview || !$('dlgEdit').open) return;
  if (!b) { box.innerHTML = '<div class="pn muted">Фото не найдено на этом устройстве</div>'; return; }
  editPhotoUrl = URL.createObjectURL(b);
  box.innerHTML = `<img src="${editPhotoUrl}" data-view="1" alt="Фото"><div class="pn">${editShot ? 'Новое фото · нажмите «Сохранить»' : esc(photoBase(r)) + '.jpg'}</div>`;
}
function setEditPhotoBusy(busy) {
  $('ePhotoBtn').disabled = $('eRescan').disabled = busy;
  $('dlgEdit').querySelectorAll('button[value="ok"],button[value="del"],#eClear').forEach(b => b.disabled = busy);
}
async function editTakePhoto(file) {
  const r = S.recs.find(x => x.id === editId), session = editSession;
  if (!r || $('ePhotoBtn').disabled) return;
  setEditPhotoBusy(true);
  try {
    const bmp = await createImageBitmap(file);
    let raw;
    try { raw = await toJpeg(bmp, bmp.width, bmp.height); }
    finally { bmp.close?.(); }
    if (editSession !== session || !$('dlgEdit').open) return;
    if (!raw?.size) throw new Error('Пустой снимок. Повторите съёмку.');
    // После пересканирования или изменения места фото принадлежит черновику.
    // Подпись и запись в базу выполняются вместе с сохранением номера.
    const draft = editDraft();
    if (editShot || Object.keys(draft).some(k => String(draft[k] ?? '') !== String(r[k] ?? ''))) {
      editShot = raw;
      await renderEditPhoto({ ...r, ...draft });
      return;
    }
    const blob = await stampPhoto(raw, r);
    const index = S.recs.indexOf(r);
    if (editSession !== session || !$('dlgEdit').open) return;
    if (index < 0) throw new Error('Откройте запись повторно');
    const changed = { ...r, photo: 1 };
    await persist({ row: [index, changed], photos: [[r.id, blob]] });
    r.photo = 1;
    if (editSession === session) await renderEditPhoto(r);
    toast('Фото сохранено');
  } catch (e) { toast('Фото не сохранено: ' + e.message, 7000); }
  finally { if (session === editSession) setEditPhotoBusy(false); }
}
function editDraft() {
  return { res: $('eRes').value, bld: glueBld($('eBld').value, $('eSec').value), type: $('eType').value, name: $('eName').value, num: $('eNum').value, ...readLocation('e'), meterType: $('eRes').value === 'Электро' ? $('eMeterType').value.trim() : '' };
}
function checkEditNum() {
  const res = $('eRes').value, n = normalizeNum($('eNum').value, res), msgs = [];
  if (n && !fitsMask(n, res)) msgs.push(`<div class="msg warn">Не по формату ${esc(maskOf(res))}</div>`);
  const d = n && numberMatch(editDraft(), n, editId);
  if (d) msgs.push(`<div class="msg bad">${esc(matchText(d))}</div>`);
  $('eNumMsg').innerHTML = msgs.join('');
}
function rerender() { if (curView === 'list') renderList(); else renderInput(); }
/* удаление / очистка — сразу, с возможностью отменить */
async function removeRec(r, clearOnly) {
  let blob;
  try { if (r.photo) blob = await PDB.get(r.id); }
  catch (e) { toast('Не удалось прочитать фото: ' + e.message); return; }
  const idx = S.recs.indexOf(r);
  if (idx < 0) return;
  const updated = S.recs.slice();
  if (clearOnly) {
    updated[idx] = { ...r, num: '', src: '', ts: 0 };
    delete updated[idx].photo;
  } else updated.splice(idx, 1);
  if (!await save({ all: updated, remove: r.id })) return;
  S.recs = updated;
  renderHeader(); rerender();
  toastUndo(`${clearOnly ? 'Номер очищен' : 'Удалено'}: ${r.res}, ${placeLabel(r)} ${r.num || ''}`, async () => {
    const restored = S.recs.slice();
    restored.splice(idx, clearOnly ? 1 : 0, r);
    if (!await save({ all: restored, photos: blob && [[r.id, blob]] })) return;
    S.recs = restored;
    renderHeader(); rerender(); toast('Восстановлено');
  });
}
async function commitEdit(record, draft, shot) {
  // Запись в списке остаётся неизменной, пока номер и снимок не сохранены вместе.
  const updated = { ...record, ...draft, type: draft.type.trim() || 'Квартира', name: padName(draft.name) };
  if (updated.num !== record.num) {
    updated.ts = updated.num ? Date.now() : 0;
    updated.src = updated.num ? 'правка' : '';
  }
  const photos = shot ? [[record.id, await stampPhoto(shot, updated)]] : null;
  if (photos) updated.photo = 1;
  const index = S.recs.indexOf(record);
  if (index < 0) throw new StaleState();
  const previous = { blds: S.blds, meterTypes: S.meterTypes };
  const building = bldNameOf(updated);
  if (building && !S.blds.includes(building)) S.blds = [...S.blds, building];
  S.meterTypes = S.meterTypes.slice();
  rememberMeterType(updated.meterType);
  try { await persist({ row: [index, updated], photos }); }
  catch (e) { Object.assign(S, previous); throw e; }
  S.recs[index] = updated;
  return updated;
}
async function closeEdit() {
  const d = $('dlgEdit'), r = S.recs.find(x => x.id === editId), rv = d.returnValue;
  if (d.open) return;
  ++editSession;
  clearEditPhoto();
  const shot = editShot; editShot = null;
  if (!r) return;
  if (rv === 'rescan') return; // окно откроется снова после сканирования
  if (rv === 'del') {
    await removeRec(r, false); return;
  } else if (rv === 'clear') {
    await removeRec(r, true); return;
  } else if (rv === 'ok') {
    const draft = editDraft();
    const num = normalizeNum(draft.num, draft.res);
    const dup = numberMatch(draft, num, r.id);
    if (dup && !await confirmMatch(dup, draft, num)) {
      openEdit(r.id, draft, shot);
      return;
    }
    let updated, error;
    setPageInert(true);
    savingReading = commitEdit(r, { ...draft, num }, shot);
    updateSaveButtons();
    try {
      updated = await savingReading;
    } catch (e) { error = e; }
    finally {
      savingReading = null;
      setPageInert(false);
      updateSaveButtons();
    }
    if (error) {
      openEdit(r.id, { ...draft, num }, shot);
      toast('Запись и фото не сохранены: ' + error.message, 7000);
      return;
    }
    renderHeader();
    toast('Исправлено: ' + placeLabel(updated) + ' — ' + (num || 'без номера'));
  }
  rerender();
}
function editRescan() {
  if ($('eRescan').disabled || savingReading || photoBusy) return;
  const target = { id: editId, draft: editDraft(), shot: editShot };
  const d = $('dlgEdit'); d.close('rescan');
  openScanner(target);
}

/* ---------------- ФАЙЛ / НАСТРОЙКИ ---------------- */
function renderFile() {
  $('sAddr').value = S.addr; $('sWorker').value = S.worker;
  $('maskBox').innerHTML = RES.map(r => `<label>${r}</label><input data-mask="${r}" value="${esc(S.masks[r] || '')}" spellcheck="false" autocapitalize="off">`).join('');
  $('sBlds').value = S.blds.join('\n'); $('sTypes').value = S.types.join('\n');
  $('sPad').value = String(S.pad); $('sSort').value = S.sort;
  renderExpBld();
  $('sEngine').value = S.ocrEngine || 'paddle';
  const want = (S.ocrEngine || 'paddle') === 'paddle' ? 'paddle' : 'tesseract';
  const ready = localStorage.getItem(want === 'paddle' ? PADDLE_READY : 'ocrReady') === (want === 'paddle' ? '1' : 'tesseract');
  $('verInfo').textContent = `Версия ${APP_VER} · записей ${S.recs.length} · распознавание (${want === 'paddle' ? 'PP-OCRv6 Small' : 'Tesseract'}): ` +
    (want === 'paddle' && paddleFailed ? 'не запустилось, используется Tesseract' :
      ready ? 'загружено, работает без интернета' : 'ещё не загружено — откройте камеру один раз с интернетом');
}
function readSettings() {
  S.addr = $('sAddr').value.trim(); S.worker = $('sWorker').value.trim();
  document.querySelectorAll('[data-mask]').forEach(i => S.masks[i.dataset.mask] = i.value.trim());
  const lines = v => [...new Set(v.split('\n').map(s => s.trim()).filter(Boolean))];
  S.blds = lines($('sBlds').value); if (!S.blds.length) S.blds = DEF.blds.slice();
  S.types = lines($('sTypes').value); if (!S.types.length) S.types = DEF.types.slice();
  S.pad = parseInt($('sPad').value, 10) || 0; S.sort = $('sSort').value;
  S.ocrEngine = $('sEngine').value;
  return save();
}
const safeName = s => String(s || '').replace(/[\\/:*?"<>|№,]+/g, ' ').replace(/\s+/g, '_').replace(/^_|_$/g, '').slice(0, 50);
function fileName(bname) {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  const parts = ['Счетчики', bname || S.addr, `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`, S.worker]
    .filter(Boolean).map(safeName);
  return parts.join('_') + '.xlsx';
}
/* «Строение (адрес / ЖК)» без секции — по нему выгрузка делится на отдельные файлы */
const bldNameOf = r => splitBld(r.bld).name;
function buildingNames(recs = S.recs) {
  return [...new Set(recs.map(bldNameOf))].sort((a, b) => (a === '') - (b === '') || natCmp(a, b));
}
/* строка 1 таблицы: адрес из загруженного файла для этого строения, иначе само строение, иначе адрес по умолчанию */
const sheetAddr = bname => (S.bldAddr && S.bldAddr[bname]) || bname || S.addr || '';

const FONT = 'Times New Roman';
const THIN = { style: 'thin', color: { argb: 'FF000000' } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const CENTER = { horizontal: 'center', vertical: 'middle', wrapText: true };
const WIDTHS = [9, 24, 12, 12, 24, 18];
const METER_HDR = ['№ поз.', 'Тип места', 'Имя места', 'Ресурс', 'Сетевой адрес', 'Строение'];
const CHAN_HDR = ['№ канала.', 'Тип места', 'Порт', 'Ресурс', 'Сетевой адрес', 'Строение'];
const RECORDED_AT_HDR = 'Время записи (UTC)';
const RECORDED_AT_FMT = 'dd.mm.yyyy hh:mm:ss.000';
const WATER_SHEET = 'ХВС_ГВС';
const HEAT_USPD_SHEET = 'ТеплоУСПД';
const UPGRADE_PROFILE_HDR = [
  'Тип места', 'Имя места', 'Ресурс', 'Параметр ресурса', 'Вторичный прибор', 'Сетевой адрес',
  'Параметер вторичного прибора',
];
const WATER_HDR = [
  ...UPGRADE_PROFILE_HDR, 'Первичный прибор ', 'Серийный номер первичного прибора',
  'Строение', 'Стояк', 'Этаж', RECORDED_AT_HDR,
];

function setupSheet(wb, name, title, header, addr) {
  const ws = wb.addWorksheet(name, {
    views: [{ state: 'frozen', ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, printTitlesRow: '3:3', margins: { left: 0.5, right: 0.5, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 } },
  });
  ws.columns = header.map((label, i) => ({ width: ['Стояк', 'Этаж'].includes(label) ? 10 : (WIDTHS[i] || 26) }));
  ws.mergeCells(1, 1, 1, header.length);
  Object.assign(ws.getCell('A1'), { value: addr || '', font: { name: FONT, size: 12, bold: true }, alignment: { horizontal: 'center', vertical: 'middle' } });
  ws.mergeCells(2, 1, 2, header.length);
  Object.assign(ws.getCell('A2'), { value: title, font: { name: FONT, size: 12, bold: true }, alignment: { horizontal: 'left', vertical: 'middle' } });
  styleHeader(ws, header);
  return ws;
}
function styleHeader(ws, header, firstCol = 1) {
  const hr = ws.getRow(3); hr.height = 30;
  header.forEach((h, i) => Object.assign(hr.getCell(i + firstCol), {
    value: h, font: { name: FONT, size: 11, bold: true }, alignment: CENTER, border: BORDER,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } },
  }));
}
function styleRow(ws, r, vals, firstCol = 1) {
  const row = ws.getRow(r);
  for (let c = firstCol; c <= ws.columnCount; c++) {
    const cell = row.getCell(c);
    if (vals && vals[c - 1] != null) cell.value = String(vals[c - 1]);
    cell.font = { name: FONT, size: 11 }; cell.alignment = CENTER; cell.border = BORDER; cell.numFmt = '@';
  }
}
function writeRecordedAt(cell, record) {
  cell.numFmt = RECORDED_AT_FMT;
  if (record.num && Number.isFinite(record.ts) && record.ts > 0) cell.value = new Date(record.ts);
}
function addWaterSheet(wb, records) {
  const ws = wb.addWorksheet(WATER_SHEET, { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.columns = [9, 9, 20, 20, 20, 16, 40, 20, 37, 20, 34, 26, 10, 10, 26].map(width => ({ width }));
  styleHeader(ws, WATER_HDR, 3);

  const rooms = new Map();
  const water = sortRecs(records.filter(record => record.res === 'ГВС' || record.res === 'ХВС'));
  for (const record of water) {
    const key = placeKey(record, '');
    if (!rooms.has(key)) rooms.set(key, []);
    rooms.get(key).push(record);
  }
  let row = 4;
  for (const meters of rooms.values()) {
    // В формате UpGrade для помещения сначала идут строки ГВС, затем ХВС.
    meters.sort((a, b) => Number(a.res === 'ХВС') - Number(b.res === 'ХВС'));
    for (const record of meters) {
      const { riser, floor } = locationOf(record);
      const serial = String(record.num ?? '').trim();
      const address = /^(?:\d{2}_)?(\d{7,8})$/.exec(serial);
      styleRow(ws, row, [
        null, null, record.type, padName(record.name), record.res, 'Объём1(м3)',
        'Пульсар водосчетчик стандартный', null, 'Объём, прямой [м3]', record.res, serial || null,
        record.bld, riser || null, floor || null,
      ], 3);
      if (address) Object.assign(ws.getCell(row, 8), { value: Number(address[1]), numFmt: '0' });
      writeRecordedAt(ws.getCell(row, ws.columnCount), record);
      row++;
    }
  }
}
function addHeatUspdSheet(wb, groups) {
  const ws = wb.addWorksheet(HEAT_USPD_SHEET, { views: [{ state: 'frozen', ySplit: 3 }] });
  // C:I совпадают с профилем теплосчётчика в шаблоне UpGrade.
  const header = [...UPGRADE_PROFILE_HDR, 'Строение', 'Стояк', 'Этаж', RECORDED_AT_HDR];
  ws.columns = [9, 9, 20, 20, 20, 27, 40, 33, 37, 26, 10, 10, 26].map(width => ({ width }));
  styleHeader(ws, header, 3);
  let row = 4;
  for (const meters of groups) {
    for (const record of meters) {
      const { riser, floor } = locationOf(record);
      const address = String(record.num ?? '').trim();
      styleRow(ws, row, [
        null, null, record.type, padName(record.name), record.res, 'Тепл. энерг.1 (ГКал)',
        'Пульсар теплосчетчик стандартный', address || null, 'Энергия, тепло',
        record.bld, riser || null, floor || null,
      ], 3);
      writeRecordedAt(ws.getCell(row, ws.columnCount), record);
      row++;
    }
  }
}
/* one Excel per building: recsAll — записи этого строения, bname — его имя */
async function buildWorkbook(recsAll = S.recs, bname = null) {
  const addr = bname == null ? S.addr : sheetAddr(bname);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Сбор счётчиков ' + APP_VER; wb.created = new Date();
  let heatGroups = [];
  for (const res of RES) {
    const recs = sortRecs(recsAll.filter(x => x.res === res));
    const header = [...METER_HDR];
    if (res === 'Электро') header.push('Тип ПУ');
    header.push('Стояк', 'Этаж', RECORDED_AT_HDR);
    const ws = setupSheet(wb, res, `Таблица ${TABLE_NO[res]} — ${res}`, header, addr);
    const groupsByPlace = new Map();
    for (const x of recs) {
      const key = placeKey(x);
      if (!groupsByPlace.has(key)) groupsByPlace.set(key, []);
      groupsByPlace.get(key).push(x);
    }
    const groups = [...groupsByPlace.values()];
    if (res === 'Тепло') heatGroups = groups;
    const usePos = groups.every(items => items[0].pos);
    let r = 4;
    groups.forEach((items, gi) => {
      const r0 = r;
      for (const x of items) {
        const vals = [null, null, padName(x.name), x.res, x.num || '', x.bld];
        if (res === 'Электро') vals.push(meterTypeOf(x));
        const { riser, floor } = locationOf(x);
        vals.push(riser || null, floor || null);
        styleRow(ws, r, vals);
        writeRecordedAt(ws.getCell(r, header.length), x);
        r++;
      }
      ws.getCell(r0, 1).value = usePos ? String(items[0].pos) : String(gi + 1);
      ws.getCell(r0, 2).value = items[0].type;
      if (r - r0 > 1) { ws.mergeCells(r0, 1, r - 1, 1); ws.mergeCells(r0, 2, r - 1, 2); }
    });
  }
  const ws = setupSheet(wb, 'Каналы', `Таблица ${CHAN_TABLE_NO} — Каналы УСПД`, CHAN_HDR, addr);
  if (bname != null && buildingNames().length > 1 && S.channels.some(ch => !String(ch[5] || '').trim())) {
    throw new Error('В листе «Каналы» есть строки без строения. Укажите строение в исходном Excel и загрузите его заново.');
  }
  const channels = bname == null ? S.channels : S.channels.filter(ch => {
    const b = String(ch[5] || '').trim();
    return b ? splitBld(b).name === bname : buildingNames().length <= 1;
  });
  channels.forEach((ch, i) => styleRow(ws, 4 + i, ch));
  addWaterSheet(wb, recsAll);
  addHeatUspdSheet(wb, heatGroups);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/* фото записей recs → в папку dir архива, с говорящими именами */
function uniqueName(raw, used) {
  const base = raw.replace(/[. ]+$/g, '') || 'Без_строения';
  let name = base, n = 1;
  while (used.has(name.normalize().toLowerCase())) name = base + '_' + (++n);
  used.add(name.normalize().toLowerCase());
  return name;
}
async function addPhotos(dir, recs, used, progress, cnt) {
  for (const res of RES) {
    for (const r of sortRecs(recs.filter(x => x.res === res && x.photo))) {
      const b = await PDB.get(r.id);
      if (!b) throw new Error('Не найдено фото: ' + photoBase(r) + '.jpg. Восстановите фото или выгрузите Excel без фото.');
      dir.file(uniqueName(photoBase(r), used) + '.jpg', b, { binary: true });
      cnt.n++; if (progress && cnt.n % 20 === 0) progress(cnt.n);
    }
  }
}
/* Выгрузка: на каждое строение (адрес / ЖК) — свой Excel и своя папка «Фото».
   Одно строение: Excel (или ZIP: Excel + Фото/). Несколько: ZIP с папкой на каждое строение. */
async function buildExport(names, withPhotos, progress) {
  // имя файла: строение, а если для него есть адрес из загруженного файла — адрес + строение
  const xName = b => { const a = sheetAddr(b); return fileName(b && a && a !== b ? `${a} ${b}` : (b || null)); };
  const parts = names.map(b => ({ b, recs: S.recs.filter(r => bldNameOf(r) === b) })).filter(p => p.recs.length);
  if (parts.length === 1 && !withPhotos) {
    const p = parts[0];
    return { blob: await buildWorkbook(p.recs, p.b), name: xName(p.b), files: 1 };
  }
  const zip = new JSZip(), cnt = { n: 0 }, folders = new Set();
  for (const p of parts) {
    const xname = xName(p.b);
    const dir = parts.length === 1 ? zip : zip.folder(uniqueName(safeName(p.b), folders));
    dir.file(xname, await buildWorkbook(p.recs, p.b));
    if (withPhotos) await addPhotos(dir.folder('Фото'), p.recs, new Set(), progress, cnt);
  }
  if (Object.keys(zip.files).filter(path => path.endsWith('.xlsx')).length !== parts.length) throw new Error('Число книг в архиве не совпадает с числом строений');
  const zname = parts.length === 1 ? xName(parts[0].b) : fileName(parts.length + '_строения');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: 'application/zip' });
  return { blob, name: zname.replace(/\.xlsx$/, '.zip'), files: parts.length, photos: cnt.n };
}
function renderExpBld() {
  const sel = $('expBld'), v = sel.value, names = buildingNames();
  const cnt = b => S.recs.filter(r => bldNameOf(r) === b).length;
  sel.innerHTML = (names.length > 1 ? `<option value="*">Все строения — отдельный Excel на каждое (${names.length})</option>` : '') +
    names.map(b => `<option value="${esc(b)}">${esc(b || 'без строения')} (записей: ${cnt(b)})</option>`).join('');
  if ([...sel.options].some(o => o.value === v)) sel.value = v;
  $('expInfo').textContent = names.length > 1 ? 'Каждое строение (адрес / ЖК) выгружается отдельным Excel со своими фото.' : '';
}
async function doExport(share, withPhotos) {
  await readSettings();
  const exportRevision = revision;
  if (!S.recs.length) { toast('Нет записей для выгрузки'); return; }
  const sv = $('expBld').value, names = sv === '*' || sv == null ? buildingNames() : [sv];
  const scope = S.recs.filter(r => names.includes(bldNameOf(r)));
  const empty = scope.filter(r => !r.num).length, dm = numberIndex(S.recs);
  const dups = scope.filter(r => dm.get(serialKey(r.num))?.count > 1).length;
  const noPhoto = withPhotos ? scope.filter(r => r.num && !r.photo).length : 0;
  if ((empty || dups || noPhoto) && !await ask('Проверка перед выгрузкой', `${empty ? `Без номера: <b>${empty}</b><br>` : ''}${dups ? `Повторяющихся номеров: <b>${dups}</b><br>` : ''}${noPhoto ? `С номером, но без фото: <b>${noPhoto}</b><br>` : ''}<br>Выгрузить как есть?`, 'Выгрузить')) return;
  const msg = $('fileMsg'); msg.innerHTML = '<div class="msg">Формирую файл…</div>';
  try {
    if (await PDB.version() !== exportRevision) throw new StaleState();
    const out = await buildExport(names, withPhotos, n => msg.innerHTML = `<div class="msg">Упаковываю фото… ${n}</div>`);
    if (await PDB.version() !== exportRevision) throw new StaleState();
    const blob = out.blob, name = out.name;
    if (share) {
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); msg.innerHTML = `<div class="msg ok">Отправлено: ${esc(name)}${out.files > 1 ? ` (${out.files} Excel)` : ''}</div>`; return; }
        catch (e) { if (e.name === 'AbortError') { msg.innerHTML = ''; return; } }
      }
    }
    download(blob, name);
    msg.innerHTML = `<div class="msg ok">Сохранён файл ${esc(name)}${out.files > 1 ? ` — внутри ${out.files} Excel по строениям` : ''} (папка «Загрузки»)</div>`;
  } catch (e) {
    console.error(e); msg.innerHTML = `<div class="msg bad">Ошибка выгрузки: ${esc(e.message)}</div>`;
  }
}
/* загрузка списка из Excel в том же формате */
function cellText(ws, r, c, keepNl) {
  let cell = ws.getCell(r, c);
  if (cell.isMerged && cell.master) cell = cell.master;
  let t = cell.text;
  if (t == null || t === '') { const v = cell.value; t = v == null ? '' : (typeof v === 'object' ? (v.result ?? v.text ?? (v.richText ? v.richText.map(x => x.text).join('') : '')) : v); }
  t = String(t ?? '');
  return (keepNl ? t.replace(/[ \t]+/g, ' ').replace(/ *\r?\n */g, '\n') : t.replace(/\s+/g, ' ')).trim();
}
function restoreWaterOrder(ws, recs) {
  if (!ws || cellText(ws, 3, 4) !== 'Имя места' || cellText(ws, 3, 12) !== 'Строение') return;
  const rooms = new Map();
  for (let row = 4; row <= ws.rowCount; row++) {
    const key = placeKey({ type: cellText(ws, row, 3), name: cellText(ws, row, 4), bld: cellText(ws, row, 12) }, '');
    if (!rooms.has(key)) rooms.set(key, rooms.size);
  }
  const hot = recs.filter(r => r.res === 'ГВС'), cold = recs.filter(r => r.res === 'ХВС');
  const rank = r => r ? (rooms.get(placeKey(r, '')) ?? Infinity) : Infinity;
  // Сводный лист задаёт порядок помещений. Сливаем очереди, сохраняя порядок строк каждого ресурса.
  let h = 0, c = 0;
  for (const [index, slot] of recs.entries()) {
    if (slot.res !== 'ГВС' && slot.res !== 'ХВС') continue;
    const takeHot = h < hot.length && (c === cold.length || rank(hot[h]) <= rank(cold[c]));
    const next = takeHot ? hot[h++] : cold[c++];
    next.ord = index + 1;
  }
}
async function parseWorkbook(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const recs = [], channels = []; let addr = '', ord = 0; const blds = new Set(), types = new Set();
  wb.eachSheet(ws => {
    if (ws.name === WATER_SHEET || ws.name === HEAT_USPD_SHEET) return; // Профили UpGrade повторяют строки листов ресурсов.
    let hdr = 0;
    for (let r = 1; r <= Math.min(12, ws.rowCount); r++) if (cellText(ws, r, 1).startsWith('№')) { hdr = r; break; }
    if (!hdr) return;
    const isChan = /канал/i.test(cellText(ws, hdr, 1));
    const columns = Array.from({ length: ws.columnCount }, (_, i) => cellText(ws, hdr, i + 1).toLowerCase());
    const meterTypeCol = columns.findIndex(value => /^тип\s*пу$/.test(value)) + 1;
    const riserCol = columns.indexOf('стояк') + 1, floorCol = columns.indexOf('этаж') + 1;
    const timestampCol = columns.indexOf(RECORDED_AT_HDR.toLowerCase()) + 1;
    if (hdr > 1 && !addr) { const a = cellText(ws, 1, 1); if (a && a !== 'Адрес объекта') addr = a; }
    const sheetRes = RES.find(x => x.toLowerCase() === ws.name.trim().toLowerCase());
    const tableTitle = hdr > 2 ? cellText(ws, hdr - 1, 1) : '';
    const labelRes = RES.find(x => new RegExp('(^|[^А-ЯЁа-яё])' + x + '([^А-ЯЁа-яё]|$)', 'i').test(ws.name + ' ' + tableTitle));
    for (let r = hdr + 1; r <= ws.rowCount; r++) {
      const v = [1, 2, 3, 4, 5, 6].map(c => cellText(ws, r, c, isChan));
      if (!v.some(Boolean)) continue;
      if (isChan) { channels.push(v); continue; }
      const res = sheetRes || RES.find(x => x.toLowerCase() === v[3].toLowerCase()) || labelRes;
      if (!RES.includes(res)) continue;
      if (!v[2] && !v[4]) continue;
      const rec = { id: newId(), res, pos: v[0], type: v[1] || 'Квартира', name: padName(v[2]), bld: v[5], num: v[4].replace(/\s+/g, ''), src: v[4] ? 'import' : '', ts: 0, ord: ++ord };
      rec.meterType = res === 'Электро' && meterTypeCol ? cellText(ws, r, meterTypeCol) : '';
      rec.riser = riserCol ? cellText(ws, r, riserCol) : '';
      rec.floor = floorCol ? cellText(ws, r, floorCol) : '';
      if (rec.num && timestampCol) rec.ts = ws.getCell(r, timestampCol).value?.getTime?.() || 0;
      if (rec.bld) { const n = splitBld(rec.bld).name; if (n) blds.add(n); }
      if (rec.type) types.add(rec.type);
      recs.push(rec);
    }
  });
  restoreWaterOrder(wb.getWorksheet(WATER_SHEET), recs);
  return { recs, channels, addr, blds: [...blds], types: [...types] };
}
async function doImport(file) {
  const msg = $('fileMsg');
  try {
    msg.innerHTML = '<div class="msg">Читаю файл…</div>';
    const data = await parseWorkbook(await file.arrayBuffer());
    if (!data.recs.length) { msg.innerHTML = '<div class="msg bad">В файле не найдено строк со счётчиками (нужна шапка «№ поз.» и листы Тепло/ГВС/ХВС).</div>'; return; }
    const cnt = RES.map(r => `${r}: ${data.recs.filter(x => x.res === r).length}`).join(', ');
    const filled = data.recs.filter(r => r.num).length;
    const fileBlds = [...new Set(data.recs.map(bldNameOf))];
    if (fileBlds.length === 1) for (const ch of data.channels) if (!String(ch[5] || '').trim()) ch[5] = fileBlds[0];
    const beforeState = JSON.parse(JSON.stringify(S));
    let append = false;
    if (S.recs.length) {
      const have = buildingNames(), overlap = fileBlds.filter(b => have.includes(b));
      append = await ask('Загрузка списка',
        `В приложении уже <b>${S.recs.length}</b> записей (строения: ${esc(have.map(b => b || 'без строения').join(', '))}).<br>` +
        `В файле: ${cnt}; с номерами ${filled}; строения: ${esc(fileBlds.map(b => b || 'без строения').join(', '))}.<br><br>` +
        `Добавить записи из файла к текущим?${overlap.length ? `<br><b>Внимание:</b> строения ${esc(overlap.join(', '))} уже есть — записи добавятся к ним.` : ''}`,
        'Добавить', 'Нет');
      if (!append && !await ask('Заменить всё?', `Все текущие записи (<b>${S.recs.length}</b>) и их фото будут удалены и заменены данными из файла.<br><br>Совет: сначала выгрузите Excel или сделайте «Резервную копию».`, 'Заменить всё')) { msg.innerHTML = ''; return; }
    }
    const conflicts = importConflicts(data.recs, append);
    if (conflicts.size) {
      msg.innerHTML = `<div class="msg bad">Файл не загружен. Текущие записи и фото сохранены. ` +
        `Исправьте совпадения в Excel.<br><br>${conflictSummary(conflicts)}</div>`;
      return;
    }
    if (append) {
      for (const r of data.recs) r.ord += S.ord;
      S.recs = S.recs.concat(data.recs); S.ord += data.recs.length + 1;
      S.channels = S.channels.concat(data.channels);
    } else {
      S.recs = data.recs; S.channels = data.channels; S.ord = data.recs.length + 1;
      S.bldAddr = {};
      if (data.addr) S.addr = data.addr;
    }
    // адрес из строки 1 файла запоминаем для его строений — он вернётся в строку 1 при выгрузке
    S.bldAddr = S.bldAddr || {};
    if (data.addr) for (const b of fileBlds) if (b && b !== data.addr) S.bldAddr[b] = data.addr;
    for (const b of data.blds) if (!S.blds.includes(b)) S.blds.push(b);
    for (const t of data.types) if (!S.types.includes(t)) S.types.push(t);
    for (const r of data.recs) rememberMeterType(meterTypeOf(r));
    const firstEmpty = data.recs.find(r => !r.num) || data.recs[0];
    S.cur = { res: firstEmpty.res, bld: firstEmpty.bld, type: firstEmpty.type, name: firstEmpty.name, ...locationOf(firstEmpty), meterType: meterTypeOf(firstEmpty) };
    if (!await save({ all: S.recs, clearPhotos: !append })) { S = beforeState; msg.innerHTML = '<div class="msg bad">Файл не загружен. Прежние записи и фото сохранены. Проверьте свободное место и обновите страницу.</div>'; return; }
    resetPhoto();
    renderFile();
    msg.innerHTML = `<div class="msg ok">Загружено ${data.recs.length} строк (${cnt}), с номерами: ${filled}.</div>`;
  } catch (e) {
    console.error(e); msg.innerHTML = `<div class="msg bad">Не удалось прочитать файл: ${esc(e.message)}</div>`;
  }
}

/* ---------------- РАСПОЗНАВАНИЕ ---------------- */
let ocrWorker = null, ocrLoading = null, barcode;
let swReady = Promise.resolve();
function ocrStatus(t) { const el = $('scanStatus'); if (el) el.textContent = t; }
function getOcr(progress) {
  if (ocrWorker) return Promise.resolve(ocrWorker);
  if (ocrLoading) return ocrLoading;
  ocrLoading = (async () => {
    await swReady;
    const w = await Tesseract.createWorker('eng', 1, {
      workerPath: abs('lib/tesseract/worker.min.js'),
      corePath: abs('lib/tesseract/core'),
      langPath: abs('lib/tesseract/lang'),
      workerBlobURL: false,
      logger: m => { if (progress && m.status && !/recogniz/.test(m.status)) progress(m); },
    });
    await w.setParameters({ tessedit_char_whitelist: '0123456789-_', tessedit_pageseg_mode: '6', user_defined_dpi: '300' });
    try { localStorage.setItem('ocrReady', 'tesseract'); } catch (e) { }
    ocrWorker = w; return w;
  })();
  ocrLoading.catch(() => { ocrLoading = null; });
  return ocrLoading;
}
async function getBarcode() {
  if (barcode !== undefined) return barcode;
  barcode = null;
  try {
    if ('BarcodeDetector' in window) {
      const f = await window.BarcodeDetector.getSupportedFormats();
      if (f && f.length) return (barcode = new window.BarcodeDetector({ formats: f }));
    }
  } catch (e) { }
  try {
    const api = window.BarcodeDetectionAPI;
    api.prepareZXingModule({ overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? abs('lib/zxing/' + p) : prefix + p } });
    barcode = new api.BarcodeDetector({ formats: ['qr_code', 'data_matrix', 'code_128', 'code_39', 'code_93', 'codabar', 'ean_13', 'ean_8', 'itf', 'upc_a', 'upc_e', 'pdf417', 'aztec'] });
  } catch (e) { console.warn('barcode', e); barcode = null; }
  return barcode;
}

const CAMERA_LABELS = { normal: 'Камера', torch: 'Камера с фонариком', flash: 'Камера со вспышкой' };
const SC = { on: false, paused: false, session: 0, run: 0, stream: null, track: null, hist: [], res: 'Тепло', ocrTimer: 0, codeTimer: 0 };
const useText = () => S.scanMode !== 'code';
const useCode = () => S.scanMode !== 'text';
const liveScan = run => SC.on && SC.run === run && !SC.paused;

// Одна форма для камеры и вкладки «Ввод». Обработчики полей и барабанов остаются на месте.
function setScanPlaceVisible(visible) {
  activeDrum?.close();
  $('scanPlace').hidden = !visible;
  $('scanPlaceToggle').setAttribute('aria-expanded', String(visible));
  refreshScanPlace(curPlace());
}
function refreshScanPlace(place) {
  if (SC.paused && place.res === SC.res) checkScanNumber();
  $('scanPlaceTitle').textContent = $('scanPlace').hidden
    ? [place.res, splitBld(place.bld).sec && 'сек. ' + splitBld(place.bld).sec, placeLabel(place)].filter(Boolean).join(' · ')
    : 'Место установки';
  if (place.res === SC.res) return;
  SC.res = place.res;
  SC.ignore = null;
  // Маска, кандидаты и снимок предыдущего ресурса больше не подходят.
  if (SC.track || SC.mode === 'flash') retryScan();
}
function setQuickScan(enabled) {
  activeDrum?.close();
  $('scan').classList.toggle('quick', enabled);
  $('scan').classList.remove('result');
  $('scanAccept').textContent = enabled ? 'Во «Ввод»' : 'Принять';
  if (enabled) {
    $('scanPlace').append($('placeCard'));
    $('scanSave').append($('saveRow'));
    $('scanLive').append($('toast'));
    setScanPlaceVisible(true);
    $('scanPlace').scrollTop = 0;
  } else if ($('scanPlace').contains($('placeCard'))) {
    $('v-input').querySelector('.view-heading').after($('placeCard'));
    $('photoBox').after($('saveRow'));
    document.body.append($('toast'));
    $('scanPlace').hidden = false;
  }
  updateSaveButtons();
}
function setCameraActive(active) {
  document.body.classList.toggle('camera-open', active);
  setPageInert(active);
}
function setPageInert(active) {
  document.querySelectorAll('body > header, body > main, body > nav').forEach(el => { el.inert = active; });
}
function saveScan(advance) {
  if (!SC.paused || !SC.shot || SC.target || savingReading) return;
  activeDrum?.close();
  const place = curPlace(), session = SC.session;
  const num = normalizeNum($('scanResNum').value, place.res);
  if (!num) { $('scanResNum').focus(); return; }
  const shot = SC.shot;
  const source = SC.lastSrc;
  const original = SC.detected;
  savingReading = (async () => {
    const photo = await shot;
    if (!SC.on || session !== SC.session) return;
    if (!photo?.size) throw new Error('Нет кадра. Нажмите «Ещё раз».');
    const saved = await storeReading(advance, { place, num, photo, src: source });
    if (!saved || session !== SC.session) return;
    // Пока монтажник переводит телефон, не брать тот же номер повторно.
    SC.ignore = { numbers: [original, num], until: Date.now() + 2500 };
    retryScan();
  })().catch(e => {
    toast('Запись и фото не сохранены: ' + e.message, 6500);
  }).finally(() => {
    savingReading = null;
    updateSaveButtons();
  });
  updateSaveButtons();
  return savingReading;
}

async function openScanner(target, mode = 'normal') {
  if (SC.on || savingReading || photoBusy) return;
  prepareScanAudio();
  stopScanAudio();
  const session = ++SC.session;
  SC.target = target || null; // {id, draft, shot} — пересканирование из окна правки
  if (!SC.target) syncCur();
  const pl = SC.target ? SC.target.draft : S.cur;
  SC.res = pl.res; SC.mode = mode; SC.on = true; SC.paused = false; SC.hist = []; SC.shot = null;
  SC.ignore = null; SC.processing = false; SC.native = false;
  $('scanNativePhoto').disabled = false;
  SC.capture = null;
  SC.trackControls = Promise.resolve();
  $('scanTorch').hidden = $('scanZoom').hidden = $('scanFlash').hidden = $('scanNativePhoto').hidden = true;
  $('scanModes').hidden = mode === 'flash';
  $('scan').classList.add('on');
  setQuickScan(!SC.target);
  setCameraActive(true);
  $('scanClose').focus({ preventScroll: true });
  $('scanRes').classList.remove('on');
  $('scanTitle').textContent = `${SC.target ? 'Исправление · ' : ''}${SC.res}, ${placeLabel(pl)} · ${maskOf(SC.res) ? 'формат ' + maskHint(maskOf(SC.res)) : ''}`;
  $('scanRaw').textContent = '';
  document.querySelectorAll('#scanModes button').forEach(b => b.classList.toggle('on', b.dataset.m === S.scanMode));
  setFrameShape();
  ocrStatus('Запуск камеры…');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    if (session !== SC.session) return;
    if (mode === 'flash') { offerNativeCamera(); return; }
    ocrStatus('Нет доступа к камере: ' + e.message + '. Разрешите камеру в настройках браузера или используйте кнопку «Фото».');
    return;
  }
  if (session !== SC.session) { stream.getTracks().forEach(track => track.stop()); return; }
  SC.stream = stream;
  SC.track = stream.getVideoTracks()[0];
  const v = $('video');
  v.srcObject = stream;
  try {
    await v.play();
    if (v.paused) throw new Error('Воспроизведение не началось');
  } catch (e) {
    if (session !== SC.session) return;
    stopStream();
    if (mode === 'flash') offerNativeCamera();
    else ocrStatus('Ошибка запуска видео. Закройте камеру и откройте её снова или используйте «Фото».');
    return;
  }
  if (session !== SC.session) return;
  startScanPreview(v, session);
  const caps = setupTrackControls();
  if (mode === 'flash') {
    await setupFlash(session);
    return;
  }
  let torchReady = true;
  if (mode === 'torch') {
    torchReady = Boolean(caps.torch) && await toggleTorch(true);
    if (session !== SC.session) return;
  }
  retryScan();
  if (!torchReady) toast('Фонарик недоступен. Камера открыта без подсветки.', 4500);
}
function setFrameShape() {
  const f = $('frame');
  $('scan').classList.toggle('code', S.scanMode === 'code');
  if (!SC.target) { f.style.top = ''; f.style.height = ''; return; }
  if (S.scanMode === 'code') { f.style.top = '22%'; f.style.height = '36%'; }
  else { f.style.top = '32%'; f.style.height = '16%'; }
}
function setupTrackControls() {
  const t = SC.track, caps = t && t.getCapabilities ? t.getCapabilities() : {};
  if (caps.focusMode?.includes('continuous')) setTrackControls({ focusMode: 'continuous' }).catch(() => {});
  const tb = $('scanTorch'); tb.hidden = SC.mode === 'flash' || !caps.torch; tb.classList.remove('on'); tb.disabled = false;
  tb.setAttribute('aria-pressed', 'false');
  const z = $('scanZoom');
  if (caps.zoom && caps.zoom.max > caps.zoom.min) {
    z.hidden = false; z.min = caps.zoom.min; z.max = Math.min(caps.zoom.max, caps.zoom.min * 8); z.step = caps.zoom.step || 0.1;
    z.value = (t.getSettings && t.getSettings().zoom) || caps.zoom.min;
  } else z.hidden = true;
  return caps;
}
function setTrackControls(changes) {
  const track = SC.track;
  const pending = SC.trackControls.then(async () => {
    if (!track || SC.track !== track) return;
    const constraints = track.getConstraints();
    const advanced = [...(constraints.advanced || []), changes];
    // Заменяем прежнее значение настройки, сохраняя подсветку и зум независимо.
    await track.applyConstraints({ ...constraints, advanced: [Object.assign({}, ...advanced)] });
  });
  SC.trackControls = pending.catch(() => {});
  return pending;
}
async function toggleTorch(on) {
  const track = SC.track, b = $('scanTorch');
  b.disabled = true;
  try {
    await setTrackControls({ torch: on });
    if (SC.track !== track) return false;
    const torch = track.getSettings?.().torch;
    if (typeof torch === 'boolean' && torch !== on) return false;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    return true;
  } catch {
    return false;
  } finally {
    if (SC.track === track) b.disabled = false;
  }
}
async function setupFlash(session) {
  try {
    const capture = new ImageCapture(SC.track);
    const caps = await capture.getPhotoCapabilities();
    if (session !== SC.session) return;
    if (caps.fillLightMode?.includes('flash')) {
      SC.capture = capture;
      $('scanFlash').hidden = false;
      $('scanFlash').disabled = false;
      ocrStatus('Наведите рамку на номер и нажмите «Снять со вспышкой»');
      return;
    }
  } catch { /* Браузер или камера могут не поддерживать управление вспышкой. */ }
  if (session === SC.session) offerNativeCamera();
}
function offerNativeCamera() {
  $('scanFlash').hidden = true;
  $('scanNativePhoto').hidden = false;
  ocrStatus('Управление вспышкой недоступно в браузере. Включите её вручную в камере телефона.');
}
function takeFlashPhoto() {
  if (!SC.capture || $('scanFlash').disabled || SC.paused) return;
  return recognizeScanPhoto(null, SC.capture);
}
// Видимая часть исходного кадра при заполнении всего экрана без растяжения.
// Рамка, распознавание текста и QR используют то же преобразование.
function cameraView(vw, vh) {
  const box = $('scan').getBoundingClientRect();
  const scale = Math.max(box.width / vw, box.height / vh);
  const w = Math.min(vw, box.width / scale), h = Math.min(vh, box.height / scale);
  return { box, scale, w, h, x: (vw - w) / 2, y: (vh - h) / 2 };
}
function startScanPreview(v, session) {
  // На iOS встроенный видеослой иногда уменьшается внутри полноэкранного
  // элемента. Выводим сам кадр поверх видео, сохраняя исходный поток для фото.
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canvas = $('scanPreview');
  if (!appleMobile || !canvas) return;
  let ctx;
  try { ctx = canvas.getContext('2d', { alpha: false }); }
  catch { return; }
  if (!ctx) return;
  const videoFrames = typeof v.requestVideoFrameCallback === 'function' && typeof v.cancelVideoFrameCallback === 'function';
  let ticket, failures = 0;
  function draw() {
    if (session !== SC.session || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;
    const { box, w, h, x, y, scale } = cameraView(v.videoWidth, v.videoHeight);
    if (!box.width || !box.height) return;
    // Ограничиваем только разрешение экрана. Фото и OCR остаются полноразмерными.
    const density = Math.min(devicePixelRatio || 1, 2, 1 / scale);
    const width = Math.round(box.width * density), height = Math.round(box.height * density);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    try {
      ctx.drawImage(v, x, y, w, h, 0, 0, width, height);
      canvas.hidden = false;
      failures = 0;
    } catch {
      // При смене разрешения первый кадр может быть недоступен. На время
      // показываем исходное видео, не прерывая запуск OCR и чтение кодов.
      canvas.hidden = true;
      if (++failures >= 3) { SC.stopPreview?.(); SC.stopPreview = null; }
    }
  }
  function next() {
    if (session !== SC.session) return;
    ticket = videoFrames ? v.requestVideoFrameCallback(next) : requestAnimationFrame(next);
    draw();
  }
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
  resize?.observe($('scan'));
  SC.stopPreview = () => {
    resize?.disconnect();
    if (videoFrames) v.cancelVideoFrameCallback(ticket);
    else cancelAnimationFrame(ticket);
    canvas.hidden = true;
    canvas.width = canvas.height = 0;
  };
  next();
}
function stopStream() {
  SC.stopPreview?.(); SC.stopPreview = null;
  if (SC.stream) SC.stream.getTracks().forEach(t => t.stop());
  SC.stream = null; SC.track = null; $('video').srcObject = null;
}
function closeScanner() {
  stopScanAudio();
  SC.on = false; SC.session++; SC.run++; SC.capture = null;
  SC.native = false; SC.processing = false; SC.shot = null; SC.paused = false;
  setQuickScan(false);
  setCameraActive(false);
  clearTimeout(SC.ocrTimer); clearTimeout(SC.codeTimer);
  stopStream(); $('scan').classList.remove('on'); $('frame').classList.remove('hit');
}
// У каждого цикла распознавания свой буфер. Пока ждём ответ, видео уже может
// показывать другой счётчик. В JPEG должен попасть именно обработанный кадр.
function snapshotFrame(frame) {
  const v = $('video');
  if (v.paused || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return false;
  if (frame.width !== v.videoWidth) frame.width = v.videoWidth;
  if (frame.height !== v.videoHeight) frame.height = v.videoHeight;
  try { frame.getContext('2d').drawImage(v, 0, 0); }
  catch { return false; }
  return true;
}
function aimRegion(frame) {
  const { box, scale, x, y } = cameraView(frame.width, frame.height);
  const fr = $('frame').getBoundingClientRect();
  return { left: x + (fr.left - box.left) / scale, top: y + (fr.top - box.top) / scale,
    width: fr.width / scale, height: fr.height / scale };
}
/* вырезаем область рамки из кадра и усиливаем контраст */
/* ey > 1 — захват выше рамки (для наклонённой строки, которая выходит за рамку по высоте) */
function grabCrop(frame, stretch = true, targetH = 240, maxW = 2000, ey = 1) {
  if (!snapshotFrame(frame)) return null;
  const vw = frame.width, vh = frame.height;
  let { left: sx, top: sy, width: sw, height: sh } = aimRegion(frame);
  if (ey > 1) { sy -= sh * (ey - 1) / 2; sh *= ey; }
  sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
  return preprocess(frame, sx, sy, sw, sh, targetH, maxW, stretch);
}
/* мелкий шрифт номера надо увеличивать в 4–6 раз: при ×3 OCR путает 9 и 8 */
function preprocess(src, sx, sy, sw, sh, targetH, maxW = 2000, stretch = true) {
  const k = Math.min(targetH / sh, maxW / sw, 6);
  const W = Math.round(sw * k), H = Math.round(sh * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
  if (!stretch) return c; // весь снимок: растяжка контраста по белому фону «съедает» мелкий шрифт
  const img = g.getImageData(0, 0, W, H), d = img.data, n = W * H;
  const gray = new Uint8ClampedArray(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 4) { const y = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8; gray[i] = y; hist[y]++; }
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc > n * 0.02) break; }
  acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > n * 0.02) break; }
  const span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; i < n; i++, j += 4) { const y = Math.max(0, Math.min(255, (gray[i] - lo) * 255 / span)); d[j] = d[j + 1] = d[j + 2] = y; d[j + 3] = 255; }
  g.putImageData(img, 0, 0);
  return c;
}
/* ---- PP-OCRv6 Small на ONNX Runtime с резервным Tesseract ---- */
let paddleFailed = false;
const usePaddle = () => S.ocrEngine !== 'tesseract' && !paddleFailed && window.PaddleOCR && window.ort;
async function getPaddle(progress) {
  await swReady;
  await PaddleOCR.load(new URL('./', location.href).href, (label, f) => progress && progress({ status: label, progress: f }));
  try { localStorage.setItem(PADDLE_READY, '1'); } catch (e) { }
  return PaddleOCR;
}
function rotCanvas(src, deg) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}
/* строки с номером по формату и уверенность модели по ним */
function paddleHits(r, res) {
  let conf = 0;
  for (const l of r.lines) if (extractNums(l.text, res).hits.length) conf = Math.max(conf, l.score);
  return conf;
}
async function startPaddleLoop(run) {
  ocrStatus('Наведите рамку на номер счётчика');
  const frame = document.createElement('canvas');
  let n = 0, miss = 0;
  const tick = async () => {
    if (!liveScan(run) || !useText()) return;
    // если номер долго не находится — пробуем выпрямить наклонённую строку (±8°), захватив область выше рамки
    const deg = miss >= 3 ? [0, -8, 8][n++ % 3] : 0;
    let cv = deg ? grabCrop(frame, false, 480, 1600, 2.6) : grabCrop(frame, false, 240, 1600);
    if (cv) {
      if (deg) cv = rotCanvas(cv, deg);
      try {
        const r = await PaddleOCR.read(cv, { maxSide: 960, maxLines: 8 });
        if (liveScan(run)) { const hit = onOcrText(r.text, paddleHits(r, SC.res), frame); miss = hit ? 0 : miss + 1; }
      } catch (e) {
        console.warn('paddle', e); paddleFailed = true;
        if (liveScan(run)) startOcrLoop(run);
        return;
      }
    }
    if (liveScan(run)) SC.ocrTimer = setTimeout(tick, 30);
  };
  tick();
}
async function startOcrLoop(run) {
  clearTimeout(SC.ocrTimer);
  if (usePaddle()) {
    try {
      await getPaddle(m => { if (liveScan(run)) ocrStatus(`Загрузка распознавания (${m.status})… ${m.progress ? Math.round(m.progress * 100) + '%' : ''}`); });
      if (liveScan(run)) startPaddleLoop(run);
      return;
    } catch (e) {
      console.warn('paddle', e); paddleFailed = true;
      if (!liveScan(run)) return;
      ocrStatus('Модуль PaddleOCR не загрузился — работаю на Tesseract');
    }
  }
  let w;
  try {
    w = await getOcr(m => { if (liveScan(run)) ocrStatus(`Загрузка распознавания… ${m.progress ? Math.round(m.progress * 100) + '%' : ''}`); });
  } catch (e) {
    if (liveScan(run)) {
      if (!useCode() || !barcode) finishScanAudio(run, false);
      ocrStatus('Не удалось загрузить распознавание: ' + e.message);
    }
    return;
  }
  if (!liveScan(run)) return;
  ocrStatus('Наведите рамку на номер счётчика');
  const frame = document.createElement('canvas');
  let n = 0;
  const tick = async () => {
    if (!liveScan(run) || !useText()) return;
    const cv = grabCrop(frame);
    if (cv) {
      try {
        // кадры по очереди: «только цифры» и «весь текст» — второй лучше разделяет «№», подписи и номер
        await setWhitelist(w, (n++ % 2) === 0);
        const { data } = await w.recognize(cv);
        if (liveScan(run)) onOcrText(data.text || '', 0, frame);
      } catch (e) { console.warn(e); }
    }
    if (liveScan(run)) SC.ocrTimer = setTimeout(tick, 80);
  };
  tick();
}
/* conf — уверенность модели по строке с номером (PaddleOCR); при ≥0.95 хватает одного кадра,
   иначе номер должен совпасть в двух кадрах */
function onOcrText(text, conf = 0, frame = null) {
  const ex = extractNums(text, SC.res);
  $('scanRaw').textContent = text.replace(/\s+/g, ' ').trim().slice(0, 60);
  SC.hist.push(ex.hits); if (SC.hist.length > 6) SC.hist.shift();
  if (conf >= 0.95 && ex.hits.length === 1) { showResult(ex.hits[0], `Распознано по цифрам (${Math.round(conf * 100)}%)`, ex.all, null, frame); return true; }
  const counts = new Map();
  for (const fr of SC.hist) for (const h of fr) counts.set(h, (counts.get(h) || 0) + 1);
  const best = [...counts.entries()].filter(([num]) => ex.hits.includes(num)).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] >= 2) showResult(best[0], 'Распознано по цифрам', ex.all, null, frame);
  else if (ex.hits.length) { $('frame').classList.add('hit'); ocrStatus('Держите ровно… ' + ex.hits[0]); }
  else { $('frame').classList.remove('hit'); ocrStatus(ex.all.length ? 'Видно: ' + ex.all.slice(0, 3).join(', ') + ' — не по формату' : 'Наведите рамку на номер счётчика'); }
  return ex.hits.length > 0;
}
async function startCodeLoop(run, startText) {
  clearTimeout(SC.codeTimer);
  const bd = await getBarcode();
  if (!liveScan(run)) return;
  if (!bd) {
    if (startText) startOcrLoop(run);
    else { finishScanAudio(run, false); ocrStatus('Штрихкоды на этом устройстве не поддерживаются'); }
    return;
  }
  const frame = document.createElement('canvas'), region = document.createElement('canvas');
  const zoom = document.createElement('canvas');
  let n = 0;
  const tick = async () => {
    if (!liveScan(run) || !useCode()) return;
    if (snapshotFrame(frame)) {
      try {
        // Декодер видит только рамку. В базу по-прежнему идёт полный исходный кадр.
        const src = (n++ % 2) ? centerCrop(frame, zoom) : codeRegion(frame, region);
        const codes = await bd.detect(src);
        if (liveScan(run) && codes && codes.length) onCodes(codes, frame);
      } catch (e) { console.warn(e); }
    }
    if (!liveScan(run)) return;
    // В авторежиме текст подключается после проверки рамки и увеличенного центра.
    if (startText && n === 2) startOcrLoop(run);
    SC.codeTimer = setTimeout(tick, 150);
  };
  tick();
}
function codeRegion(frame, c = document.createElement('canvas')) {
  const { left, top, width, height } = aimRegion(frame);
  const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  c.getContext('2d').drawImage(frame, left, top, width, height, 0, 0, w, h);
  return c;
}
// Даже при увеличении мелкого кода не захватываем соседние счётчики за рамкой.
function centerCrop(frame, c = centerCrop.c || document.createElement('canvas')) {
  const { left, top, width, height } = aimRegion(frame);
  const side = Math.min(width, height);
  const x = left + (width - side) / 2, y = top + (height - side) / 2;
  const out = Math.max(1, Math.min(1400, Math.round(side * 2)));
  if (c.width !== out) c.width = out;
  if (c.height !== out) c.height = out;
  c.getContext('2d').drawImage(frame, x, y, side, side, 0, 0, out, out);
  return c;
}
const codeName = f => /qr/.test(f) ? 'QR-код' : /matrix/.test(f) ? 'DataMatrix' : 'Штрихкод';
function onCodes(codes, frame) {
  const decoded = codes.map(c => {
    const raw = String(c.rawValue || '');
    return { raw, kind: codeName(c.format), ex: extractNums(raw, SC.res) };
  });
  const choices = [...new Set(decoded.flatMap(c => c.ex.hits))];
  if (choices.length > 1) {
    return showResult('', 'В рамке несколько кодов. Выберите номер.', choices, null, frame);
  }
  for (const { raw, kind, ex } of decoded) {
    if (ex.hits.length) return showResult(ex.hits[0], `${kind}: ${raw.slice(0, 40)}`, ex.all, null, frame);
  }
  // Номер вне маски можно подтвердить вручную. Порядок ответа декодера
  // не должен решать, какой из нескольких неподходящих номеров принять.
  const candidates = new Map();
  for (const { raw, kind, ex } of decoded) {
    const text = raw.trim();
    const clean = /^[\d_\-]{6,20}$/.test(text);
    if (!text || (!clean && S.scanMode !== 'code')) continue;
    const num = clean ? normalizeNum(text, SC.res) : [...ex.all].sort((a, b) => b.length - a.length)[0] || text;
    candidates.set(num, { kind, text, all: ex.all });
  }
  if (!candidates.size) return;
  const warning = 'не по формату ' + maskHint(maskOf(SC.res));
  if (candidates.size > 1) return showResult('', 'Номера ' + warning + '. Выберите нужный.', [...candidates.keys()], null, frame);
  const [num, { kind, text, all }] = candidates.entries().next().value;
  showResult(num, `${kind}: ${text.slice(0, 40)} — ${warning}`, all, null, frame);
}
function checkScanNumber() {
  const place = SC.target?.draft || curPlace();
  const dup = numberMatch(place, normalizeNum($('scanResNum').value, place.res), SC.target?.id);
  ocrStatus(dup ? '⚠ ' + matchText(dup) : '');
}
function showResult(num, src, all, capturedPhoto = null, frame = null) {
  if (!SC.on || SC.paused) return;
  if (!capturedPhoto && SC.ignore && Date.now() < SC.ignore.until && SC.ignore.numbers.includes(num)) {
    ocrStatus('Наведите камеру на следующий счётчик');
    return;
  }
  SC.paused = true; clearTimeout(SC.ocrTimer); clearTimeout(SC.codeTimer);
  finishScanAudio(SC.run, true);
  try { navigator.vibrate?.(80); } catch { }
  const v = $('video');
  SC.shot = capturedPhoto ? Promise.resolve(capturedPhoto)
    : toJpeg(frame || v, frame?.width || v.videoWidth, frame?.height || v.videoHeight).catch(() => null);
  SC.detected = num;
  $('frame').classList.add('hit');
  $('scanResSrc').textContent = src;
  $('scanResNum').value = num;
  const m = maskOf(SC.res);
  const alts = [...new Set((all || []).map(d => num ? applyMask(d, m) : d))].filter(x => x !== num).slice(0, 6);
  $('scanCands').innerHTML = alts.map(a => `<button type="button">${esc(a)}</button>`).join('');
  checkScanNumber();
  $('scanRes').classList.add('on');
  $('scan').classList.add('result');
  $('scan').querySelector('.bottom').scrollTop = 0;
  updateSaveButtons();
  SC.lastSrc = capturedPhoto ? 'фото' : /QR/.test(src) ? 'QR' : /Штрих|DataMatrix/.test(src) ? 'штрихкод' : 'камера';
}
function retryScan() {
  if (!SC.on) return;
  const run = ++SC.run;
  SC.paused = false; SC.hist = []; SC.shot = null; SC.detected = '';
  $('scan').classList.remove('result');
  $('scanResNum').value = ''; $('scanCands').replaceChildren(); $('scanRaw').textContent = '';
  $('scanRes').classList.remove('on'); $('frame').classList.remove('hit');
  updateSaveButtons();
  if (SC.mode === 'flash') {
    if (SC.capture) {
      $('scanFlash').disabled = false;
      ocrStatus('Наведите рамку на номер и нажмите «Снять со вспышкой»');
    } else offerNativeCamera();
    return;
  }
  if (!SC.track) return;
  startScanAudio(run);
  ocrStatus('Наведите рамку на номер счётчика');
  if (useCode()) startCodeLoop(run, useText());
  else startOcrLoop(run);
}
function cancelScanner() {
  const t = SC.target; SC.target = null;
  closeScanner();
  if (t) openEdit(t.id, t.draft, t.shot);
}
async function acceptScan() {
  if (!SC.on || !SC.paused || SC.processing || savingReading) return;
  const v = $('scanResNum').value.trim();
  if (!v) { $('scanResNum').focus(); return; }
  const shot = SC.shot, session = SC.session;
  SC.processing = true;
  updateSaveButtons();
  const photo = await Promise.resolve(shot).catch(() => null);
  if (!SC.on || session !== SC.session) return;
  SC.processing = false;
  updateSaveButtons();
  if (shot !== SC.shot) return;
  if (!photo?.size) { toast('Нет кадра. Нажмите «Ещё раз».'); return; }
  const t = SC.target; SC.target = null;
  closeScanner();
  if (t) { openEdit(t.id, { ...t.draft, num: normalizeNum(v, t.draft.res) }, photo); return; }
  resetPhoto();
  $('inNum').value = normalizeNum(v, S.cur.res);
  $('inNum').dataset.src = SC.lastSrc || 'камера';
  checkNumField();
  setPending(photo);
}
let wlState = true;
async function setWhitelist(w, digitsOnly, psm) {
  const p = {};
  if (digitsOnly !== wlState) { p.tessedit_char_whitelist = digitsOnly ? '0123456789-_' : ''; wlState = digitsOnly; }
  if (psm) p.tessedit_pageseg_mode = psm;
  if (Object.keys(p).length) await w.setParameters(p);
}
async function detectCodes(bd, src, res) {
  const found = [], all = [];
  let codes = [];
  try { codes = await bd.detect(src); } catch (e) { }
  if (!codes.length && src.width && Math.max(src.width, src.height) < 1600) { // мелкий QR — пробуем увеличенным
    const c = document.createElement('canvas'), k = 2; c.width = src.width * k; c.height = src.height * k;
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    try { codes = await bd.detect(c); } catch (e) { }
  }
  for (const c of codes) { const ex = extractNums(c.rawValue || '', res); found.push(...ex.hits); all.push(...ex.all); }
  return { found, all, codes };
}
/* распознавание с фотографии (запасной вариант, если живая камера недоступна) */
let photoRun = 0, photoBusy = false;
function updateSaveButtons() {
  const busy = photoBusy || !!savingReading || !!SC.processing;
  const quick = SC.on && !SC.target;
  const ready = SC.paused && SC.shot && $('scanResNum').value.trim();
  $('scanAccept').disabled = busy || !ready;
  $('btnSaveSame').disabled = $('btnSaveNext').disabled = busy || (quick && !ready);
  $('scanPlace').inert = !!savingReading || SC.processing;
  $('scanRes').inert = !!savingReading || !!SC.processing;
  $('scanClose').disabled = quick && !!savingReading;
  $('inNum').readOnly = busy;
  $('btnPhoto').disabled = !!savingReading;
  $('btnScan').disabled = busy;
}
function resetPhoto() {
  ++photoRun; photoBusy = false;
  setPending(null);
  $('inNum').value = ''; delete $('inNum').dataset.src;
  $('numMsg').innerHTML = '';
  updateSaveButtons();
}
async function recognizeScanPhoto(file, capture = null) {
  if (!SC.on || SC.processing || savingReading) return;
  const session = SC.session, run = SC.run;
  SC.processing = true;
  $('scanFlash').disabled = $('scanNativePhoto').disabled = true;
  updateSaveButtons();
  try {
    if (capture) {
      ocrStatus('Снимаю со вспышкой…');
      try { file = await capture.takePhoto({ fillLightMode: 'flash' }); }
      catch {
        if (SC.session === session && SC.run === run) { SC.capture = null; offerNativeCamera(); }
        return;
      }
    }
    if (SC.session === session && SC.run === run) await recognizePhoto(file, session, !!capture);
  }
  finally {
    if (SC.session === session) {
      SC.processing = false;
      $('scanFlash').disabled = $('scanNativePhoto').disabled = false;
      updateSaveButtons();
    }
  }
}
async function recognizePhoto(file, session = null, useAim = false) {
  if (savingReading) return;
  const inCamera = session !== null;
  if (!inCamera) { resetPhoto(); photoBusy = true; updateSaveButtons(); }
  const run = inCamera ? SC.run : photoRun;
  const current = () => inCamera ? SC.on && SC.session === session && SC.run === run : run === photoRun;
  const soundOwner = Symbol('photo');
  startScanAudio(soundOwner);
  let recognized = false;
  const box = $(inCamera ? 'scanStatus' : 'numMsg');
  box.innerHTML = '<div class="msg">Распознаю фото…</div>';
  try {
    const original = await createImageBitmap(file);
    const image = await toJpeg(original, original.width, original.height);
    if (!current()) return;
    if (!image) throw new Error('Файл изображения недоступен');
    const bmp = useAim ? codeRegion(original) : original;
    if (!inCamera) setPending(image);
    const res = inCamera ? SC.res : S.cur.res;
    let found = [], all = [];
    const bd = await getBarcode();
    if (bd) { const r = await detectCodes(bd, bmp, res); found.push(...r.found); all.push(...r.all); }
    if (!current()) return;
    if (!found.length && usePaddle()) {
      try {
        await getPaddle(m => current() && (box.innerHTML = `<div class="msg">Загрузка распознавания (${esc(m.status)})… ${m.progress ? Math.round(m.progress * 100) + '%' : ''}</div>`));
        if (!current()) return;
        box.innerHTML = '<div class="msg">Распознаю фото…</div>';
        const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        for (const deg of [0, -7, 7]) { // наклонённый номер — повтор с поворотом
          const r = await PaddleOCR.read(deg ? rotCanvas(c, deg) : c, { maxSide: 1280, maxLines: 40 });
          if (!current()) return;
          const ex = extractNums(r.text, res);
          all.push(...ex.all);
          if (!ex.hits.length) continue;
          const scores = new Map();
          for (const line of r.lines) {
            for (const num of extractNums(line.text, res).hits) {
              scores.set(num, Math.max(scores.get(num) || 0, line.score));
            }
          }
          found = ex.hits.sort((a, b) => (scores.get(b) || 0) - (scores.get(a) || 0));
          break;
        }
      } catch (e) { if (!current()) return; console.warn('paddle', e); paddleFailed = true; }
    }
    if (!found.length) { // запасной модуль
    const w = await getOcr(m => current() && (box.innerHTML = `<div class="msg">Загрузка распознавания… ${m.progress ? Math.round(m.progress * 100) + '%' : ''}</div>`));
    // весь снимок, без ограничения «только цифры»: так OCR находит строку «№ 20_3969714» среди надписей
    const k = Math.min(2400 / Math.max(bmp.width, bmp.height), 6);
    await setWhitelist(w, false, '11');
    try {
      for (const stretch of [false, true]) {
        const big = preprocess(bmp, 0, 0, bmp.width, bmp.height, bmp.height * k, bmp.width * k + 1, stretch);
        const { data } = await w.recognize(big); const ex = extractNums(data.text, res);
        found.push(...ex.hits); all.push(...ex.all);
        if (ex.hits.length) break;
      }
    } finally { await setWhitelist(w, true, '6'); }
    }
    if (!current()) return;
    found = [...new Set(found)];
    const m = maskOf(res);
    if (inCamera) {
      recognized = found.length > 0;
      if (found.length > 1) {
        showResult('', 'Несколько номеров. Выберите нужный.', found, image);
        return;
      }
      showResult(found[0] || '', recognized ? 'Распознано по фото' : 'Введите номер вручную или переснимите', all, image);
      return;
    }
    const alts = [...new Set(all.map(d => applyMask(d, m)))].filter(x => !found.includes(x)).slice(0, 8);
    if (found.length) { $('inNum').value = found[0]; $('inNum').dataset.src = 'фото'; renderPending(); }
    const chips = [...found.slice(1), ...alts];
    box.innerHTML = (found.length ? `<div class="msg ok">Найдено: ${esc(found[0])} — проверьте</div>` : '<div class="msg warn">Номер по формату не найден. Снимите ближе и ровнее или введите вручную.</div>') +
      (chips.length ? `<div class="chips">${chips.map(c => `<button type="button" class="chip" data-pick="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : '');
    if (found.length) { const keep = box.innerHTML; checkNumField(); box.innerHTML = keep + box.innerHTML; }
    recognized = found.length > 0;
  } catch (e) {
    if (current()) { console.error(e); box.innerHTML = `<div class="msg bad">Ошибка распознавания: ${esc(e.message)}</div>`; }
  } finally {
    if (current() && !inCamera) { photoBusy = false; updateSaveButtons(); }
    finishScanAudio(soundOwner, recognized);
  }
}

/* ---------------- события ---------------- */
function bindLocationWheel(input, min, max, emptyLabel) {
  const drum = input.nextElementSibling;
  const panel = input.parentElement;
  const column = panel.parentElement;
  const toggle = column.querySelector('.drum-toggle');
  const summary = toggle.querySelector('strong');
  const clear = input.parentElement.querySelector('.drum-clear');
  const values = Array.from({ length: max - min + 1 }, (_, i) => String(min + i));
  const dashIndex = Math.max(0, -min);
  values.splice(dashIndex, 0, '');
  const count = values.length;
  drum.setAttribute('aria-valuemin', min);
  drum.setAttribute('aria-valuemax', max);
  // Три копии диапазона дают непрерывный переход через границу.
  const cycle = values.map(v => `<div class="drum-row" aria-hidden="true" data-value="${v}"><span>${v || '—'}</span></div>`).join('');
  drum.innerHTML = cycle.repeat(3);
  const dash = drum.children[count + dashIndex];
  const extra = document.createElement('div');
  extra.className = 'drum-row';
  extra.setAttribute('aria-hidden', 'true');
  extra.append(document.createElement('span'));
  let timer, closeTimer, drag = null, dragged = false, touching = false;
  const height = () => dash.offsetHeight;
  const numeric = v => v !== '' && Number.isInteger(+v) && String(+v) === v && +v >= min && +v <= max;

  function paint() {
    if (!height()) return;
    const pos = drum.scrollTop / height();
    const center = Math.max(0, Math.min(drum.children.length - 1, Math.round(pos)));
    for (let i = Math.max(0, center - 3); i <= Math.min(drum.children.length - 1, center + 3); i++) {
      const d = Math.min(1, Math.abs(i - pos) / 2.7);
      const text = drum.children[i].firstElementChild;
      text.style.opacity = String(1 - d * .84);
      text.style.transform = `scale(${1 - d * .18}, ${1 - d * .43})`;
    }
    const value = drum.children[center].dataset.value;
    summary.textContent = value || '—';
    if (numeric(value)) drum.setAttribute('aria-valuenow', value);
    else drum.removeAttribute('aria-valuenow');
    drum.setAttribute('aria-valuetext', value || emptyLabel);
    clear.hidden = !value;
    if (value !== input.value) {
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  function align() {
    clearTimeout(timer);
    const value = input.value;
    summary.textContent = value || '—';
    const index = values.indexOf(value);
    if (index >= 0) extra.remove();
    else {
      extra.dataset.value = value;
      extra.firstElementChild.textContent = value;
      if (!extra.parentNode) dash.before(extra);
    }
    if (!height()) return;
    drum.scrollTop = (count + (index >= 0 ? index : dashIndex)) * height();
    paint();
  }
  locationDrums.set(input, { align });
  function close(focus = false) {
    if (panel.hidden) return;
    paint();
    clearTimeout(closeTimer);
    closeTimer = 0;
    clearTimeout(timer);
    drag = null;
    touching = false;
    drum.classList.remove('dragging');
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    activeDrum = null;
    if (focus) toggle.focus({ preventScroll: true });
  }
  function closeAfterScroll() {
    clearTimeout(closeTimer);
    if (!touching && !drag && !panel.hidden) closeTimer = setTimeout(() => close(true), 950);
  }
  toggle.onclick = () => {
    if (!panel.hidden) { close(true); return; }
    activeDrum?.close();
    activeDrum = { column, close };
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    align();
    drum.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  column.addEventListener('focusout', e => {
    if (e.relatedTarget && !column.contains(e.relatedTarget)) close();
  });
  drum.addEventListener('touchstart', () => { touching = true; clearTimeout(closeTimer); }, { passive: true });
  const releaseTouch = () => { touching = false; if (!panel.hidden) closeAfterScroll(); };
  drum.addEventListener('touchend', releaseTouch);
  drum.addEventListener('touchcancel', releaseTouch);
  new ResizeObserver(align).observe(drum);
  drum.addEventListener('scroll', () => {
    if (panel.hidden) return;
    const previous = input.value;
    paint();
    if (previous !== input.value || closeTimer) closeAfterScroll();
    clearTimeout(timer);
    timer = setTimeout(() => { if (!drag && height()) align(); }, 180);
  });
  function go(index, smooth = false) {
    const behavior = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant';
    drum.scrollTo({ top: index * height(), behavior });
    if (behavior === 'instant') paint();
  }
  function choose(value) {
    input.value = value;
    align();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  for (const button of column.querySelectorAll('[data-step]')) {
    button.onclick = () => {
      activeDrum?.close();
      const current = values.indexOf(input.value);
      const index = current < 0 ? dashIndex : current;
      choose(values[(index + Number(button.dataset.step) + count) % count]);
    };
  }
  clear.onclick = () => { choose(''); close(true); };
  drum.onkeydown = e => {
    if (['Escape', 'Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); close(true); return; }
    const delta = { ArrowUp: -1, ArrowDown: 1, PageUp: -10, PageDown: 10 }[e.key];
    if (delta !== undefined) go(Math.round(drum.scrollTop / height()) + delta);
    else if (e.key === 'Home' || e.key === 'End') choose(String(e.key === 'Home' ? min : max));
    else if (e.key === 'Delete' || e.key === 'Backspace') choose('');
    else return;
    e.preventDefault();
  };
  drum.onclick = e => {
    if (dragged) return;
    const row = e.target.closest('.drum-row');
    if (row) { choose(row.dataset.value); close(true); }
  };
  // На телефоне инерцию обеспечивает браузер. На компьютере можно тянуть мышью.
  drum.onpointerdown = e => {
    clearTimeout(closeTimer);
    dragged = false;
    if (e.pointerType === 'mouse' && e.button === 0) drag = { y: e.clientY, top: drum.scrollTop };
  };
  drum.onpointermove = e => {
    if (!drag || !(e.buttons & 1)) return;
    const distance = drag.y - e.clientY;
    if (!dragged && Math.abs(distance) < 4) return;
    dragged = true;
    drum.setPointerCapture(e.pointerId);
    drum.classList.add('dragging');
    drum.scrollTop = drag.top + distance;
  };
  function endDrag() {
    if (!drag) return;
    drag = null;
    if (dragged) {
      const index = Math.round(drum.scrollTop / height());
      drum.classList.remove('dragging');
      go(index, true);
      closeAfterScroll();
    }
  }
  drum.onpointerup = drum.onpointercancel = drum.onlostpointercapture = endDrag;
  drum.onpointerleave = e => { if (!drum.hasPointerCapture(e.pointerId)) endDrag(); };
}
function bindCameraLaunch() {
  const launch = $('btnScan');
  const modes = Object.keys(CAMERA_LABELS);
  const tapSlop = 12, swipeDistance = 32; // CSS-пиксели
  let modeIndex = modes.indexOf('normal');
  let start, suppressClick = false;
  function showMode() {
    const mode = modes[modeIndex];
    launch.dataset.mode = mode;
    launch.title = CAMERA_LABELS[mode];
    $('cameraModeLabel').textContent = CAMERA_LABELS[mode];
  }
  function changeMode(step) {
    modeIndex = (modeIndex + step + modes.length) % modes.length;
    showMode();
  }
  showMode();
  launch.onpointerdown = e => {
    if (!e.isPrimary) {
      if (e.pointerType === 'touch') start = null;
      return;
    }
    if (e.button !== 0 || launch.disabled) return;
    // После быстрых свайпов браузер иногда не посылает click. Касание
    // обрабатываем на pointerup, а возможный следом click пропускаем.
    suppressClick = e.pointerType === 'touch';
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    launch.setPointerCapture(e.pointerId);
  };
  launch.onpointermove = e => {
    if (start?.id === e.pointerId && Math.hypot(start.x - e.clientX, start.y - e.clientY) > tapSlop) {
      start.moved = true;
    }
  };
  launch.onpointerup = e => {
    if (start?.id !== e.pointerId) return;
    const gesture = start;
    start = null;
    if (launch.disabled || document.hidden) return;
    const dx = gesture.x - e.clientX, dy = Math.abs(gesture.y - e.clientY);
    if (Math.abs(dx) >= swipeDistance && Math.abs(dx) > dy) {
      suppressClick = true;
      changeMode(dx > 0 ? 1 : -1);
      return;
    }
    if (e.pointerType !== 'touch' || gesture.moved || Math.hypot(dx, dy) > tapSlop) return;
    // Захват указателя доставляет pointerup и за пределами кнопки.
    const rect = launch.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom) return;
    openScanner(null, modes[modeIndex]);
  };
  launch.onpointercancel = launch.onlostpointercapture = e => {
    if (start?.id === e.pointerId) start = null;
  };
  // Иначе браузер может отправить вторичный клик уже в меню открытой камеры.
  launch.addEventListener('touchend', e => {
    if (suppressClick && e.cancelable) e.preventDefault();
  }, { passive: false });
  launch.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    changeMode(e.key === 'ArrowLeft' ? 1 : -1);
  };
  launch.onclick = e => {
    if (suppressClick && e.detail !== 0) { suppressClick = false; return; }
    openScanner(null, modes[modeIndex]);
  };
}
// Копия v2 содержит JPEG в том же JSON. Прежние копии содержат только отметки о фото.
function photoDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function backupProject() {
  const button = $('btnBackup');
  button.disabled = true;
  try {
    readSettings();
    await pendingWrite;
    const snapshot = await PDB.read();
    if (snapshot.revision !== revision) throw new StaleState();
    const parts = [JSON.stringify({ ...snapshot.state, backupVersion: 2 }).slice(0, -1), ',"images":['];
    let n = 0;
    for (const r of snapshot.state.recs) {
      if (!r.photo) continue;
      const image = await PDB.get(r.id);
      if (!image) throw new Error('Нет снимка для ' + photoBase(r) + '. Проверьте запись.');
      parts.push(new Blob([n++ ? ',' : '', JSON.stringify([r.id, await photoDataUrl(image)])]));
    }
    parts.push(']}');
    if (await PDB.version() !== snapshot.revision) throw new StaleState();
    download(new Blob(parts, { type: 'application/json' }), fileName().replace(/\.xlsx$/, '.json'));
    toast('Копия подготовлена. Фотографий: ' + n);
  } catch (e) { toast('Копия не создана: ' + e.message, 7000); }
  finally { button.disabled = false; }
}
async function restoreProject(file) {
  try {
    const { images, backupVersion, ...data } = JSON.parse(await file.text());
    if (backupVersion && backupVersion !== 2) throw new Error('Неизвестный формат копии');
    const restored = normalizeState(data);
    const photos = new Map(), ids = new Set();
    if (backupVersion === 2) {
      if (!Array.isArray(images)) throw new Error('Отсутствует список фото');
      for (const [id, url] of images) {
        if (typeof url !== 'string' || !/^data:image\/jpeg;base64,/i.test(url) || photos.has(id)) throw new Error('Некорректная фотография');
        const binary = atob(url.slice(url.indexOf(',') + 1));
        const blob = new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))], { type: 'image/jpeg' });
        (await createImageBitmap(blob)).close();
        photos.set(id, blob);
      }
    }
    let missing = 0;
    for (const r of restored.recs) {
      if (!r.id || ids.has(r.id) || !RES.includes(r.res)) throw new Error('Повтор или ошибка в списке счётчиков');
      ids.add(r.id);
      if (!r.photo) continue;
      if (backupVersion === 2) {
        if (!photos.has(r.id)) throw new Error('В копии отсутствует снимок ' + photoBase(r));
      } else {
        const existing = await PDB.get(r.id);
        if (existing) photos.set(r.id, existing);
        else { delete r.photo; missing++; }
      }
    }
    if (photos.size !== restored.recs.filter(r => r.photo).length) throw new Error('Фото не соответствуют списку');
    const warning = missing ? `<br>В старой копии отсутствуют фото: ${missing}. Эти записи восстановятся без снимков.` : '';
    // Резервная копия должна восстанавливаться целиком, в том числе со старыми ошибками.
    const conflicts = importConflicts(restored.recs, false);
    const checkList = 'Проверьте записи во вкладке «Список» с фильтром «Разные квартиры».';
    const notice = conflicts.size ? `<div class="msg bad">${conflictSummary(conflicts)}<br><br>${checkList}</div>` : '';
    if (!await ask('Восстановить?', `Текущие записи и фото будут заменены. В копии записей: ${restored.recs.length}, фото: ${photos.size}.${warning}${notice}`,
      conflicts.size ? 'Восстановить с повторами' : 'Восстановить')) return;
    const { recs, ...fields } = restored;
    clearTimeout(prefsTimer); prefsTimer = null;
    await pendingWrite;
    revision = await PDB.commit(revision, fields, { all: recs, photos, clearPhotos: true });
    S = restored;
    resetPhoto(); renderHeader(); renderFile();
    $('fileMsg').innerHTML = conflicts.size ? `<div class="msg warn">Номеров в разных квартирах — ${conflicts.size}. ${checkList}</div>` : '';
    toast(missing ? 'Восстановлено. Отсутствует фото: ' + missing : 'Восстановлено', 5000);
  } catch (e) { $('fileMsg').innerHTML = `<div class="msg bad">Восстановление отменено: ${esc(e.message)}</div>`; }
}

function bind() {
  document.addEventListener('click', e => {
    if (activeDrum && !activeDrum.column.contains(e.target)) activeDrum.close();
  });
  document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => { if (curView === 'file') readSettings(); showView(b.dataset.v); });
  $('resSeg').onclick = e => {
    const b = e.target.closest('button');
    if (!b || savingReading) return;
    if (b.dataset.r !== S.cur.res && (pending || photoBusy)) resetPhoto();
    S.cur.res = b.dataset.r; savePrefs(); renderInput();
  };
  for (const [field, range] of Object.entries(locationRanges)) {
    bindLocationWheel($('in' + field), ...range);
    bindLocationWheel($('e' + field), ...range);
    $('in' + field).onchange = () => { syncCur(); renderPlace(); };
  }
  $('inBld').onchange = onBldChanged;
  $('inBld').oninput = updBldPreview;
  bindLocationWheel($('inSec'), 1, SEC_MAX, 'Без секции');
  bindLocationWheel($('eSec'), 1, SEC_MAX, 'Без секции');
  $('inSec').onchange = onBldChanged;
  $('inType').onchange = () => { syncCur(); renderPlace(); };
  $('inMeterType').onchange = syncCur;
  $('inName').onchange = onNameChanged;
  $('inName').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('inName').blur(); } };
  $('nameDec').onclick = () => stepName(-1);
  $('nameInc').onclick = () => stepName(1);
  $('prevEmpty').onclick = () => jumpEmpty(-1);
  $('nextEmpty').onclick = () => jumpEmpty(1);
  $('inNum').oninput = () => { $('inNum').dataset.src = 'ручной'; checkNumField(); renderPending(); };
  $('photoBox').onclick = e => {
    if (e.target.id === 'photoDrop') { if (photoBusy) resetPhoto(); else setPending(null); }
    else if (e.target.dataset.view && pending) viewPhoto(pending.url);
  };
  $('ePhoto').onclick = e => { if (e.target.dataset.view && editPhotoUrl) viewPhoto(editPhotoUrl); };
  $('photoView').onclick = () => $('photoView').classList.remove('on');
  $('ePhotoBtn').onclick = () => $('ePhotoInput').click();
  $('ePhotoInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) editTakePhoto(f); };
  $('inNum').onblur = () => { const v = normalizeNum($('inNum').value, S.cur.res); if (v !== $('inNum').value) { $('inNum').value = v; checkNumField(); } };
  $('inNum').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveCurrent(true); } };
  $('numMsg').onclick = e => { const b = e.target.closest('[data-pick]'); if (b) { $('inNum').value = b.dataset.pick; checkNumField(); } };
  $('btnSaveNext').onclick = () => saveCurrent(true);
  $('btnSaveSame').onclick = () => saveCurrent(false);
  bindCameraLaunch();
  $('placeInfo').onclick = e => { const c = e.target.closest('[data-id]'); if (c) openEdit(c.dataset.id); };
  $('eRescan').onclick = editRescan;
  $('eClear').onclick = () => $('dlgEdit').close('clear');
  $('eNum').oninput = checkEditNum;
  for (const field of ['eBld', 'eName', 'eType']) $(field).oninput = checkEditNum;
  $('eSec').onchange = checkEditNum;
  $('eRes').onchange = () => { renderEditMeterType(); checkEditNum(); };
  $('btnPhoto').onclick = () => { prepareScanAudio(); syncCur(); $('photoInput').click(); };
  $('photoInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) recognizePhoto(f); };
  $('recentTbl').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) openEdit(tr.dataset.id); };
  // сканер
  $('scanClose').onclick = cancelScanner;
  $('scanPlaceToggle').onclick = () => setScanPlaceVisible($('scanPlace').hidden);
  $('scanRetry').onclick = () => { SC.ignore = null; retryScan(); };
  $('scanAccept').onclick = acceptScan;
  $('scanResNum').oninput = () => { checkScanNumber(); updateSaveButtons(); };
  $('scanCands').onclick = e => {
    const b = e.target.closest('button');
    if (b) { $('scanResNum').value = b.textContent; checkScanNumber(); updateSaveButtons(); }
  };
  $('scanModes').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    S.scanMode = b.dataset.m; savePrefs();
    document.querySelectorAll('#scanModes button').forEach(x => x.classList.toggle('on', x === b));
    setFrameShape(); if (!SC.paused) retryScan();
  };
  $('scanTorch').onclick = async () => {
    const session = SC.session, on = $('scanTorch').getAttribute('aria-pressed') !== 'true';
    if (!await toggleTorch(on) && session === SC.session) toast('Фонарик недоступен');
  };
  $('scanZoom').oninput = e => setTrackControls({ zoom: +e.target.value }).catch(() => {});
  $('scanFlash').onclick = takeFlashPhoto;
  $('scanNativePhoto').onclick = () => { SC.native = true; $('scanFile').click(); };
  $('scanFile').oncancel = () => { SC.native = false; };
  $('scanFile').onchange = e => {
    const file = e.target.files[0]; e.target.value = '';
    const requested = SC.native; SC.native = false;
    if (file && requested && SC.on) recognizeScanPhoto(file);
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    stopScanAudio();
    if (SC.on && !SC.native) cancelScanner();
  });
  // список
  $('btnMeterTypes').onclick = () => saveMeterTypes();
  $('meterTypes').onchange = () => saveMeterTypes(false);
  ['fRes', 'fBld'].forEach(id => $(id).onchange = renderList);
  $('fState').onchange = () => {
    // У одного номера могут быть разные строения и ресурсы. Показываем обе записи.
    if ($('fState').value === 'conflict') $('fRes').value = $('fBld').value = $('fText').value = '';
    renderList();
  };
  $('fText').oninput = renderList;
  $('listTbl').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) openEdit(tr.dataset.id); };
  $('dlgEdit').addEventListener('close', closeEdit);
  // файл
  ['sAddr', 'sWorker', 'sBlds', 'sTypes', 'sPad', 'sSort', 'sEngine'].forEach(id => $(id).addEventListener('change', readSettings));
  $('maskBox').addEventListener('change', readSettings);
  $('btnExportZip').onclick = () => doExport(true, true);
  $('btnExport').onclick = () => doExport(true, false);
  $('btnExportSave').onclick = () => doExport(false, !!S.recs.some(r => r.photo));
  $('btnImport').onclick = () => $('importInput').click();
  $('importInput').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) doImport(f); };
  $('btnBackup').onclick = backupProject;
  $('btnRestore').onclick = () => $('restoreInput').click();
  $('restoreInput').onchange = e => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) return restoreProject(f);
  };
  $('btnLock').onclick = async () => {
    if (!await readSettings()) return;
    try { sessionStorage.removeItem('unlocked'); } catch (e) { }
    location.reload();
  };
  $('btnClear').onclick = async () => {
    if (!await ask('Очистить всё?', `Будут удалены все <b>${S.recs.length}</b> записей. Настройки сохранятся.<br>Перед этим лучше выгрузить Excel.`, 'Удалить всё')) return;
    const beforeState = JSON.parse(JSON.stringify(S));
    S.recs = []; S.channels = []; S.ord = 0;
    if (!await save({ all: [], clearPhotos: true })) { S = beforeState; return; }
    resetPhoto(); renderFile(); toast('Данные и фото очищены');
  };
}

/* ---------------- запуск ---------------- */
function init() {
  bind();
  renderHeader();
  renderInput();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    swReady = navigator.serviceWorker.register('sw.js').then(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise(resolve => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      });
    }).catch(e => console.warn('sw', e));
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  // при запуске с интернетом заранее скачиваем модуль распознавания, чтобы на объекте работало без сети
  const want = usePaddle() ? 'paddle' : 'tesseract';
  const ready = want === 'paddle' ? localStorage.getItem(PADDLE_READY) === '1' : localStorage.getItem('ocrReady') === 'tesseract';
  if (!ready && navigator.onLine && location.protocol !== 'file:') {
    setTimeout(() => (want === 'paddle' ? getPaddle() : getOcr()).then(() => { if (curView === 'file') renderFile(); })
      .catch(e => { console.warn(e); if (want === 'paddle') paddleFailed = true; }), 3000);
  }
}
/* ---------------- пароль на вход ----------------
   Пароль задаётся в файле Password.txt (рядом с папкой app, на сайт НЕ выкладывается).
   Скрипт публикации deploy_pages.ps1 считает из него PBKDF2-SHA256 (200 000 итераций)
   и пишет в app/pass.js только соль и хеш → window.APP_PASS. Проверка — в браузере.
   Это защита от случайного доступа: сайт статический и код открыт, данные на телефоне не шифруются. */
const PASS = window.APP_PASS || null;
const hexBytes = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
const bytesHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function passOk(p) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(p), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexBytes(PASS.salt), iterations: PASS.iter }, key, 256);
  return bytesHex(bits) === PASS.hash;
}
let started = false;
function renderLockCells() {
  const inp = $('lockPwd'), box = $('lockCells');
  const len = inp.value.length, count = Math.max(8, Math.min(12, len));
  if (box.children.length !== count) {
    box.innerHTML = Array.from({ length: count }, () => '<span class="lock-cell"><span></span></span>').join('');
  }
  box.style.setProperty('--cell-count', String(count));
  const active = Math.min(inp.selectionStart == null ? len : inp.selectionStart, count - 1);
  const focused = document.activeElement === inp && !inp.readOnly;
  Array.from(box.children).forEach((cell, i) => {
    const filled = i < len;
    cell.classList.toggle('filled', filled);
    cell.classList.toggle('active', focused && i === active);
    cell.style.setProperty('--cell-index', String(i));
    cell.firstElementChild.textContent = filled ? '•' : '';
  });
}
function setLockState(state) {
  $('lockForm').dataset.state = state;
  $('lockPwd').setAttribute('aria-invalid', state === 'error' ? 'true' : 'false');
  renderLockCells();
}
function lockReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
async function lockPause(ms) { if (ms > 0) await new Promise(resolve => setTimeout(resolve, ms)); }
async function unlock() {
  try { await loadProject(); }
  catch (e) {
    document.body.classList.remove('lock-leaving');
    $('lockTitle').textContent = 'Не удалось открыть базу';
    $('lockMsg').textContent = e.message + '. Проверьте хранилище и перезагрузите страницу.';
    $('lockBtn').disabled = true;
    return;
  }
  document.body.classList.add('unlocked');
  try { sessionStorage.setItem('unlocked', PASS.hash); } catch (e) { }
  if (!started) { started = true; init(); }
}
function startLock() {
  const inp = $('lockPwd'), msg = $('lockMsg'), btn = $('lockBtn'), form = $('lockForm');
  const label = $('lockBtnLabel');
  form.onsubmit = e => e.preventDefault();
  setLockState('idle');
  if (!PASS) {
    msg.textContent = 'Не загружен файл пароля. Откройте приложение с интернетом.';
    msg.className = 'bad'; btn.disabled = true; return;
  }
  try { if (sessionStorage.getItem('unlocked') === PASS.hash) return unlock(); } catch (e) { }
  if (!(window.crypto && crypto.subtle)) {
    msg.textContent = 'Для входа откройте приложение по защищённому адресу https://…';
    msg.className = 'bad'; btn.disabled = true; return;
  }
  let fails = 0, busy = false, retryAt = 0;
  const focusInput = () => { if (!document.body.classList.contains('unlocked')) inp.focus({ preventScroll: true }); };
  const updateInput = () => {
    if (!busy && Date.now() >= retryAt && form.dataset.state === 'error') {
      setLockState('idle'); msg.textContent = ''; msg.className = '';
    }
    renderLockCells();
  };
  ['input', 'change'].forEach(name => inp.addEventListener(name, updateInput));
  ['focus', 'blur', 'keyup', 'click', 'select', 'animationstart'].forEach(name => inp.addEventListener(name, renderLockCells));
  form.onsubmit = async e => {
    e.preventDefault();
    if (busy || Date.now() < retryAt) return;
    const p = inp.value.trim();
    if (!p) { msg.textContent = 'Введите пароль для входа.'; msg.className = ''; focusInput(); return; }
    busy = true; btn.disabled = true; inp.readOnly = true;
    setLockState('checking');
    label.textContent = 'Проверяем пароль'; msg.className = ''; msg.textContent = 'Проверка доступа…';
    const begin = Date.now();
    const ok = await passOk(p).catch(() => false);
    await lockPause(lockReducedMotion() ? 0 : Math.max(0, 420 - (Date.now() - begin)));
    if (ok) {
      inp.value = '';
      setLockState('success');
      $('lockTitle').textContent = 'Доступ разрешён';
      $('lockSubtitle').textContent = 'Открываем ваши объекты и записи';
      label.textContent = 'Всё готово'; msg.textContent = 'Пароль подтверждён';
      await lockPause(lockReducedMotion() ? 0 : 520);
      document.body.classList.add('lock-leaving');
      await lockPause(lockReducedMotion() ? 0 : 180);
      unlock(); return;
    }
    fails++;
    busy = false; inp.value = ''; inp.readOnly = false;
    retryAt = Date.now() + Math.min(fails, 10) * 1000;
    setLockState('error'); msg.className = 'bad';
    const countdown = () => {
      const left = Math.max(0, retryAt - Date.now());
      if (left) {
        const sec = Math.ceil(left / 1000);
        label.textContent = `Повторить через ${sec} с`;
        msg.textContent = 'Неверный пароль. Попробуйте ещё раз.';
        setTimeout(countdown, Math.min(left, 1000));
      } else {
        btn.disabled = false; label.textContent = 'Войти в приложение'; focusInput();
      }
    };
    countdown();
  };
  // На телефоне клавиатура откроется по касанию, не закрывая стартовый экран.
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) setTimeout(focusInput, 100);
}
window.addEventListener('DOMContentLoaded', startLock);
