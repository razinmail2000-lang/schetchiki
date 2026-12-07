/* PP-OCRv6 Small by PaddlePaddle (Apache-2.0), on ONNX Runtime Web. */
(function () {
  'use strict';
  const DIR = 'lib/paddle/';
  const REC_HEIGHT = 48;
  const DET_THRESHOLD = 0.2, BOX_THRESHOLD = 0.45, UNCLIP_RATIO = 1.4;
  let model, loading;

  async function fetchAsset(url, progress, label) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(label + ': HTTP ' + response.status);
    const size = Number(response.headers.get('content-length'));
    if (!response.body || !size || !progress) return response.arrayBuffer();
    const reader = response.body.getReader(), chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      progress(label, Math.min(1, received / size));
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes.buffer;
  }

  function load(base, progress) {
    if (model) return Promise.resolve(model);
    if (!loading) loading = (async () => {
      const ort = window.ort;
      ort.env.wasm.wasmPaths = base + 'lib/ort/';
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      const files = name => base + DIR + name;
      const keysResponse = await fetch(files('ppocrv6_small_keys.json'));
      if (!keysResponse.ok) throw new Error('Словарь PaddleOCR: HTTP ' + keysResponse.status);
      const keys = await keysResponse.json();
      const det = await ort.InferenceSession.create(
        await fetchAsset(files('ppocrv6_small_det.onnx'), progress, 'поиск строк'), options);
      try {
        const rec = await ort.InferenceSession.create(
          await fetchAsset(files('ppocrv6_small_rec.onnx'), progress, 'распознавание'), options);
        model = { det, rec, keys };
        return model;
      } catch (error) {
        await det.release();
        throw error;
      }
    })().finally(() => { loading = null; });
    return loading;
  }

  function canvasOf(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }

  async function infer(session, data, height, width) {
    const tensor = new ort.Tensor('float32', data, [1, 3, height, width]);
    return (await session.run({ [session.inputNames[0]]: tensor }))[session.outputNames[0]];
  }

  async function recognizeLine(src, box) {
    const vertical = box.height > box.width * 1.5;
    const width = vertical ? box.height : box.width;
    const height = vertical ? box.width : box.height;
    const contentWidth = Math.max(8, Math.min(1280, Math.ceil(REC_HEIGHT * width / height)));
    const paddedWidth = Math.max(320, contentWidth);
    const ctx = canvasOf(contentWidth, REC_HEIGHT);
    // Orient the text rectangle, then resize it. The unused columns in the tensor stay at zero.
    ctx.translate(contentWidth / 2, REC_HEIGHT / 2);
    ctx.scale(contentWidth / width, REC_HEIGHT / height);
    ctx.rotate(-box.angle - (vertical ? Math.PI / 2 : 0));
    ctx.drawImage(src, -box.x, -box.y);
    const pixels = ctx.getImageData(0, 0, contentWidth, REC_HEIGHT).data;
    const plane = paddedWidth * REC_HEIGHT, input = new Float32Array(3 * plane);
    for (let y = 0, p = 0; y < REC_HEIGHT; y++) {
      for (let x = 0, i = y * paddedWidth; x < contentWidth; x++, i++, p += 4) {
        // Use gray for any area of the rotated crop that extends beyond the source.
        if (!pixels[p + 3]) continue;
        input[i] = pixels[p + 2] / 127.5 - 1;
        input[plane + i] = pixels[p + 1] / 127.5 - 1;
        input[2 * plane + i] = pixels[p] / 127.5 - 1;
      }
    }
    const output = await infer(model.rec, input, REC_HEIGHT, paddedWidth);
    const [, steps, classes] = output.dims;
    const probabilities = output.data, keys = model.keys;
    if (classes !== keys.length) throw new Error('Словарь PP-OCRv6 Small не совпадает с моделью');
    let text = '', last = 0, sum = 0, count = 0;
    for (let step = 0; step < steps; step++) {
      const offset = step * classes;
      let best = 0, score = probabilities[offset];
      for (let i = 1; i < classes; i++) {
        const value = probabilities[offset + i];
        if (value > score) { best = i; score = value; }
      }
      if (best && best !== last) { text += keys[best]; sum += score; count++; }
      last = best;
    }
    return { text, score: count ? sum / count : 0 };
  }

  function convexHull(points) {
    points.sort((a, b) => a.x - b.x || a.y - b.y);
    const half = ordered => {
      const hull = [];
      for (const point of ordered) {
        while (hull.length >= 2) {
          const a = hull[hull.length - 2], b = hull[hull.length - 1];
          if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
          hull.pop();
        }
        hull.push(point);
      }
      hull.pop();
      return hull;
    };
    const lower = half(points);
    return lower.concat(half(points.reverse()));
  }

  function textBox(points, scaleX, scaleY) {
    const hull = convexHull(points);
    let box, smallest = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      // Keep local x directed from left to right, as the recognizer expects.
      const angle = Math.atan((b.y - a.y) / (b.x - a.x));
      const cos = Math.cos(angle), sin = Math.sin(angle);
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const p of hull) {
        const x = p.x * cos + p.y * sin, y = p.y * cos - p.x * sin;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      const w = right - left, h = bottom - top, area = w * h;
      if (area >= smallest) continue;
      smallest = area;
      if (Math.min(w, h) < 3) { box = null; continue; }
      const expansion = area * UNCLIP_RATIO / (w + h);
      const x = (left + right) / 2, y = (top + bottom) / 2;
      // Use the narrow rotation, leaving actual vertical text for recognizeLine.
      const steep = Math.abs(angle) > Math.PI / 4;
      const direction = steep ? angle - Math.sign(angle) * Math.PI / 2 : angle;
      box = {
        x: (x * cos - y * sin) * scaleX,
        y: (x * sin + y * cos) * scaleY,
        width: ((steep ? h : w) + expansion) * Math.hypot(scaleX * Math.cos(direction), scaleY * Math.sin(direction)),
        height: ((steep ? w : h) + expansion) * Math.hypot(scaleX * Math.sin(direction), scaleY * Math.cos(direction)),
        angle: Math.atan2(scaleY * Math.sin(direction), scaleX * Math.cos(direction)),
      };
    }
    return box;
  }

  function collectBoxes(prob, width, height, scaleX, scaleY) {
    const seen = new Uint8Array(prob.length), stack = [];
    const rowLeft = new Int32Array(height), rowRight = new Int32Array(height);
    const enqueue = index => {
      if (index >= 0 && index < prob.length && !seen[index] && prob[index] > DET_THRESHOLD) {
        seen[index] = 1;
        stack.push(index);
      }
    };
    const boxes = [];
    for (let start = 0; start < prob.length; start++) {
      if (seen[start] || prob[start] <= DET_THRESHOLD) continue;
      enqueue(start);
      let size = 0, sum = 0, top = height, bottom = 0;
      while (stack.length) {
        const index = stack.pop(), x = index % width, y = Math.floor(index / width);
        size++; sum += prob[index];
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        rowLeft[y] = rowRight[y] ? Math.min(rowLeft[y], x) : x;
        rowRight[y] = Math.max(rowRight[y], x + 1);
        for (const offset of [-width, 0, width]) {
          if (offset) enqueue(index + offset);
          if (x > 0) enqueue(index + offset - 1);
          if (x + 1 < width) enqueue(index + offset + 1);
        }
      }
      const points = [];
      for (let y = top; y <= bottom; y++) {
        if (rowRight[y]) {
          points.push({ x: rowLeft[y], y });
          if (rowRight[y] > rowLeft[y] + 1) points.push({ x: rowRight[y] - 1, y });
          rowRight[y] = 0;
        }
      }
      if (size < 8 || sum / size < BOX_THRESHOLD) continue;
      const box = textBox(points, scaleX, scaleY);
      if (box) boxes.push(box);
    }
    return boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  async function detect(src, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(src.width, src.height));
    const width = Math.max(32, Math.round(src.width * scale / 32) * 32);
    const height = Math.max(32, Math.round(src.height * scale / 32) * 32);
    const ctx = canvasOf(width, height), plane = width * height;
    ctx.drawImage(src, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const input = new Float32Array(3 * plane);
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      input[i] = (pixels[p + 2] / 255 - 0.485) / 0.229;
      input[plane + i] = (pixels[p + 1] / 255 - 0.456) / 0.224;
      input[2 * plane + i] = (pixels[p] / 255 - 0.406) / 0.225;
    }
    const output = await infer(model.det, input, height, width);
    const [, , mapHeight, mapWidth] = output.dims;
    return collectBoxes(output.data, mapWidth, mapHeight, src.width / mapWidth, src.height / mapHeight);
  }

  async function read(src, { maxSide = 960, maxLines = 30 } = {}) {
    if (!model) throw new Error('Модели PP-OCRv6 Small ещё не загружены');
    const lines = [];
    const boxes = await detect(src, maxSide);
    for (const box of boxes.slice(0, maxLines)) {
      const result = await recognizeLine(src, box);
      if (result.text) lines.push(result);
    }
    if (!lines.length) {
      const result = await recognizeLine(src, {
        x: src.width / 2, y: src.height / 2, width: src.width, height: src.height, angle: 0,
      });
      if (result.text) lines.push(result);
    }
    return { text: lines.map(line => line.text).join('\n'), lines };
  }

  window.PaddleOCR = { load, read };
})();
