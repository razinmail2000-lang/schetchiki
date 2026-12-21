function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function rotCanvas(src, deg) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}
function bentQR(ctx){
 const {locations,matrix,extract,decode}=ctx
 for(let loc of locations||[]){
 let n=loc.dimension;if(n<21||n>65)continue
 const orig=extract(matrix,loc),grid=orig.matrix,coords=[]
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)coords.push(orig.mappingFunction(x+.5,y+.5))
 function sample(x,y){let p=orig.mappingFunction(x,y);return matrix.get(Math.floor(p.x),Math.floor(p.y))}
 const dx=[],dy=[]
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 let sx=[],sy=[]
 for(let i=-4;i<=4;i++){
 let a=0,b=0
 for(let j of [-.26,0,.26]){
 a+=sample(x+i/9-.115,y+.5+j)!=sample(x+i/9+.115,y+.5+j)
 b+=sample(x+.5+j,y+i/9-.115)!=sample(x+.5+j,y+i/9+.115)
 }
 sx.push(a);sy.push(b)
 }
 dx.push(sx);dy.push(sy)
 }
 for(let radius of [3,2,4,5]){
 function field(src){
 let result=[];
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 let i=y*n+x,expected=(x&&y?(result[i-1]+result[i-n])/2:x?result[i-1]:y?result[i-n]:0),a=0,b=0
 for(let yy=Math.max(0,y-radius);yy<=Math.min(n-1,y+radius);yy++)for(let xx=Math.max(0,x-radius);xx<=Math.min(n-1,x+radius);xx++){
 let s=src[yy*n+xx]
 for(let j=0;j<9;j++){a+=s[j]*Math.cos((j-4)*Math.PI*2/9);b+=s[j]*Math.sin((j-4)*Math.PI*2/9)}
 }
 let v=Math.atan2(b,a)/(Math.PI*2)
 result.push(v+Math.round(expected-v))
 }
 return result
 }
 let ax=field(dx),ay=field(dy)
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){let i=y*n+x;grid.set(x,y,sample(x+.5+ax[i],y+.5+ay[i]))}
 let hit=decode(grid);if(hit)return hit.text
 }
 }
 return null
}

const $=id=>document.getElementById(id);
async function resource(name){
 const r=await fetch('./'+name)
 if(!r.ok)throw Error('Не удалось загрузить '+name)
 return new Uint8Array(await r.arrayBuffer())
}
async function install(){
 const state=$('offline')
 if(!navigator.serviceWorker){state.textContent='Работа без интернета недоступна в этом браузере.';return}
 try{
 const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'})
 const check=async()=>{
  if(!reg.active)return
  const channel=new MessageChannel()
  channel.port1.onmessage=e=>{if(e.data==='ready'){state.textContent='✓ Готово к работе без интернета';state.style.color='#087667'}channel.port1.close()}
  reg.active.postMessage('check',[channel.port2])
 }
 const sw=reg.installing||reg.waiting||reg.active
 sw?.addEventListener('statechange',()=>{if(sw.state==='activated')check();if(sw.state==='redundant'&&!reg.active)state.textContent='Для офлайн-режима откройте приложение ещё раз с интернетом.'})
 if(reg.active)check()
 }catch{state.textContent='Для работы нужен интернет. Офлайн-кэш недоступен.'}
}
install()

let barcode,ocrLoading;
async function getBarcode(){
 if(barcode)return barcode;
 const api=window.BarcodeDetectionAPI;
 api.prepareZXingModule({overrides:{wasmBinary:await resource('qr.wasm')}});
 return barcode=new api.BarcodeDetector({formats:['qr_code']})
}
function getOcr(){
 if(!ocrLoading)ocrLoading=(async()=>{const [rus,eng,core,worker]=await Promise.all(['rus.traineddata.gz','eng.traineddata.gz','core.js','ocr-worker.js'].map(resource));return Tesseract.createWorker([{code:'rus',data:rus},{code:'eng',data:eng}],1,{
 workerPath:URL.createObjectURL(new Blob([core,'\n',worker],{type:'text/javascript'})),corePath:'offline.js',workerBlobURL:false,cacheMethod:'none',errorHandler:e=>console.error(e)
 })})().catch(e=>{ocrLoading=null;throw e});
 return ocrLoading
}
function crop(src,x=0,y=0,w=src.width,h=src.height,k=1){
 const c=document.createElement('canvas'); c.width=Math.round(w*k);c.height=Math.round(h*k);
 const g=c.getContext('2d',{willReadFrequently:true});g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.drawImage(src,x,y,w,h,0,0,c.width,c.height);return c
}
async function load(file){
 const bmp=await createImageBitmap(file);
 const c=crop(bmp,0,0,bmp.width,bmp.height,Math.min(1,3700/Math.max(bmp.width,bmp.height)));bmp.close();return c
}
async function basicQR(c){
 const det=await getBarcode()
 for(const a of [crop(c,0,0,c.width,c.height,Math.min(1,1500/c.width)),crop(c,c.width*.55,0,c.width*.45,c.height*.52)]){
 for(const item of await det.detect(a)){
 try{const j=JSON.parse(item.rawValue);if(typeof j.УПД==='string' && typeof j.Дата==='string')return {num:j.УПД,date:j.Дата,only:item.boundingBox.width/a.width>.23 && a.width>c.width*.5}}catch{}
 }}
 return null
}
async function recognize(c,mode=6,whitelist='',report=null){
 const w=await getOcr();await w.setParameters({tessedit_pageseg_mode:String(mode),user_defined_dpi:'300',tessedit_char_whitelist:whitelist});
 let out=(await w.recognize(c)).data;if(report)report.conf=out.confidence;return out.text.trim()
}


function sheet(c){
 const W=1800,k=c.width/W,sm=crop(c,0,0,c.width,c.height,1/k),H=sm.height,rgba=sm.getContext('2d').getImageData(0,0,W,H).data;
 const dark=new Uint8Array(W*H);
 for(let i=0;i<dark.length;i++)dark[i]=rgba[4*i+1]<159?1:0;
 const ink=(x,y)=>dark[Math.round(y)*W+Math.round(x)]||0;
 function lines(x0,x1,y0,y1,vertical=false,slope=0,spread=.105,t=.59){
   const out=[],mid=(x0+x1)/2,step=Math.max(1,Math.floor((x1-x0)/110)),n=Math.ceil((x1-x0)/step);
   for(let y=Math.ceil(y0);y<y1;y++){
    let best=0,m=0;
    for(let a=slope-spread;a<slope+spread;a+=1.3/(x1-x0)){
     let cnt=0;
     for(let x=x0;x<x1;x+=step){
       const b=Math.round(y+a*(x-mid)),i=vertical?Math.round(x)*W+b:b*W+Math.round(x);
       const dx=vertical?4:4*W;if(dark[i]&&(vertical?(!dark[i-dx]&&!dark[i+dx]):(!dark[i-dx]||!dark[i+dx])))cnt++;
     }
     if(cnt>best){best=cnt;m=a}
    }
    if(best/n>=t)out.push({y,m,score:best/n,at(x){return this.y+this.m*(x-mid)}})
   }
   const result=[];
   for(let p of out.sort((a,b)=>b.score-a.score))if(!result.some(o=>Math.abs(p.y-o.y)<6))result.push(p);
   return result.sort((a,b)=>a.y-b.y)
 }


 function locate(continuation=false){
   let h=lines(410,670,8,H-6,false,0,.135,.64),right=lines(1000,1230,8,H-6,false,0,.135,.63)
   for(let fallback of continuation?[true,false]:[false,true])for(let i=fallback?0:1;i<h.length-1;i++){
    let b=h[i],gap=fallback?16:b.y-h[i-1].y
    if(fallback && (h[i+1].y-b.y<19||h[i+1].y-b.y>123))continue
    if(gap<8||gap>36||!fallback&&Math.abs(b.m-h[i-1].m)>.05)continue;
    let r=right.filter((l,j)=> (fallback||j&&Math.abs(l.y-right[j-1].y-gap)<6)&&Math.abs(l.y-b.at(1115))<39).sort((a,d)=>Math.abs(a.y-b.at(1115))-Math.abs(d.y-b.at(1115)))[0]
    if(!r)continue
    let m=(r.y-b.y)/575, start=x=>b.y+(x-540)*m
    let cols=[]
    for(let x=0;x<W;x+=150){
     const y=start(x+75)
     let xx=fallback?lines(y+1,y+Math.min(72,h.at(-1).y-b.y-1),x,x+150,true,-m,.34,.68):lines(y-Math.max(54,Math.min(83,gap*3.6)),y+Math.min(14,gap*.76),x,x+150,true,-m,.34,.66)
     cols.push(...xx.map(l=>({x:l.at(start(l.y)),m:l.m,s:l.score})))
    }
    cols=cols.filter(v=>v.x>0&&v.x<W).sort((a,b)=>a.x-b.x).filter((v,j,arr)=>!j||v.x-arr[j-1].x>8)
    if(cols.length<12||cols.length>27||cols[0].x>430||cols.at(-1).x<1330)continue;
    let name=cols.slice(0,6).map((l,j)=>[j,cols[j+1].x-l.x]).sort((a,b)=>b[1]-a[1])[0][0]
    if(name>3||cols.length-name<12)continue
    let rows=[],prev=b,first=cols[name].x,last=cols[name+11].x;
    for(let end of h.slice(i+1)){
     const diff=end.y-prev.y;
     if(diff<10)continue
     if(diff>H*.46)break;
     let hits=0
     for(let v of cols.slice(name,name+12)){
      let yes=0;
      for(let j=0;j<12;j++){
       const dy=prev.y-b.y+(j+.5)*diff/12,x=v.x+dy*v.m,y=start(x)+dy;
       for(let d=-4;d<=4;d++)if(ink(x+d,y)){yes++;break}
      }
      if(yes>6)hits++
     }
     if(hits<8)break
     rows.push([prev.y,end.y]);prev=end
    }
    if(!rows.length)continue;
    if(fallback&&rows.length>1&&rows[0][1]-rows[0][0]<24&&rows[1][1]-rows[1][0]>32) {
     let col=cols[name+4],end=cols[name+5],y=start(col.x)+3,count=0
     for(let q=col.x+5;q<end.x-5;q++)if(ink(q,y+4))count++;
     if(count<=6)rows.shift()
    }
    return {cols,rows,base:b.y,gap,top:h.filter(l=>l.y<b.y-50).at(-1)?.y,name,m,start}
   }
   return null
 }
 return {W,H,k,lines,locate,ink}
}
function patch(c,t,f,row,i){
 const l=f.cols[i],r=f.cols[i+1],k=t.k,mid=(l.x+r.x)/2,w=r.x-l.x
 const y1=f.start(mid)+row[0]-f.base,y2=y1+row[1]-row[0]
 const bounds=t.lines(mid-64,mid+64,y1-17,y2+17,false,f.m,.08,.56)
 function closest(y){return bounds.filter(l=>Math.abs(l.y-y)<14).sort((a,b)=>Math.abs(a.y-y)-Math.abs(b.y-y))[0]||{y,m:f.m}}
 let top=closest(y1),bot=closest(y2)
 if(bot.y-top.y<7)bot={y:top.y+y2-y1,m:top.m}
 const left=l.x+(row[0]-f.base)*l.m,right=r.x+(row[0]-f.base)*r.m
 const a=document.createElement('canvas'),s=3.6
 a.width=Math.max(15,Math.round((right-left-3)*s))+22;a.height=Math.max(18,Math.round((bot.y-top.y-3)*s))+22
 const g=a.getContext('2d',{willReadFrequently:true});g.fillStyle='white';g.fillRect(0,0,a.width,a.height)
 g.save();g.beginPath();g.rect(11,11,a.width-22,a.height-22);g.clip()
 const m=(l.m+r.m)/2
 g.translate(11,11);g.scale(s,s);g.transform(1,-top.m,-m,1,0,0);g.translate(-left-1.6,-top.y-1.4-top.m*(left-mid));g.scale(1/k,1/k);g.drawImage(c,0,0);g.restore()
 return a
}



function clean(a,h=a.height,left=0){
 const d=crop(a,left,0,a.width-left,Math.min(h,a.height)),g=d.getContext('2d',{willReadFrequently:true}),img=g.getImageData(0,0,d.width,d.height),p=img.data,w=d.width
 for(let i=0;i<p.length;i+=4){let v=Math.min(255,Math.max(0,(p[i+1]-86)*2.25));p[i]=p[i+1]=p[i+2]=v}
 g.putImageData(img,0,0);return d
}
function cell(c,t,f,row,i){
 let a=patch(c,t,f,row,i)
 if(i==f.name)return clean(a)
 let u=clean(a,13+f.gap*3.1,14)
 let d=document.createElement('canvas');d.width=u.width+24;d.height=u.height+20;let g=d.getContext('2d');g.fillStyle='white';g.fillRect(0,0,d.width,d.height);g.drawImage(u,12,6);return d
}
function header(c,t,f){
 let width=f.cols.at(-1).x-f.cols[0].x,x0=f.cols[0].x+width*.24
 let lines=t.lines(x0+45,x0+245,Math.max(5,f.top-17*f.gap),f.top+8,false,f.m,.10,.65)
 let b=lines.filter(l=>l.y<f.top-6).reduceRight((a,l)=>{if(!a.length||a[0].y-l.y>f.gap*.55)a.unshift(l);return a},[]).slice(-12)
 const piece=(i,w=300,shift=0)=>{
 let l=b.at(i),x=x0+shift,step=f.gap*.97
 if(!l)return null
 let a=document.createElement('canvas');a.width=w*3.6+28;a.height=step*3.6+20
 let g=a.getContext('2d');g.fillStyle='white';g.fillRect(0,0,a.width,a.height)
 g.beginPath();g.rect(14,10,a.width-28,a.height-20);g.clip()
 for(let j=0;j<w;j+=3){
 let u=x+j,y=l.at(u),best=0
 for(let z=0;z<=9;z++){
 let delta=(z%2?-1:1)*Math.ceil(z/2),n=0
 for(let q=-14;q<=14;q++)n+=t.ink(u+q,y+delta+l.m*q)
 if(n>=20){best=delta;break}
 }
 g.drawImage(c,u*t.k,(y+best-step+1)*t.k,3*t.k,(step-2.2)*t.k,14+j*3.6,10,11,step*3.6)
 }
 return clean(a)
 }
 return {b,piece,x0}
}



async function qr(c){
 const fast=await basicQR(c).catch(()=>null);if(fast)return fast
 for(let r of [.8,1]){
 let a=crop(c,c.width*.68,0,c.width*.32,c.height*.40,r)
 let data=a.getContext('2d').getImageData(0,0,a.width,a.height)
 let raw=jsQR(data.data,a.width,a.height,{inversionAttempts:'dontInvert'})?.data||bentQR(window.inspectQR)
 window.inspectQR=null
 if(raw)try{let j=JSON.parse(raw);if(typeof j.УПД=='string'&&typeof j.Дата=='string')return {num:j.УПД,date:j.Дата,only:false}}catch{}
 }
 return null
}
const digits='0123456789,.',dec=v=>Number(String(v??'').trim().replace(/\s/g,'').replace(',','.')),money=x=>Math.round(x*100+1e-7)/100
function numberVal(v){return v&&isFinite(dec(v))?String(dec(v)).replace('.',','):''}
function party(s){return s.replace(/^[^\p{L}]+/u,'').replace(/^.*?ограниченной ответственностью\s*/i,'ООО ').replace(/^(WI|ИП|ИИ|Wl|ИМ|WИ|ИГ|И[ТП])\s+/,'ИП ').replace(/[“"«]([^“”"»]+)[”"»]/,'«$1»').trim()}
async function requisites(c,t,f){
 if(!f.top||f.top<150)return {}
 let {b,piece,x0}=header(c,t,f);if(b.length<10)return {}
 let d={}
 const read=async(i,w,s,chars='')=>{let a=piece(i,w,s);return a?recognize(a,7,chars):''}
 function parse(v){let raw=v.replace(/[^0-9]/g,'');return raw.length==19||raw.length==20?[raw.slice(0,10),raw.slice(-9)]:[raw.length==12||raw.length==10?raw:'','']}
 let reads=[]
 for(const [width,scale] of [[151,1],[135,.85],[135,1.3]]){
  const a=piece(-10,width,15)
  if(!a)continue
  const pair=parse(await recognize(scale===1?a:crop(a,0,0,a.width,a.height,scale),7,'0123456789/'))
  if(validInn(pair[0]))reads.push(pair.join('/'))
 }
 const best=reads.find(s=>reads.filter(r=>r===s).length>=2)||reads[0]||'/'
 ;[d.inn,d.kpp]=best.split('/')
 ;[d.binn,d.bkpp]=parse(await read(-2,158,-1,'0123456789/'))
 if(d.binn)d.buyer=party(await read(-4,245,-1))
 if(d.inn){
 let src=b.at(-10),prior=t.lines(x0+45,x0+245,src.y-f.gap*2.35,src.y-f.gap*1.6,false,f.m,.10,.55)
 let a=prior.sort((u,v)=>Math.abs(u.y-src.y+f.gap*1.9)-Math.abs(v.y-src.y+f.gap*1.9))[0]
 if(a){b.push(a);d.seller=party(await read(-1,300,15));b.pop()}
 if(!d.seller||d.seller.length<5){let sub=await read(-9,315,15);d.seller=party(sub.match(/(?:ООО|АО|ОАО|ПАО)\s*["«“][^"»”]+["»”]/)?.[0]||'')}
 }
 return d
}
function itemName(ru,en,alt){
 let v=ru.replace(/\s+/g,' ').replace(/[_|]+/g,'').trim()
 const e=en.replace(/\s+/g,' ')
  const grade=alt.match(/\/[S$5](\d+)[,.](\d+)\s+с/i)
 if(grade)v=v.replace(/\/S(\d+)[¢]?\s*[cс]\s+/i,(s,num)=>num==grade[1]+grade[2]?'/S'+grade[1]+','+grade[2]+' с ':s)
 const marker=e.match(/\b[A-Z]{2,6}-[a-z]\b/)
 if(marker)v=v.replace(/[А-ЯA-Z]{2,6}-[а-яa-z]/u,marker[0])
 if(/\bEVOH\b/.test(e))v=v.replace(/[ЕE][МВV][ОO][НH]/g,'EVOH')
 if(/Pro Aqua/i.test(e))v=v.replace(/[РP][гr][оo]\s+[АA][дq][иu][аa]/gi,'Pro Aqua')
 const article=e.match(/[A-Z]{2,6}(?:\.\d+){2,}\.[A-Z0-9]+$/)
 if(article)v=v.replace(/[А-ЯA-Z]{2,6}(?:\.\d+){2,}\.[А-ЯA-Z0-9$]+$/u,article[0])
 return v.replace(/([0-9])m\)/g,'$1м)').replace(/([А-Яа-я])\s+РЕХ-([аa])/g,'$1 PEX-a')
}
async function scanPage(c,progress,first,words=[],continued=!first){
 let t=sheet(c),f=t.locate(continued),items=[],info={},total=''
 if(!f)return {items,info,total,issue:'Не нашёл сетку УПД. Проверьте ориентацию или добавьте позиции вручную.'}
 if(first){progress('Читаю реквизиты');info=await requisites(c,t,f)}
 let j=f.name
 for(let row of f.rows){
  progress('Читаю строку '+(items.length+1)+' из '+f.rows.length)
  const direct=pdfRow(words,f,row)
  if(direct?.item){items.push(direct.item);continue}
  if(direct?.total){total=direct.total;break}
  const get=(i,chars='',mode=7)=>recognize(cell(c,t,f,row,i+j),mode,chars)
  const val=async i=>numberVal(await get(i,digits))
  let qty=await val(4),price=await val(5),net=await val(6),tax=await val(9),sum=await val(10)
  let ru=await recognize(patch(c,t,f,row,j),6)
  if(/всего\s*(к оплате|по)|итого/i.test(ru)){total=sum;break}
  if(!qty&&!price&&!net&&!sum&&!ru)continue
  if(!qty&&!price&&sum&&(!ru||/оплате|всего/i.test(ru))){total=sum;break}
  let en=await get(0,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,.()/0123456789 -',6)
  let rate=(await get(8,'0123456789%')).replace(/\D/g,'')
  if(!rate&&dec(net)>0&&tax)rate=String(Math.round(100*dec(tax)/dec(net)))
  let unit=(await get(3)).replace(/[|.]/g,'').trim(),okei=(await get(2,'0123456789')).trim()
  const unitByCode={'006':'м','055':'м²','113':'м³','112':'л','166':'кг','796':'шт','168':'т','778':'упак'}
  if(okei in unitByCode&&!/^[а-яё²³.]+$/i.test(unit))unit=unitByCode[okei]
  let rating={};let code=j>=2?(await recognize(cell(c,t,f,row,0),7,'',rating)).replace(/[^\p{L}\d]+$/gu,''):''
  let pos=j?(await get(-1,'0123456789')):''
  if(!price&&qty&&net&&dec(qty)>0)price=numberVal(money(dec(net)/dec(qty)))
  let orig=patch(c,t,f,row,j);let alt=await recognize(crop(orig,0,0,orig.width,orig.height,.72),6);items.push({uncertain:j>=2&&(!code||rating.conf<83),name:itemName(ru,en,alt),pos,code,unit,okei,qty,price,rate,net,tax,sum})
 }
 if(!total&&f.rows.length){
  let y=f.rows.at(-1)[1],row=[y,y+f.gap]
  let text=await recognize(cell(c,t,f,row,j+10),7,digits)
  if(/^\d+[.,]\d\d$/.test(text))total=numberVal(text)
  const minimum=money(items.reduce((s,v)=>s+dec(v.sum),0))
  if(!total||dec(total)<minimum){
   let a=clean(patch(c,t,f,row,j+10)),readings=[]
   for(let scale of [1.3,1.7,1.5]){
    const raw=await recognize(crop(a,0,0,a.width,a.height,scale),7,digits)
    if(!/^\d+[.,]\d\d$/.test(raw))continue
    let value=numberVal(raw)
    if(readings.includes(value)){total=value;break}
    readings.push(value)
   }
  }
 }
 return {items,info,total,issue:items.length?'':'Проверьте таблицу и добавьте товары вручную.'}
}



let pdfModule
async function openPdf(data){
 if(!pdfModule)pdfModule=import('./pdf.js').then(lib=>{
  lib.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.js',location.href).href
  return lib
 })
 const lib=await pdfModule
 class LocalData{
  async fetch({kind,filename}){
   if(kind==='wasmUrl'&&['openjpeg.wasm','jbig2.wasm','qcms_bg.wasm'].includes(filename))return resource(filename)
   throw Error('Нет встроенного ресурса PDF')
  }
 }
 return lib.getDocument({data:new Uint8Array(data),useWorkerFetch:false,BinaryDataFactory:LocalData,isEvalSupported:false,useSystemFonts:true,enableXfa:false,verbosity:0})
}
async function pdfSheet(doc,n){
 const pg=await doc.getPage(n)
 try{
 const view=pg.getViewport({scale:1}),scale=3600/Math.max(view.width,view.height)
 const viewport=pg.getViewport({scale}),c=document.createElement('canvas')
 c.width=Math.round(viewport.width);c.height=Math.round(viewport.height)
 if(!c.width||!c.height)throw Error('Размер страницы')
 const g=c.getContext('2d',{alpha:false,willReadFrequently:true})
 await pg.render({canvasContext:g,viewport,background:'white'}).promise
 const data=await pg.getTextContent().catch(()=>({items:[]})),k=1800/c.width
 let words=[]
 for(let a of data.items){
  if(!a.str?.trim())continue
  let [x,y]=viewport.convertToViewportPoint(a.transform[4],a.transform[5])
  let h=Math.abs(a.height*scale*k)
  words.push({s:a.str.trim(),x:x*k,w:a.width*scale*k,y:y*k-h*.32,h})
 }
 return {c,words}
 }finally{pg.cleanup()}
}
function pdfDetails(words){
 let lines=[]
 for(let w of [...words].sort((a,b)=>a.y-b.y)){
  let l=lines.at(-1)
  if(!l||Math.abs(l.y-w.y)>Math.max(2,w.h*.45)){l={y:w.y,parts:[]};lines.push(l)}
  l.parts.push(w)
 }
 const txt=lines.map(l=>l.parts.sort((a,b)=>a.x-b.x).map(w=>w.s).join(' ').replace(/\s+/g,' ')).join('\n')
 const info={}
 let m=txt.match(/(?:сч[её]т[-\s]*фактура|УПД|универсальный передаточный документ)\s*№?\s*([^\s№]+)\s+от\s+(\d{1,2})[.\s/-]+([а-яё]+|\d{1,2})[.\s/-]+(\d{4})/i)
 if(m){
 let month=Number(m[3])||1+'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ').indexOf(m[3].toLowerCase())
 let date=[m[2].padStart(2,'0'),String(month).padStart(2,'0'),m[4]].join('.')
 if(validDate(date)){info.date=date;info.num=m[1]}
 }
 for(let [label,who,name,prefix,addr] of [['Продавец','продавца','seller','','addr'],['Покупатель','покупателя','buyer','b','baddr']]){
 let line=txt.match(new RegExp(label+' *: *([^\\n]+)','i'))?.[1]
 if(line)info[name]=party(line.replace(/\s*\(\d+[а-я]?\)\s*$/i,''))
 const id=txt.match(new RegExp('ИНН(?:\\s*\\/\\s*КПП)?\\s+'+who+'\\s*:?\\s*(\\d{10,12})(?:\\s*\\/\\s*(\\d{9}))?','i'))
 if(id&&validInn(id[1])){info[prefix+'inn']=id[1];info[prefix+'kpp']=id[2]||''}
 let address=txt.match(new RegExp(label+' *:[^\\n]*\\n *Адрес *: *([^\\n]+)','i'))?.[1]
 if(address)info[addr]=address.replace(/\s*\(\d+[а-я]?\)\s*$/i,'')
 }
 let sum=txt.split('\n').filter(l=>/всего к оплате/i.test(l)).at(-1)?.match(/\d[\d ]*[.,]\d{2}/g)?.at(-1)
 return {info,total:sum?numberVal(sum):''}
}
function pdfRow(words,f,row){
 let j=f.name
 if(!words.length||f.cols.length<=j+11)return null
 let cells=f.cols.map(()=>[])
 for(let w of words){
  const x=w.x+Math.min(w.w*.5,12),dy=w.y-f.start(x)
  if(dy<row[0]-f.base-.6||dy>=row[1]-f.base-.6)continue
  let col=f.cols.findIndex(v=>v.x+dy*v.m>x)-1
  if(col>=0)cells[col].push(w)
 }
 let get=i=>(cells[j+i]||[]).sort((a,b)=>Math.abs(a.y-b.y)<3?a.x-b.x:a.y-b.y).map(v=>v.s).join(' ').replace(/\s+/g,' ').trim()
 const val=i=>numberVal(get(i).replace(/\s/g,''))
 const name=get(0),sum=val(10)
 if(/всего к оплате|^итого/i.test(name)&&sum)return {total:sum}
 const rate=/без/i.test(get(8))?'без':get(8).replace(/[ %]/g,'')
 let a={name,code:j>=2?get(-j):'',pos:get(-1),unit:get(3),okei:get(2),qty:val(4),price:val(5),net:val(6),rate,tax:rate==='без'?'0':val(9),sum}
 return a.name&&a.qty&&a.price&&a.net&&a.sum&&a.rate&&a.tax?{item:a}:null
}

async function workbook(d,items,form){
 const book=new ExcelJS.Workbook()
 book.creator='Сканер УПД • тест'
 const ws=book.addWorksheet(form?'УПД':'Товары',{pageSetup:{paperSize:8,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0},views:[{showGridLines:false,state:'frozen',ySplit:form?12:1}]})
 const widths=form?[14,6,43,9,7,9,12,13,16,12,9,15,16,7,12,16]:[17,54,10,12,16,19,14,16,19]
 widths.forEach((v,i)=>ws.getColumn(i+1).width=v)
 const style=(c,h=false,align='center',border=true)=>{
 c.font={name:'Arial',size:h?10:11,bold:h,color:{argb:'FF182D40'}}
 c.alignment={horizontal:align,vertical:'middle',wrapText:true}
 if(h)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE4EEF6'}}
 if(border)for(const e of ['top','bottom','left','right'])c.border={...c.border,[e]:{style:'thin',color:{argb:'FFA7B8C6'}}}
 }
 function cell(r,i,v,h=false,align='center',span=1,box=true){
 if(span>1)ws.mergeCells(r,i,r,i+span-1)
 const a=ws.getCell(r,i);a.value=v;style(a,h,align,box);return a
 }
 const rub='#,##0.00'
 const party=(n,k)=>n+(k?'/'+k:'')
 if(form){
 const head=cell(1,1,'Универсальный передаточный документ',true,'left',3)
 head.font={...head.font,size:12};cell(1,4,'Счет-фактура №',true,'left',4);cell(1,8,d.num,false,'left',3);cell(1,11,'от',true);cell(1,12,d.date,false,'left',5);ws.getRow(1).height=29
 cell(2,1,'Статус',false,'left');cell(2,2,'1');cell(2,4,'Исправление №',false,'left',4);cell(2,8,'--',false,'left',3);cell(2,11,'от');cell(2,12,'--',false,'left',5);ws.getRow(2).height=19
 const fields=[['Продавец',d.seller],['Адрес',d.addr],['ИНН/КПП продавца',party(d.inn,d.kpp)],['Покупатель',d.buyer],['Адрес',d.baddr],['ИНН/КПП покупателя',party(d.binn,d.bkpp)],['Валюта: наименование, код','Российский рубль, 643']]
 fields.forEach(([label,val],j)=>{cell(3+j,1,label+':',false,'left',3,false);cell(3+j,4,val||'',false,'left',13,false);ws.getRow(3+j).height=22})
 const names=['Код товара / работ, услуг','№ п/п','Наименование товара (описание выполненных работ, оказанных услуг), имущественного права','Код вида товара','Единица измерения','','Количество (объем)','Цена (тариф) за единицу измерения','Стоимость товаров (работ, услуг), имущественных прав без налога — всего','В том числе сумма акциза','Налоговая ставка','Сумма налога, предъявляемая покупателю','Стоимость товаров (работ, услуг), имущественных прав с налогом — всего','Страна происхождения товара','','Регистрационный номер декларации на товары']
 names.forEach((s,i)=>{if(!s)return;if(i==4||i==13)cell(10,i+1,s,true,'center',2);else {ws.mergeCells(10,i+1,11,i+1);cell(10,i+1,s,true)}})
 for(const [i,s] of [[5,'код'],[6,'условное обозначение'],[14,'цифровой код'],[15,'краткое наименование']])cell(11,i,s,true)
 ;['А','1','1а','1б','2','2а','3','4','5','6','7','8','9','10','10а','11'].forEach((v,i)=>cell(12,i+1,v,true))
 ;[65,85,21].forEach((h,i)=>ws.getRow(10+i).height=h)
 }else{
 ;['Код поставщика','Наименование','Ед. изм.','Количество','Цена без НДС','Сумма без НДС','Ставка НДС','Сумма НДС','Сумма с НДС'].forEach((v,i)=>cell(1,i+1,v,true))
 ws.getRow(1).height=34
 }
 let r=form?13:2
 for(let [i,a] of items.entries()){
 let rate=a.rate==='без'?'без НДС':a.rate+'%'
 let line=form?[a.code,i+1,a.name,'--',a.okei,a.unit,dec(a.qty),dec(a.price),dec(a.net),'без акциза',rate,dec(a.tax),dec(a.sum),'--','--','--']:[a.code,a.name,a.unit,dec(a.qty),dec(a.price),dec(a.net),rate,dec(a.tax),dec(a.sum)]
 line.forEach((v,j)=>{let col=j+1,q=form?7:4,amount=(form?[8,9,12,13]:[5,6,8,9]).includes(col);let c=cell(r,col,v??'',false,col==(form?3:2)?'left':amount||q===col?'right':'center');if(amount)c.numFmt=rub;if(q===col)c.numFmt='0.000'})
 ws.getRow(r++).height=Math.max(36,18*(Math.ceil(a.name.length/(form?32:42))+1))
 }
 if(form){
 cell(r,1,'Всего к оплате',true,'left',8)
 for(let [i,k] of [[9,'net'],[12,'tax'],[13,'sum']])cell(r,i,money(items.reduce((s,v)=>s+dec(v[k]),0)),true,'right').numFmt=rub
 cell(r,10,'X',true,'center',2);ws.getRow(r).height=26
 cell(r+2,1,'Тестовое заполнение по фотографии. Для сверки с оригиналом. Без подписей.',false,'left',16,false);ws.getRow(r+2).height=23
 }
 return new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
}

async function matchedWorkbook(d,items){
 const wb=new ExcelJS.Workbook()
 function addSheet(name,cols,widths){
  const ws=wb.addWorksheet(name,{views:[{state:'frozen',ySplit:1,showGridLines:false}]})
  ws.columns=cols.map((header,i)=>({header,width:widths[i]}))
  ws.getRow(1).height=35
  ws.getRow(1).eachCell(c=>{
   c.font={name:'Arial',bold:true,size:10,color:{argb:'FFFFFFFF'}}
   c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1F537F'}}
   c.alignment={horizontal:'center',vertical:'middle',wrapText:true}
  })
  return ws
 }
 function line(ws,values,long){
  const row=ws.addRow(values)
  row.height=Math.max(32,...long.map(x=>Math.ceil(String(values[x-1]??'').length/36)*18+10))
  row.eachCell((c,i)=>{
   c.font={name:'Arial',size:10};c.alignment={vertical:'middle',wrapText:true}
   if(row.number%2===0)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F5F9'}}
   if(typeof c.value==='string')c.numFmt='@'
  })
  return row
 }
 const goods=addSheet('Товары',['Код','Артикул','Наименование','Ед. изм.','Количество','Цена без НДС','Сумма без НДС','Ставка НДС','Сумма НДС','Сумма с НДС'],[19,24,49,12,16,19,17,13,16,18])
 const audit=addSheet('Сверка',['УПД №','Дата','ИНН продавца','Строка','Код поставщика','Наименование в УПД','Ед. УПД','Кол-во УПД','Цена УПД без НДС','Коэффициент','Код 1С','Номенклатура 1С','Ед. 1С','Кол-во 1С','Цена 1С без НДС','С НДС'],[21,14,18,10,19,52,10,17,17,17,20,48,11,17,19,18])
 const format=(row,nums,amounts)=>{
  for(let col of nums)row.getCell(col).numFmt='0.00######'
  for(let col of amounts)row.getCell(col).numFmt='#,##0.00'
 }
 for(let [i,a] of items.entries()){
  let orig=a.original
  if(!orig||money(a.price*a.qty)!==money(dec(a.net)))throw Error('Проверьте пересчёт количества')
  const r=line(goods,[a.code,a.article,a.name,a.unit,a.qty,a.price,dec(a.net),a.rate==='без'?'без НДС':a.rate+'%',dec(a.tax),dec(a.sum)],[3])
  format(r,[5,6],[7,9,10])
  const s=line(audit,[d.num,d.date,d.inn,i+1,orig.code||'',orig.name,orig.unit,dec(orig.qty),dec(orig.price),a.factor,a.code,a.name,a.unit,a.qty,a.price,dec(a.sum)],[6,12])
  format(s,[8,9,10,14,15],[16])
 }
 return new Blob([await wb.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
}

let pages=[],index=0,busy=false,dirty=false,qrDoc=null,stream=null
const page=()=>pages[index],all=()=>pages.flatMap(p=>p.items)
const fmt=x=>isFinite(x)?x.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
const setMsg=(s,warning=false)=>{$('msg').className=warning?'warning':'';$('msg').textContent=s}
function field(dest,k,title,value='',cb,wide=false,numeric=false){
 let label=document.createElement('label'),input=document.createElement(k==='name'?'textarea':'input')
 if(wide)label.className='wide'
 label.textContent=title;input.value=value;input.dataset.key=k;input.autocomplete='off'
 if(numeric)input.inputMode='decimal'
 input.oninput=()=>{cb(input.value);if(!dest.closest('dialog')){changed();if(['inn','code','name','article','unit','qty','net'].includes(k))catalog.update()}};label.append(input);dest.append(label);return input
}
let inputs={}
for(let [k,s] of Object.entries({num:'Номер УПД',date:'Дата УПД',seller:'Продавец',inn:'ИНН продавца',kpp:'КПП продавца',buyer:'Покупатель',binn:'ИНН покупателя',bkpp:'КПП покупателя'})){
 inputs[k]=field($('details'),k,s,'',()=>{},['seller','buyer'].includes(k),k.includes('inn')||k.includes('kpp'))
}
inputs.date.placeholder='ДД.ММ.ГГГГ'
let extra=document.createElement('details');extra.className='wide';extra.innerHTML='<summary>Адреса сторон</summary>';$('details').append(extra)
for(let [k,s] of [['addr','Адрес продавца'],['baddr','Адрес покупателя']])inputs[k]=field(extra,k,s,'',()=>{},true)
const values=()=>Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,i.value.trim()]))
function fill(d){for(let [k,v] of Object.entries(d))if(v&&inputs[k]&&!inputs[k].value)inputs[k].value=v}
function changed(){dirty=true;$('confirmed').checked=false;check()}
function validInn(v){
 if(!/^(\d{10}|\d{12})$/.test(v)||/^0+$/.test(v))return false
 const test=w=>w.reduce((s,n,i)=>s+n*Number(v[i]),0)%11%10===Number(v[w.length])
 return v.length===10?test([2,4,10,3,5,9,4,6,8]):test([7,2,4,10,3,5,9,4,6,8])&&test([3,7,2,4,10,3,5,9,4,6,8])
}
function validDate(v){
 let a=v.split('.').map(Number),d=new Date(a[2],a[1]-1,a[0])
 return /^\d\d\.\d\d\.\d{4}$/.test(v)&&d.getDate()==a[0]&&d.getMonth()==a[1]-1&&d.getFullYear()==a[2]
}
function issues(a){
 if(!a.name?.trim()||!a.unit?.trim())return 'укажите наименование и единицу'
 if(!['qty','price','net','tax','sum'].every(k=>/^\d+([,.]\d+)?$/.test(String(a[k]??'').replace(/\s/g,'')))||dec(a.qty)<=0||!/^(\d{1,2}|без)$/.test(a.rate||''))return 'проверьте количество, цену и НДС'
 if(money(dec(a.net)+dec(a.tax))!==money(dec(a.sum)))return 'сумма с НДС не совпадает'
 if(Math.abs(money(dec(a.qty)*dec(a.price))-dec(a.net))>.011)return 'цена × количество не совпадает с суммой'
 if(Math.abs(money(dec(a.net)*(a.rate==='без'?0:dec(a.rate))/100)-dec(a.tax))>.011)return 'сумма НДС отличается от расчёта'
 return ''
}
function check(){
 let d=values(),items=all(),net=money(items.reduce((s,a)=>s+dec(a.net),0)),sum=money(items.reduce((s,a)=>s+dec(a.sum),0)),warnings=[]
 $('sum').textContent=fmt(sum)+' ₽';$('summary').textContent=items.length?'Строк '+items.length+' · НДС '+fmt(money(sum-net))+' ₽':'Всего по документу'
 if(!items.length)warnings.push('Добавьте товары.')
 if(pages.some(x=>!x.items.length))warnings.push('На одной из страниц нет товаров. Проверьте этот лист.')
 if(!d.num||!validDate(d.date))warnings.push('Укажите номер и дату УПД.')
 if(!d.seller||!d.buyer||!validInn(d.inn)||!validInn(d.binn))warnings.push('Проверьте названия и ИНН сторон.')
 if([[d.inn,d.kpp],[d.binn,d.bkpp]].some(([i,k])=>i.length==10&&!/^\d{9}$/.test(k)))warnings.push('Проверьте КПП организации.')
 if($('amount').value&&dec($('amount').value)!==items.length)warnings.push('Число строк отличается от оригинала.')
 let bad=items.findIndex(issues);if(bad>=0)warnings.push('Строка '+(bad+1)+' — '+issues(items[bad])+'.')
 if(!$('control').value.trim())warnings.push('Укажите итог с последнего листа.')
 else if(money(dec($('control').value))!==sum)warnings.push('Расхождение с оригиналом — '+fmt(money(sum-dec($('control').value)))+' ₽.')
 let mismatch=catalog.problems();if(mismatch)warnings.push(mismatch)
 let codes=items.flatMap((v,i)=>v.uncertain?[i+1]:[]);let order=items.some((a,i)=>a.pos&&dec(a.pos)!==i+1)
 $('checks').textContent=(!items.length&&!pages.length?'':warnings.join(' ')||'Суммы совпадают. Без НДС '+fmt(net)+' ₽.')+(order?' Проверьте порядок и нумерацию строк.':'')+(codes.length?' Сверьте коды поставщика в строках '+codes.join(', ')+'.':'')
 $('checks').className='notice '+(warnings.length||order||codes.length?'warning':'good')
 $('export').disabled=busy||!items.length
 return !warnings.length
}
function render(){
 let p=page();$('viewer').hidden=!p;$('empty').hidden=!!p;$('pages').replaceChildren()
 $('count').textContent=pages.length?index+1+' из '+pages.length:'0'
 $('sourceName').textContent=p?.source||''; $('sourceName').hidden=!p?.source
 $('qflag').textContent=qrDoc?'QR прочитан':''
 $('rotate').disabled=!p?.file;$('prev').disabled=!index;$('next').disabled=index>=pages.length-1
 $('preview').hidden=!p?.url;if(p?.url)$('preview').src=p.url;else $('preview').removeAttribute('src')
 pages.forEach((v,i)=>{let b=document.createElement('button');b.textContent='Лист '+(i+1);b.className=i===index?'active':'';b.onclick=()=>{if(!busy){index=i;render();setMsg(v.issue||'',!!v.issue)}};$('pages').append(b)})
 $('goods').textContent='Товары'+(p?' · лист '+(index+1):'')
 $('hint').textContent=p?'Цены без НДС. Сверьте название, артикул и суммы с оригиналом.':'После сканирования здесь появятся позиции выбранной страницы.'
 $('items').replaceChildren()
 p?.items.forEach((a,i)=>{
 let wrap=document.createElement('div');wrap.className='item'
 let n=pages.slice(0,index).reduce((s,v)=>s+v.items.length,0)+i+1
 wrap.innerHTML='<div class="spread"><b>Строка '+n+'</b><button class="ghost del">Удалить строку</button></div><div class="grid fields"></div><button class="ghost calc">Рассчитать по цене и количеству</button>'
 wrap.querySelector('.del').onclick=()=>{if(confirm('Удалить строку '+n+'?')){p.items.splice(i,1);render();changed()}}
 wrap.querySelector('.calc').onclick=()=>{if(!a.qty||!a.price||!a.rate)return setMsg('Заполните количество, цену и ставку НДС.',true)
 a.net=numberVal(money(dec(a.qty)*dec(a.price)));a.tax=numberVal(money(dec(a.net)*(a.rate==='без'?0:dec(a.rate))/100));a.sum=numberVal(money(dec(a.net)+dec(a.tax)));render();changed()}
 for(let [k,title] of Object.entries({name:'Наименование товара',code:a.uncertain?'Сверьте код поставщика':'Код поставщика',article:'Артикул производителя',unit:'Ед. изм.',okei:'Код ОКЕИ',qty:'Количество',price:'Цена, ₽',rate:'НДС, % или «без»',net:'Без НДС, ₽',tax:'НДС, ₽',sum:'С НДС, ₽'}))field(wrap.querySelector('.grid'),k,title,a[k]??'',v=>{a[k]=v;if(k==='code'){a.uncertain=false;wrap.querySelector('[data-key=code]').classList.remove('warning')}},k==='name',['qty','price','sum','net','tax'].includes(k))
 if(a.uncertain)wrap.querySelector('[data-key=code]').classList.add('warning')
 $('items').append(wrap)
 })
 catalog.update();check()
}
function lock(flag){
 busy=flag;$('progress').hidden=!flag
 for(let id of ['left','right','reset'])$(id).inert=flag
 check()
}
function lastTotal(){$('control').value=pages.at(-1)?.total||''}
function switchPage(step){let i=index+step;if(i<0||i>=pages.length)return;[pages[index],pages[i]]=[pages[i],pages[index]];index=i;lastTotal();render();changed()}
$('prev').onclick=()=>switchPage(-1);$('next').onclick=()=>switchPage(1)
$('remove').onclick=()=>{
 if(!confirm('Удалить лист вместе с его товарами?'))return
 let p=pages.splice(index,1)[0];if(p.url)URL.revokeObjectURL(p.url);index=Math.max(0,Math.min(index,pages.length-1));lastTotal();render();changed()
 setMsg(pages.length?'Проверьте итог на последней странице.':'Реквизиты сохранены. Для другого документа нажмите «Новый УПД».')
}
$('add').onclick=()=>{if(!page())pages.push({items:[]});page().items.push({});render();changed();$('items').querySelector('.item:last-child textarea').focus()}
$('control').oninput=()=>{if(pages.length)pages.at(-1).total=$('control').value;changed()};$('amount').oninput=changed
$('confirmed').onchange=check
$('reset').onclick=()=>{if(!pages.length&&!dirty||confirm('Очистить текущий документ и начать новый?')){pages.forEach(p=>p.url&&URL.revokeObjectURL(p.url));pages=[];index=0;qrDoc=null;Object.values(inputs).forEach(i=>i.value='');$('amount').value='';$('control').value='';$('confirmed').checked=false;dirty=false;setMsg('');render()}}
window.onbeforeunload=e=>{if(dirty){e.preventDefault();e.returnValue=''}}
const jpeg=c=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(Error('Ошибка фото')),'image/jpeg',.95))
async function ingest(files,only=false,rot=false){
 if(busy||!files.length)return
 lock(true)
 let messages=[],errors=false
 const problem=m=>{errors=true;messages.push(m)}
 try{
 for(let [i,source] of Array.from(files).entries()){
 let task,doc,isPdf=source.type==='application/pdf'||/\.pdf$/i.test(source.name||''),label=files.length>1?'Файл '+(i+1)+' из '+files.length+' · ':''
 let current=''
 const status=s=>setMsg(label+current+s+'…')
 try{
 status('Открываю файл')
 let data=await source.arrayBuffer()
 isPdf=isPdf||String.fromCharCode(...new Uint8Array(data,0,Math.min(5,data.byteLength)))==='%PDF-'
 const id=crypto.subtle?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join('.'):source.name+'-'+source.size+'-'+source.lastModified
 if(isPdf){status('Открываю PDF');task=await openPdf(data);doc=await task.promise}
 const count=doc?.numPages||1
 let added=0,duplicates=0
 for(let n=1;n<=count;n++){
  current=doc?'PDF · страница '+n+' из '+count+' · ':''
  let key=rot?page().key:doc?id+'#'+n:id
  if(!rot&&!only&&pages.some(p=>p.key===key)){duplicates++;continue}
  let c
  try{
   let file=source,words=[]
   if(doc){
    status('Читаю страницу')
    ;({c,words}=await pdfSheet(doc,n))
    file=await jpeg(c)
   }else c=await load(file)
   if(rot){let a=document.createElement('canvas');a.width=c.height;a.height=c.width;let g=a.getContext('2d');g.translate(c.height,0);g.rotate(Math.PI/2);g.drawImage(c,0,0);c=a;file=await jpeg(c)}
   const details=words.length?pdfDetails(words):{info:{},total:''}
   status('Проверяю QR')
   const q=await qr(c).catch(()=>null)
   const d=values(),ref=q||details.info
   if((d.num&&ref.num&&d.num!==ref.num)||(d.date&&ref.date&&d.date!==ref.date)){
    problem(doc?'На странице '+n+' другой УПД. Загрузка этого PDF остановлена.':'Другой номер или дата УПД. Фото пропущено.');break
   }
   if(q){qrDoc=q;fill(q);changed()}
   if(only||q?.only&&!words.length){
    if(!q)problem('Код УПД не распознан.');else messages.push('Номер и дата из QR. Фото кода не считается листом.')
    render();continue
   }
   fill(details.info)
   let p={url:URL.createObjectURL(file),file,key,items:[],total:'',source:rot?page().source:doc?(source.name||'PDF')+' · '+n+' / '+count:''}
   if(rot){URL.revokeObjectURL(page().url);pages[index]=p}else{index=pages.push(p)-1}
   added++;render();changed();status('Ищу таблицу')
   try{
    Object.assign(p,await scanPage(c,status,!values().inn||!values().binn,words,index>0))
    fill(p.info)
    if(details.total)p.total=details.total
   }catch(e){console.error(e);p.issue='Не удалось прочитать таблицу. Добавьте строки вручную.'}
   if(p.issue)problem('Лист '+(index+1)+'. '+p.issue)
   lastTotal();render();changed()
  }catch(e){console.error(e);problem(doc?'Не удалось открыть страницу '+n+' PDF. Проверьте комплектность.':'Не удалось открыть фото. Используйте JPEG или PNG.')}
  finally{if(c){c.width=1;c.height=1}}
 }
 if(doc&&added)messages.push('Страниц из PDF добавлено — '+added+' из '+count+'.')
 if(duplicates)messages.push(doc?'Пропущено повторных страниц PDF — '+duplicates+'.':'Повторное фото пропущено.')
 }catch(e){
 console.error(e)
 problem(e.name==='PasswordException'?'PDF защищён паролем. Выберите копию без пароля.':isPdf?'Не удалось прочитать PDF. Проверьте, открывается ли файл в программе просмотра.':'Не удалось открыть файл. Выберите фото или PDF.')
 }finally{if(task)await task.destroy().catch(()=>{})}
 }
 }finally{lock(false);setMsg(messages.join(' ')||'Сверьте реквизиты и каждую строку. Нажмите на фото для увеличения.',errors)}
}

$('rotate').onclick=()=>{if(page()?.file&&(!page().items.length||confirm('Распознать этот лист заново? Правки его строк будут потеряны.')))ingest([page().file],false,true)}
for(let id of ['files','capture','qfile'])$(id).onchange=e=>{let files=Array.from(e.target.files);e.target.value='';ingest(files,id==='qfile')}
$('pick').onclick=()=>$('files').click();$('readQR').onclick=()=>$('qfile').click()
window.ondragover=e=>e.preventDefault();window.ondrop=e=>{e.preventDefault();ingest(e.dataTransfer.files)}
$('camera').onclick=async()=>{
 if(/iPhone|Android|iPad/.test(navigator.userAgent)||!navigator.mediaDevices)return $('capture').click()
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:4096},height:{ideal:3072}},audio:false});$('video').srcObject=stream;$('cam').showModal()}
 catch{setMsg('Камера недоступна. Выберите готовое фото.',true)}
}
$('cam').onclose=()=>{stream?.getTracks().forEach(t=>t.stop());$('video').srcObject=null;stream=null}
$('cancel').onclick=()=>$('cam').close()
$('snap').onclick=async()=>{let v=$('video');if(!v.videoWidth)return;let a=crop(v,0,0,v.videoWidth,v.videoHeight);$('cam').close();await ingest([await jpeg(a)])}
$('preview').onclick=()=>{$('zoomed').src=page().url;$('zoomed').style.width='140%';$('zoom').showModal()}
$('preview').onkeydown=e=>{if(e.key==='Enter')$('preview').click()}
for(let [id,k] of [['smaller',-40],['bigger',40]])$(id).onclick=()=>{$('zoomed').style.width=Math.max(100,Math.min(600,parseInt($('zoomed').style.width)+k))+'%'}
$('close').onclick=$('zoomed').onclick=()=>$('zoom').close()
$('export').onclick=async()=>{
 if(!check()||!$('confirmed').checked){$('checks').scrollIntoView({block:'center',behavior:'smooth'});if(check())$('checks').textContent+=' Подтвердите сверку с оригиналом перед выгрузкой.';return}
 lock(true)
 try{
 const d=values(),form=$('format').value==='form',mapped=$('format').value==='catalog',blob=mapped?await matchedWorkbook(d,catalog.asOneC()):await workbook(d,all(),form)
 download(blob,(mapped?'Для_1С_':form?'УПД_':'Товары_')+d.num.replace(/[^\p{L}\d._-]/gu,'-')+'_'+d.date+'.xlsx')
 dirty=false;setMsg('Файл подготовлен. Проверьте его в тестовой базе 1С.')
 }catch(e){console.error(e);setMsg('Не удалось создать файл. Данные остались на экране.',true)}
 finally{lock(false)}
}

;const catalog=(()=>{
 const fields={code:'Код 1С',name:'Наименование',sku:'Артикул',unit:'Ед. изм.',vendor:'ИНН поставщика',ext:'Код поставщика'}
 const keys=Object.keys(fields)
 const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim()
 const unit=s=>{let k=norm(s).replace(/[. ]/g,'');return ({штука:'шт',штук:'шт',штуки:'шт',метр:'м',метры:'м',метров:'м',килограмм:'кг',литр:'л',упаковка:'упак',бухта:'бух'})[k]||k}
 const words=s=>Array.from(new Set(norm(s).split(/[^a-zа-я0-9]+/).filter(v=>v.length>2)))
 const namekey=s=>norm(s).replace(/[«»"“”]/g,'').replace(/([0-9])\s*[xх×]\s*(?=\d)/g,'$1x').replace(/\s+/g,' ').trim()
 const identity=r=>JSON.stringify([norm(r.code),norm(r.sku),namekey(r.name),unit(r.unit)])
 const isCode=s=>!!norm(s)&&!/^[-–—.]+$/.test(norm(s))
 const el=(tag,cls,text)=>{let n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
 const set=(id,s)=>$(id).textContent=s
 const btn=(s,cls,click)=>{let b=el('button',cls,s);b.onclick=click;return b}
 const note=(s='',err=false)=>{$('catNote').className='notice '+(err?'warning':'good');set('catNote',s)}
 const label=r=>[r.code?'Код '+r.code:'',r.sku?'Арт. '+r.sku:'',r.unit].filter(Boolean).join(' · ')
 const nameOf=r=>r.name+' · '+label(r)
 let rows=[],links=new Map(),table=new Map(),articles=new Map(),names=new Map(),tokens=new Map(),external=new Map(),cache=new WeakMap(),choice=new WeakMap(),db,ready=false,storageWarning='',active,picked,rev=0,sourceBook,preview,backTo=null
 function source(a){
  const inn=values().inn
  return JSON.stringify([inn,isCode(a.code)?norm(a.code):'',namekey(a.name),unit(a.unit),norm(a.article)])
 }
 function addIndex(map,k,r){if(!k)return;if(!map.has(k))map.set(k,[]);map.get(k).push(r)}
 function reindex(){
  table.clear();articles.clear();names.clear();tokens.clear();external.clear()
  for(let r of rows){
   table.set(identity(r),r)
   if(isCode(r.sku))addIndex(articles,norm(r.sku),r)
   if(r.vendor&&isCode(r.ext))addIndex(external,r.vendor+'|'+norm(r.ext),r)
   addIndex(names,namekey(r.name),r)
   for(let w of words(r.name))addIndex(tokens,w,r)
  }
  for(const [k,v] of links)if(!table.has(v.id))links.delete(k)
  cache=new WeakMap();choice=new WeakMap();rev++
 }
 function fingerprint(a){return JSON.stringify([source(a),!!a.uncertain,rev])}
 function suggest(a){
  const id=fingerprint(a),prev=cache.get(a)
  if(prev&&prev.id===id)return prev
  const src=source(a),inn=values().inn,manual=choice.get(a),memory=links.get(src)
  const override=manual?.src===src?manual:undefined
  const stored=override||(validInn(inn)&&memory)
  const candidate=stored?.id&&table.get(stored.id)
  let ranked=new Map()
  function rank(list,n,reason){for(const r of list||[]){const existing=ranked.get(r);if(!existing||existing.n<n)ranked.set(r,{r,n,reason})}}
  if(memory)rank([table.get(memory.id)].filter(Boolean),110,'Ранее выбрано')
  if(!memory&&validInn(inn)&&isCode(a.code)){
   for(let [key,record] of links){
    const [seller,code]=JSON.parse(key)
    if(seller===inn&&code===norm(a.code)&&table.has(record.id))rank([table.get(record.id)],75,'Знакомый код, проверьте описание и единицы')
   }
  }
  if(validInn(inn)&&isCode(a.code))rank(external.get(inn+'|'+norm(a.code)),100,'Код поставщика и ИНН')
  if(isCode(a.article))rank(articles.get(norm(a.article)),95,'Артикул')
  for(let v of norm(a.name).match(/[a-zа-я0-9]+(?:[./_-][a-zа-я0-9]+)*/g)||[]){
   if(v.length>=4&&/\d/.test(v))rank(articles.get(v),90,'Артикул в названии')
  }
  rank(names.get(namekey(a.name)),80,'Наименование')
  let votes=new Map(),parts=words(a.name)
  for(const w of parts){let hits=tokens.get(w)||[];if(hits.length>1000)continue;for(let r of hits)votes.set(r,(votes.get(r)||0)+1)}
  for(const [r,n] of votes)if(n>=2||parts.length===1&&parts[0].length>=5)rank([r],Math.min(60,n*10),'Похожее название')
  const candidates=[...ranked.values()].sort((a,b)=>b.n-a.n)
  let r=candidate,ratio=stored?.factor,reason=override?'Подтверждено':'Сохранённая связь'
  const exact=candidates.filter(v=>v.n>=80)
  if(!stored&&(!a.uncertain||exact[0]?.n===90||exact[0]?.n===95)&&exact.length===1&&!candidates.some(v=>v.n===75&&v.r!==exact[0].r)&&unit(a.unit)===unit(exact[0].r.unit)&&(!isCode(a.article)||norm(a.article)===norm(exact[0].r.sku))){
   r=exact[0].r;ratio=1;reason=exact[0].reason
  }
  const state=r?'sure':candidates.length||override?'maybe':'missing'
  const out={id,src,state,r,ratio,reason,candidates,stored};cache.set(a,out);return out
 }
 function convert(a,r,f){
  let q=dec(a.qty)*Number(f)
  if(!Number.isFinite(q)||q<=0||!Number.isFinite(dec(a.net))||!String(a.net??'').trim())return null
  let qty=Number(q.toFixed(8)),price=Number(f)===1?dec(a.price):Number((dec(a.net)/qty).toFixed(8))
  if(qty<=0||!isFinite(price)||money(price*qty)!==money(dec(a.net)))return null
  return {...a,name:r.name,unit:r.unit,code:r.code,article:r.sku,qty,price,original:a,factor:Number(f)}
 }
 function asOneC(){
  return all().map(a=>{let s=suggest(a);return s.r?convert(a,s.r,s.ratio):null})
 }
 function problems(){
  if($('format').value!=='catalog')return ''
  if(!ready)return 'Подождите, загружается справочник.'
  if(!rows.length)return 'Загрузите справочник 1С или добавьте позицию вручную.'
  const i=asOneC().findIndex(r=>!r)
  return i>=0?'Проверьте соответствие и количество в строке '+(i+1)+'.':''
 }
 function counts(){
  set('catStatus',rows.length?'Товаров на устройстве — '+rows.length+' · Связей — '+links.size:'Загрузите Excel или добавьте товар вручную.')
  set('catOpen',rows.length?'Справочник':'Загрузить')
  set('catWarning',storageWarning)
  const bar=$('catStats');bar.replaceChildren()
  if(!rows.length)return
  let groups={sure:[],maybe:[],missing:[]}
  pages.forEach((p,i)=>p.items.forEach((a,j)=>groups[suggest(a).state].push({i,j})))
  for(let [state,arr] of Object.entries(groups)){
   if(!arr.length)continue
   let b=btn(({sure:'Найдено',maybe:'Уточнить',missing:'Не найдено'})[state]+' · '+arr.length,state,()=>{
    const {i,j}=arr[0];index=i;render();$('items').children[j].querySelector('.mapping').scrollIntoView({block:'center'})
   })
   bar.append(b)
  }
 }
 function paint(a,wrap){
  wrap.querySelector('.mapping')?.remove()
  if(!rows.length)return
  let m=suggest(a),box=el('div','mapping'),top=el('div','spread'),badge=el('span','badge '+m.state,({sure:'Найдена в справочнике',maybe:'Требует уточнения',missing:'Новая · нет совпадений'})[m.state])
  top.append(badge,btn(m.r?'Изменить':'Подобрать','ghost',()=>choose(a)))
  box.append(top)
  if(m.r){
   let c=convert(a,m.r,m.ratio)
   box.append(el('p','',m.r.name),el('small','',label(m.r)+' · '+m.reason))
   if(c)box.append(el('p','',c.qty.toLocaleString('ru-RU',{maximumFractionDigits:8})+' '+c.unit+' × '+c.price.toLocaleString('ru-RU',{maximumFractionDigits:8})+' ₽ без НДС'))
   if(!m.stored)box.append(btn('Подтвердить и запомнить','ghost',()=>choose(a)))
  }else if(m.candidates.length)box.append(el('p','',m.candidates.length+' вар. · '+m.candidates[0].r.name))
  else box.append(el('small','','Попробуйте поиск вручную. В 1С товар не создаётся.'))
  wrap.append(box)
 }
 function update(){
  page()?.items.forEach((a,i)=>{let w=$('items').children[i];if(w)paint(a,w)})
  counts()
 }
 function snapshot(){return {version:1,rows,links:[...links]}}
 const database='upd-catalog-v1'
 function databaseOpen(){return new Promise((ok,no)=>{
  const req=indexedDB.open(database,1)
  req.onupgradeneeded=()=>req.result.createObjectStore('inventory')
  req.onerror=()=>no(req.error);req.onblocked=()=>no(Error('blocked'));req.onsuccess=()=>ok(req.result)
 })}
 function persist(data){return new Promise((ok,no)=>{
  let tr=db.transaction('inventory',data?'readwrite':'readonly'),store=tr.objectStore('inventory')
  let req=data?store.put(data,'main'):store.get('main')
  tr.oncomplete=()=>ok(req.result);tr.onabort=()=>no(tr.error);tr.onerror=()=>no(tr.error)
 })}
 async function save(){
  try{if(!db)throw Error('storage');await persist(snapshot());storageWarning=''}
  catch{storageWarning='Не удалось сохранить изменения в браузере. Скачайте копию перед закрытием.'}
  counts()
 }
 function validated(raw){
  const clean=[],seen=new Set(),dupes=new Set()
  for(let line of raw){
   const r=Object.fromEntries(keys.map(k=>[k,String(line[k]??'').trim()]))
   if(!r.name&&!r.code&&!r.sku&&!r.unit)continue
   if(!r.name||!r.unit)throw Error('Для товара «'+(r.name||r.code||r.sku)+'» укажите название и единицу измерения.')
   if(!!r.vendor!==!!r.ext||r.vendor&&!validInn(r.vendor))throw Error('Проверьте ИНН и код поставщика у «'+r.name+'». Эти два поля заполняются вместе.')
   if(isCode(r.code)&&dupes.has(norm(r.code)))throw Error('Повторяется код 1С «'+r.code+'». Проверьте выгрузку.')
   if(isCode(r.code))dupes.add(norm(r.code))
   let k=identity(r)
   if(seen.has(k))throw Error('Одинаковые записи «'+r.name+'». Укажите разные коды 1С.')
   seen.add(k);clean.push(r)
  }
  if(!clean.length)throw Error('Не найдены строки с товарами.')
  return clean
 }
 function restoreData(obj){
  if(obj?.version!==1||!Array.isArray(obj.rows)||!Array.isArray(obj.links))throw Error('Нужна копия справочника сканера.')
  const r=obj.rows.length?validated(obj.rows):[],m=new Map()
  for(let [key,v] of obj.links){
   let original=JSON.parse(key)
   if(!Array.isArray(original)||original.length!==5||!validInn(original[0])||typeof v.id!=='string'||!Number.isFinite(v.factor)||v.factor<=0)throw Error('Неверные данные связи.')
   m.set(key,{id:v.id,factor:v.factor})
  }
  rows=r;links=m;reindex()
 }
 async function start(){
  try{db=await databaseOpen();let data=await persist();if(data)restoreData(data)}
  catch{storageWarning='Хранилище недоступно. Для переноса используйте копию справочника.'}
  ready=true;$('catOpen').disabled=false
  if(rows.length&&!pages.length)$('format').value='catalog'
  render()
 }
 function refreshed(){
  $('confirmed').checked=false;check();update();summary()
 }
 function list(container,r,extra){
  let div=el('div','catRecord',r.name);div.append(el('small','',label(r)));if(extra)div.append(extra);container.append(div)
 }
 function search(query){
  let parts=norm(query).split(' ').filter(Boolean)
  const hits=[]
  for(let r of rows){let s=norm([r.name,r.sku,r.code,r.ext].join(' '));if(parts.every(x=>s.includes(x)))hits.push(r);if(hits.length>=60)break}
  return hits
 }
 function browse(){
  let box=$('catRows');box.replaceChildren()
  const hits=search($('catFilter').value)
  for(let r of hits)list(box,r,btn('Удалить','ghost del',async()=>{
   if(!confirm('Удалить «'+r.name+'» из локального списка вместе с привязанными соответствиями?'))return
   rows=rows.filter(v=>v!==r);reindex();if(!rows.length)$('format').value='form';refreshed();await save()
  }))
  if(!hits.length)box.textContent='Ничего не найдено.'
  else if(hits.length===60)box.append(el('small','','Показаны первые 60. Уточните поиск.'))
 }
 function summary(){
  set('catSummary','Позиций — '+rows.length+'. Подтверждённых связей — '+links.size+'.')
  if($('catBrowse').open)browse()
  let box=$('catLinks');box.replaceChildren()
  if(!$('catManage').open)return
  for(let [key,v] of links){
   const [inn,code,title,u]=JSON.parse(key),r=table.get(v.id)
   const d=el('div','catRecord',inn+' · '+(code||title)+' → '+r.name)
   d.append(el('small','','1 '+u+' = '+v.factor+' '+r.unit),btn('Забыть','ghost del',async()=>{
    if(!confirm('Удалить сохранённое соответствие?'))return
    links.delete(key);rev++;choice=new WeakMap();refreshed();await save()
   }));box.append(d)
  }
 }

 function ratioView(){
  let same=picked&&unit(active.unit)===unit(picked.unit),f=same?1:dec($('ratio').value)
  const c=picked&&convert(active,picked,f)
  set('converted',c?'Для 1С — '+c.qty+' '+picked.unit+' × '+c.price+' ₽\nСумма без НДС — '+fmt(dec(c.net))+' ₽':!same&&!(f>0)?'Введите, сколько единиц 1С в одной единице поставщика.':'Проверьте количество и сумму без НДС в исходной строке.')
  $('matchSave').disabled=!picked||!active.unit||(!same&&(!c||!/^\d+(?:[.,]\d+)?$/.test($('ratio').value.trim())))
  return f
 }
 function pick(r,focus=true){
  picked=r
  const m=suggest(active),same=unit(active.unit)===unit(r.unit)
  $('selectCard').hidden=false;set('picked',nameOf(r))
  $('ratioLabel').hidden=same;set('ratioHint','Сколько «'+r.unit+'» в 1 «'+active.unit+'» поставщика?')
  $('ratio').value=same?'1':m.r===r?String(m.ratio).replace('.',','):''
  ratioView()
  for(let b of $('matchList').children)b.setAttribute('aria-pressed',String(b.record===r))
  if(focus)$('selectCard').scrollIntoView({block:'nearest'})
 }
 function options(){
  let s=$('matchQuery').value.trim(),m=suggest(active),list=$('matchList');list.replaceChildren()
  let results=s?search(s).map(r=>({r})):m.candidates.length?m.candidates.slice(0,60):search('').map(r=>({r}))
  set('matchInfo',!results.length?'Нет совпадений. Попробуйте другое название или код.':!s&&m.candidates.length?'Возможные совпадения':'Справочник · показано до 60 позиций')
  for(let {r,reason} of results){
   let b=btn(r.name,'catChoice',()=>pick(r));b.record=r;b.setAttribute('aria-pressed',String(picked===r))
   b.append(el('small','',label(r)+(reason?' · '+reason:'')));list.append(b)
  }
 }
 function choose(a,initial=null){
  active=a;picked=null;$('matchQuery').value='';$('selectCard').hidden=true
  let m=suggest(a),d=values()
  set('matchOriginal',[a.name,a.code?'Код поставщика '+a.code:'',a.qty+' '+a.unit].filter(Boolean).join(' · '))
  set('matchNote','')
  let allow=validInn(d.inn)&&!!a.name?.trim()&&!!a.unit?.trim()
  $('remember').disabled=!allow;$('remember').checked=allow
  set('rememberHint',allow?'Запомнить для поставщика с ИНН '+d.inn:'Для запоминания заполните ИНН продавца, название и единицу товара.')
  $('matchReset').hidden=!m.r&&!links.has(m.src)
  options()
  $('matchDialog').showModal()
  $('matchDialog').scrollTop=0
  if(initial||m.r)pick(initial||m.r,false)
 }
 $('matchSave').onclick=async()=>{
  if(!picked||$('matchSave').disabled)return
  let factor=ratioView(),src=source(active),rec={id:identity(picked),factor}
  if($('remember').checked){
   let prev=links.get(src)
   if(prev&&(prev.id!==rec.id||prev.factor!==factor)&&!confirm('Заменить сохранённое соответствие для этого поставщика?'))return
   links.set(src,rec);rev++
  }
  choice.set(active,{...rec,src});cache.delete(active)
  active.uncertain=false
  $('matchDialog').close();render();changed()
  if($('remember').checked)await save()
 }
 $('matchReset').onclick=async()=>{
  let src=source(active)
  if(links.has(src)&&!confirm('Забыть сохранённый выбор для этой позиции поставщика?'))return
  links.delete(src);choice.set(active,{src});rev++
  $('matchDialog').close();render();changed();await save()
 }
 $('matchQuery').oninput=options;$('ratio').oninput=ratioView
 $('matchClose').onclick=()=>$('matchDialog').close()
 $('matchAdd').onclick=()=>{
  $('matchDialog').close();openPanel();backTo=active;$('manualNew').open=true
  manual.name.value=active.name||'';manual.unit.value=active.unit||'';manual.sku.value=active.article||'';manual.code.value=''
  manual.code.focus()
 }
 const manual={}
 for(let k of keys.slice(0,4))manual[k]=field($('manualFields'),k,fields[k],'',()=>{},k==='name')
 function openPanel(){
  note();backTo=null;summary();$('catModal').showModal();$('catModal').scrollTop=0
 }
 $('catOpen').onclick=openPanel
 $('catClose').onclick=()=>$('catModal').close()
 $('catModal').onclose=()=>{clearPreview();backTo=null}
 $('catFilter').oninput=browse
 $('catBrowse').ontoggle=()=>{if($('catBrowse').open)browse()}
 $('catManage').ontoggle=summary
 $('catAdd').onclick=async()=>{
  let a=Object.fromEntries(Object.entries(manual).map(([k,i])=>[k,i.value.trim()]))
  try{
   if(!a.name||!a.unit)throw Error('Введите название товара и его единицу измерения.')
   let next=validated([...rows,a]);rows=next;reindex();$('format').value='catalog';refreshed()
   Object.values(manual).forEach(i=>i.value='');$('manualNew').open=false
   note('Позиция добавлена в локальный справочник.')
   let original=backTo
   if(original){$('catModal').close();choose(original,rows.at(-1))}
   await save()
  }catch(e){note(e.message,true)}
 }
 const aliases={
 code:['код','код1с','кодноменклатуры','номенклатуракод','внутреннийкод','кодтовара'],
 name:['наименование','номенклатура','наименованиеноменклатуры','наименованиетовара','наименованиеполное','полноенаименование','номенклатуранаименование','товар','наименованиедляпечати'],
 sku:['артикул','артикултовара','артикулпроизводителя','номенклатураартикул','артикул1с'],
 unit:['единицаизмерения','едизм','единица','ед','единицахраненияостатков','единицахранения','единицаотчетов','базоваяединицаизмерения','единицаизмерениянаименование','единицаизмерениякраткоенаименование'],
 vendor:['иннпоставщика','иннпродавца'],ext:['кодпоставщика','артикулпоставщика','кодтоварапоставщика']
 }
 const heading=s=>norm(s).replace(/[^a-zа-я0-9]/g,'').replace(/1c/g,'1с')
 function readCell(c){
  let x=c.value
  if(x==null)return ''
  if(typeof x==='object'&&'formula' in x)x=x.result
  if(typeof x==='number'&&/^0+$/.test(c.numFmt||''))return String(x).padStart(c.numFmt.length,'0')
  return String(typeof x==='object'?c.text:x??'').trim()
 }
 function worksheetHeader(ws){
  let best={score:-1}
  for(let n=1;n<=Math.min(ws.rowCount,50);n++){
   let row=ws.getRow(n),titles=[]
   for(let j=1;j<=Math.min(150,ws.columnCount);j++)titles.push(readCell(row.getCell(j)))
   let names=titles.map(heading),map={}
   for(let k of keys){
    let idx=aliases[k].map(a=>names.indexOf(a)).find(i=>i>=0)
    map[k]=idx===undefined?0:idx+1
   }
   let score=Object.values(map).filter(Boolean).length+(map.name?4:0)+(map.unit?2:0)
   if(score>best.score)best={score,n,titles,map}
  }
  return best
 }
 function clearPreview(){sourceBook=null;preview=null;$('catPreview').hidden=true;$('catMap').replaceChildren()}
 function previewRows(){
  preview=null;$('catApply').disabled=true
  try{
   const ws=sourceBook.worksheets[Number($('catSheet').value)]
   const cols=Object.fromEntries(keys.map(k=>[k,Number($('map_'+k).value)]))
   if(!cols.name||!cols.unit)throw Error('Выберите столбцы наименования и единицы.')
   const used=Object.values(cols).filter(Boolean)
   if(used.length!==new Set(used).size)throw Error('Один столбец выбран для нескольких полей.')
   let raw=[],skip=0
   ws.eachRow((row,n)=>{
    if(n<=Number($('catHeader').value))return
    const a=Object.fromEntries(keys.map(k=>[k,cols[k]?readCell(row.getCell(cols[k])):'']))
    if(!a.unit&&!a.sku&&!a.ext&&!a.vendor&&!a.code){skip++;return}
    raw.push(a)
   })
   const parsed=validated(raw)
   preview=parsed
   const ids=new Set(parsed.map(identity)),lost=[...links.values()].filter(v=>!ids.has(v.id)).length
   set('catExample','К загрузке — '+parsed.length+'. Пропущено заголовков и групп — '+skip+'.\n'+parsed.slice(0,2).map(nameOf).join('\n')+(rows.length?'\nСписок будет заменён. Неподходящих связей будет удалено — '+lost+'.':''))
   $('catExample').className='notice good';$('catApply').disabled=false
  }catch(e){set('catExample',e.message);$('catExample').className='notice warning'}
 }
 function mapSheet(num){
  const ws=sourceBook.worksheets[Number($('catSheet').value)]
  const {n}=worksheetHeader(ws),header=num||n||1,box=$('catMap')
  box.replaceChildren()
  let titles=[]
  for(let i=1;i<=Math.min(ws.columnCount,150);i++)titles.push(readCell(ws.getRow(header).getCell(i)))
  function select(k,label,choices,value,fn,wide=false){
   let l=el('label',wide?'wide':'',label),s=el('select');s.id=k
   choices.forEach(([t,v])=>s.add(new Option(t,String(v))));s.value=String(value);s.onchange=fn;l.append(s);box.append(l)
  }
  select('catHeader','Строка заголовков',Array.from({length:Math.min(ws.rowCount,50)},(_,i)=>[i+1,i+1]),header,e=>mapSheet(Number(e.target.value)),true)
  const entries=[['Не задано',0],...titles.map((s,i)=>[(i+1)+' · '+(s||'Без названия'),i+1])]
  const normalized=titles.map(heading)
  for(let k of keys){
   const col=aliases[k].map(a=>normalized.indexOf(a)).find(i=>i>=0)
   select('map_'+k,fields[k],entries,col==null?0:col+1,previewRows)
  }
  previewRows()
 }
 $('catPick').onclick=()=>$('catFile').click()
 $('catFile').onchange=async e=>{
  let f=e.target.files[0];e.target.value='';if(!f)return
  clearPreview();note('Читаю Excel…')
  try{
   let wb=new ExcelJS.Workbook();await wb.xlsx.load(await f.arrayBuffer())
   if(!wb.worksheets.length)throw Error()
   sourceBook=wb
   let s=$('catSheet');s.replaceChildren()
   let best=-1
   wb.worksheets.forEach((ws,i)=>{s.add(new Option(ws.name,String(i)));let h=worksheetHeader(ws);if(h.score>best){best=h.score;s.value=String(i)}})
   $('catPreview').hidden=false;mapSheet();note()
  }catch(e){clearPreview();note('Не удалось открыть список. Сохраните таблицу в формате XLSX без пароля.',true)}
 }
 $('catSheet').onchange=()=>mapSheet()
 $('catCancel').onclick=()=>{clearPreview();note()}
 $('catApply').onclick=async()=>{
  if(!preview||rows.length&&!confirm('Заменить локальный список? Останутся связи только с неизменившимися позициями.'))return
  rows=preview;reindex();clearPreview();$('format').value='catalog';refreshed();note('Справочник загружен. Сверьте предложенные совпадения.');await save()
 }
 $('catTemplate').onclick=async()=>{
  let wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('Номенклатура')
  ws.columns=keys.map((k,i)=>({header:fields[k],width:[20,52,24,16,24,26][i],style:{numFmt:'@'}}))
  ws.getRow(1).height=27;ws.getRow(1).eachCell(c=>{c.font={bold:true,color:{argb:'FFFFFFFF'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF1F537F'}};c.alignment={vertical:'middle',horizontal:'center'}})
  ws.views=[{state:'frozen',ySplit:1}]
  download(new Blob([await wb.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'Справочник_1С.xlsx')
 }
 $('catBackup').onclick=()=>download(new Blob([JSON.stringify(snapshot())],{type:'application/json'}),'Номенклатура_и_связи.json')
 $('catRestore').onclick=()=>$('restoreFile').click()
 $('restoreFile').onchange=async e=>{
  let file=e.target.files[0];e.target.value='';if(!file)return
  try{
   const obj=JSON.parse(await file.text())
   if(!confirm('Восстановить справочник и связи из копии вместо текущих?'))return
   restoreData(obj);clearPreview();$('format').value=rows.length?'catalog':'form';refreshed();note('Копия восстановлена.');await save()
  }catch{note('Не удалось прочитать копию. Выберите JSON, сохранённый в этом приложении.',true)}
 }
 $('catClear').onclick=async()=>{
  if(!confirm('Удалить все товары и сохранённые связи только из сканера на этом устройстве?'))return
  rows=[];links.clear();clearPreview();reindex();$('format').value='form';refreshed();note('Справочник очищен.');await save()
 }
 $('format').onchange=()=>{$('confirmed').checked=false;check()}
 $('catOpen').disabled=true
 return {start,update,counts,problems,asOneC}
})()


;render();catalog.start()