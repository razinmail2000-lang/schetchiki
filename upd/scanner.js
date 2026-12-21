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
 sm.width=sm.height=1;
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
async function scanPage(c,progress,first,words=[],continued=!first,located=null){
 let t=located?.t||sheet(c),f=located?.f||t.locate(continued),items=[],info={},total=''
 if(!f)return {items,info,total,issue:'Не нашёл сетку УПД. Проверьте ориентацию или добавьте позиции вручную.'}
 if(first){progress('Читаю реквизиты');info=await requisites(c,t,f)}
 let j=f.name,printedNet='',printedTax=''
 for(let row of f.rows){
  progress('Читаю строку '+(items.length+1)+' из '+f.rows.length)
  const direct=pdfRow(words,f,row)
  if(direct?.item){items.push(direct.item);continue}
  if(direct?.total){total=direct.total;printedNet=direct.printedNet;printedTax=direct.printedTax;break}
  const get=(i,chars='',mode=7)=>recognize(cell(c,t,f,row,i+j),mode,chars)
  const val=async i=>numberVal(await get(i,digits))
  let qty=await val(4),price=await val(5),net=await val(6),tax=await val(9),sum=await val(10)
  let ru=await recognize(patch(c,t,f,row,j),6)
  if(/всего\s*(к оплате|по)|итого/i.test(ru)){total=sum;printedNet=net;printedTax=tax;break}
  if(!qty&&!price&&!net&&!sum&&!ru)continue
  if(!qty&&!price&&sum&&(!ru||/оплате|всего/i.test(ru))){total=sum;printedNet=net;printedTax=tax;break}
  let en=await get(0,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,.()/0123456789 -',6)
  let rate=(await get(8,'0123456789%')).replace(/\D/g,'')
  if(!rate&&dec(net)>0&&tax)rate=String(Math.round(100*dec(tax)/dec(net)))
  let unit=(await get(3)).replace(/[|.]/g,'').trim(),okei=(await get(2,'0123456789')).trim()
  const unitByCode={'006':'м','055':'м²','113':'м³','112':'л','166':'кг','796':'шт','168':'т','778':'упак'}
  if(okei in unitByCode&&!/^[а-яё²³.]+$/i.test(unit))unit=unitByCode[okei]
  let rating={};let code=j>=2?(await recognize(cell(c,t,f,row,0),7,'',rating)).replace(/[^\p{L}\d]+$/gu,''):''
  let pos=j?(await get(-1,'0123456789')):''
  if(!price&&qty&&net&&dec(qty)>0)price=numberVal(money(dec(net)/dec(qty)))
  let orig=patch(c,t,f,row,j)
  if(located&&/\d[. ]\d{2}[. ]\d{2,}/.test(ru)&&!/[A-Z]{2,6}(?:\.\d+){2,}\.[A-Z0-9]+$/.test(en)){
   let other=await recognize(crop(clean(orig),0,0,orig.width,orig.height,.85),6,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,.()/0123456789 -')
   if(/[A-Z]{2,6}[ .]\d+(?:\.\d+)+\.[A-Z0-9]+$/.test(other)){
    en=other.replace(/([A-Z]{2,6}) (\d+(?:\.\d+)+\.[A-Z0-9]+)$/,'$1.$2')
    const article=en.match(/[A-Z]{2,6}(?:\.\d+){2,}\.[A-Z0-9]+$/)?.[0]
    if(article)ru=ru.replace(/[А-ЯA-Z]{2,6}[ .]\d+(?:[. ]\d+){1,}(?:\.[А-ЯA-Z0-9$]+)?$/u,article)
   }
  }
  let alt=await recognize(crop(orig,0,0,orig.width,orig.height,.72),6);items.push({uncertain:j>=2&&(!code||rating.conf<83),name:itemName(ru,en,alt),pos,code,unit,okei,qty,price,rate,net,tax,sum})
  if(located)await liveCheck(c,t,f,row,j,items.at(-1))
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
  if(!words.length){
   total=await liveTotal(c,t,f,row,j,total,items)
   if(total){
    printedNet=await footerValue(c,t,f,row,j+6)
    printedTax=await footerValue(c,t,f,row,j+9)
    ;[printedNet,printedTax]=await rereadFooter(c,continued,printedNet,printedTax,total)
   }
  }
 }
 return {items,info,total,printedNet,printedTax,issue:items.length?'':'Проверьте таблицу и добавьте товары вручную.'}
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
 let amounts=txt.split('\n').filter(l=>/всего к оплате/i.test(l)).at(-1)?.match(/\d[\d ]*[.,]\d{2}/g)||[]
 return {info,total:amounts.length?numberVal(amounts.at(-1)):'',printedNet:amounts.length>=3?numberVal(amounts.at(-3)):'',printedTax:amounts.length>=3?numberVal(amounts.at(-2)):''}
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
 if(/всего к оплате|^итого/i.test(name)&&sum)return {total:sum,printedNet:val(6),printedTax:val(9)}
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

const auditFields=[['net','controlNet','printedNet','Без НДС'],['tax','controlTax','printedTax','НДС'],['sum','control','total','К оплате']]
function auditTable(){
 let box=$('audit')
 for(let [key,id,prop,label] of auditFields){
  const row=document.createElement('div')
  row.className='auditRow'
  row.innerHTML='<div><b>'+label+'</b><span id="'+id+'Calc"></span></div><label><input inputmode="decimal" autocomplete="off" placeholder="По УПД" id="'+id+'" aria-label="'+label+' на последнем листе"></label><strong id="'+id+'Diff"></strong>'
  box.append(row)
  $(id).oninput=()=>{if(pages.length)pages.at(-1)[prop]=$(id).value;changed()}
 }
}
function lastTotal(){
 for(let [,id,prop] of auditFields)$(id).value=pages.at(-1)?.[prop]||''
}
function auditDocument(items){
 const errors=[],missing=[],sums={}
 const strictValue=v=>/^\d+(?:[,.]\d{1,2})?$/.test(String(v??'').replace(/\s/g,''))
 const cents=v=>Math.round(dec(v)*100)
 const actual=pages.at(-1)
 for(let [key,id,prop,title] of auditFields){
  let raw=$(id).value.trim(),ok=items.every(a=>strictValue(a[key]))
  let n=ok?items.reduce((s,a)=>s+cents(a[key]),0):NaN
  sums[key]=n
  $(id+'Calc').textContent=items.length?fmt(n/100):'—'
  let diff=$(id+'Diff')
  diff.textContent='—';diff.className='';$(id).removeAttribute('aria-invalid')
  if(!items.length)continue
  if(!raw){
   missing.push(title)
   if(key==='sum'||actual?.detectedTotals?.[prop])errors.push('Укажите «'+title+'» с последнего листа.')
  }else if(!strictValue(raw)||!Number.isSafeInteger(cents(raw))){
   errors.push('Проверьте «'+title+'» в УПД.');diff.textContent='Формат';diff.className='badDiff'
  }else if(!ok||!Number.isSafeInteger(n)){
   errors.push('Проверьте «'+title+'» в строках.');diff.textContent='Строки';diff.className='badDiff'
  }else{
   const delta=n-cents(raw)
   diff.textContent=(delta>0?'+':'')+fmt(delta/100)
   diff.className=delta?'badDiff':'okDiff'
   if(delta)errors.push('«'+title+'» расходится на '+fmt(Math.abs(delta)/100)+' ₽.')
  }
  if(diff.className==='badDiff')$(id).setAttribute('aria-invalid','true')
 }
 if(items.length&&Number.isFinite(sums.net+sums.tax+sums.sum)&&sums.net+sums.tax!==sums.sum)errors.push('Сумма без НДС и НДС по строкам не дают итог к оплате.')
 let msg=!items.length?'':errors[0]||(!missing.length?'Все три итога совпали.':'К оплате совпадает. Проверьте вручную '+missing.map(x=>'«'+x+'»').join(' и ')+'.')
 return {errors,missing,sums,msg}
}
function saveDetected(p){
 p.detectedTotals={total:p.total||'',printedNet:p.printedNet||'',printedTax:p.printedTax||''}
}
function liveBalance(){
 const a=auditDocument(all()),val=fmt(a.sums.sum/100)+' ₽',gross=$('control').value.trim()
 const err=a.errors.find(s=>s.startsWith('«К оплате»'))||a.errors.find(s=>!s.startsWith('Укажите'))
 if(err)return {text:err,warning:true}
 if(!gross)return {text:'По строкам '+val+' · жду итог УПД',warning:false}
 if(a.errors.length)return {text:a.errors[0],warning:true}
 return {text:(a.missing.length?'К оплате совпадает':'Все итоги совпали')+' · '+val,warning:false}
}
async function footerValue(c,t,f,row,i){
 const a=patch(c,t,f,row,i)
 let found=[]
 for(let img of [blueFilter(a,2),clean(blueFilter(a,1)),a]){
  let s=(await recognize(img,7,digits)).trim()
  if(!/^\d+[.,]\d\d$/.test(s))continue
  const n=numberVal(s)
  if(found.includes(n))return n
  found.push(n)
 }
 return found[0]||''
}


async function rereadFooter(c,continued,net,tax,total){
 const balanced=(n,v)=>n&&v&&money(dec(n)+dec(v))===dec(total)
 if(!total||(!net&&!tax)||balanced(net,tax))return [net,tax]
 // Only accept matching printed amounts read at two resolutions. Never use the goods to infer a footer.
 let prior=null
 for(let width of [1920,2000]){
  const im=crop(c,0,0,c.width,c.height,width/c.width)
  try{
   const t=sheet(im),f=t.locate(continued)
   if(!f?.rows?.length)return [net,tax]
   const y=f.rows.at(-1)[1],row=[y,y+f.gap]
   const get=async col=>{
    const v=await recognize(blueFilter(patch(im,t,f,row,f.name+col),2),7,digits)
    return /^\d+[.,]\d\d$/.test(v)?numberVal(v):''
   }
   let n=await get(6),v=await get(9)
   if(!balanced(n,v))return [net,tax]
   if(prior&&prior[0]===n&&prior[1]===v)return [n,v]
   prior=[n,v]
  }catch{return [net,tax]}finally{im.width=im.height=1}
 }
 return [net,tax]
}


// Read an unruled or damaged table by the positions of its printed values.
// Coordinates use the same 1800-unit page width as the PDF and cell readers.
const readableItem=a=>!!(a.name?.trim().length>1&&(a.qty||a.price||a.net||a.sum))
const partyReady=d=>!!(d.seller&&d.buyer&&validInn(d.inn||'')&&validInn(d.binn||'')&&
 [[d.inn,d.kpp],[d.binn,d.bkpp]].every(([n,k])=>n.length!==10||/^\d{9}$/.test(k||'')))
function mergeDetails(d,extra){
 for(const [k,v] of Object.entries(extra))if(v&&(!d[k]||(['inn','binn'].includes(k)&&!validInn(d[k])&&validInn(v))))d[k]=v
 return d
}
function bandBounds(t,continued){
 const left=t.lines(410,670,8,t.H-6,false,0,.135,.55)
 const right=t.lines(1000,1230,8,t.H-6,false,0,.135,.54)
 const common=[]
 for(const l of left){
  const r=right.filter(v=>Math.abs(v.y-l.at(1115))<26).sort((a,b)=>Math.abs(a.y-l.at(1115))-Math.abs(b.y-l.at(1115)))[0]
  if(!r)continue
  const m=(r.y-l.y)/575
  let lo=1800,hi=0,hits=0
  for(let x=0;x<1800;x+=5){
   const y=l.y+(x-540)*m
   if(t.ink(x,y)||t.ink(x,y-2)||t.ink(x,y+2)){lo=Math.min(x,lo);hi=x;hits++}
  }
  if(hits>=146)common.push({y:l.y,m,lo,hi,hits})
 }
 let picks=[]
 for(let i=1;i<common.length-1;i++){
  const prev=common[i-1],line=common[i],gap=line.y-prev.y
  if(gap<8||gap>39||Math.abs(prev.m-line.m)>.045||common[i+1].y-line.y<12)continue
  const top=common[i-2],head=top&&prev.y-top.y>43&&prev.y-top.y<320
  const score=(head?160:0)+line.hits+prev.hits-(line.y/t.H)*85
  picks.push({i,score,gap,top:head?top.y:null})
 }
 let best=picks.sort((a,b)=>b.score-a.score)[0]
 if(!best&&common.length>1&&continued)best={i:0,gap:16}
 if(!best)return null
 const {i,gap,top}=best,line=common[i]
 let end=i+1
 while(end+1<common.length&&common[end+1].y-common[end].y<150&&common[end+1].y-common[end].y>7)end++
 const edge=common[end].y
 return {top,gap,m:line.m,lo:line.lo,hi:line.hi,base:line.y,edge,breaks:common.slice(i,end+1).map(l=>l.y),
  cols:[{x:line.lo},{x:line.hi}],start:x=>line.y+(x-540)*line.m,
  y:Math.max(0,line.y-gap-12),bottom:Math.min(t.H,edge+Math.max(40,2*gap))}
}
async function sparseRead(c,x,y,width,height,scale=1.8){
 const k=c.width/1800
 y=Math.max(0,y);height=Math.min(height,c.height/k-y)
 if(height<10||width<50)return []
 const img=crop(c,x*k,y*k,width*k,height*k,scale/k)
 try{
  const w=await getOcr()
  await w.setParameters({tessedit_pageseg_mode:'11',user_defined_dpi:'300',tessedit_char_whitelist:''})
  const data=(await w.recognize(img,{},{tsv:true,text:false})).data
  let out=[]
  for(let str of (data.tsv||'').split('\n')){
   const a=str.split('\t')
   if(a[0]!=='5'||!a[11]?.trim())continue
   const h=Number(a[9])/scale
   if(h>60||h<2)continue
   out.push({s:a[11].trim(),x:x+Number(a[6])/scale,y:y+(Number(a[7])+Number(a[9])/2)/scale,w:Number(a[8])/scale,h,conf:Number(a[10])})
  }
  return out
 }finally{img.width=img.height=1}
}
function wordLines(words,slope=0){
 let groups=[]
 const at=v=>v.y-slope*(v.x-540)
 for(const v of [...words].sort((a,b)=>at(a)-at(b))){
  let line=groups.at(-1),y=at(v)
  if(!line||y-line.y>Math.max(5,Math.min(10,Math.max(line.h,v.h)*.74))){line={y,h:v.h,parts:[]};groups.push(line)}
  line.y+=(y-line.y)/(line.parts.length+1)
  line.parts.push(v)
 }
 for(let line of groups){
  line.parts.sort((a,b)=>a.x-b.x)
  line.txt=line.parts.map(p=>p.s).join(' ').replace(/[|[\]]+/g,' ').replace(/\s+/g,' ').trim()
 }
 return groups
}
function partiesFromText(words,angle=0){
 const groups=wordLines(words,angle)
 const details=pdfDetails(groups.flatMap(g=>g.parts.map(p=>({...p,y:g.y})))).info
 for(let {txt} of groups){
  for(let [role,field,prefix] of [['продав','seller',''],['покупат','buyer','b']]){
   const at=txt.toLowerCase().indexOf(role)
   if(at<0)continue
   const ids=txt.replace(/(\d)\s+(?=\d)/g,'$1').match(/(?:^|\D)(\d{12}|\d{10})(?:\s*[/\\|]\s*(\d{9}))?(?!\d)/)
   if(ids&&validInn(ids[1])){
    details[prefix+'inn']=ids[1]
    if(ids[2])details[prefix+'kpp']=ids[2]
   }
   if(ids||/инн|кпп/i.test(txt))continue
   let name=txt.slice(at).replace(/^(?:продавец|покупатель)\s*[:.]?\s*/i,'').replace(/\s*\(\d+[а-я]?\)\s*$/i,'')
   if(/^(?:ООО|ИП|АО|ОАО|ПАО|ЗАО|индивидуальный|общество)\s+/i.test(name)&&!details[field])details[field]=party(name)
  }
 }
 return details
}
const trimToken=s=>s.replace(/^[|()[\]_=«»"‘’~:;]+|[|()[\]_=«»"‘’~:;]+$/g,'').trim()
function numericTokens(parts){
 let numbers=[]
 for(let p of parts){
  let raw=trimToken(p.s).replace(/\s/g,'').replace(/([.,]\d+)[.,]$/,'$1')
  if(!/^\d+(?:[.,]\d+)?$/.test(raw))continue
  const prev=numbers.at(-1)
  if(prev&&/^\d{1,3}$/.test(prev.raw)&&/^\d{3}(?:[.,]\d+)?$/.test(raw)&&p.x-prev.end<Math.max(5,p.h*.85)){
   prev.raw+=raw;prev.end=p.x+p.w;prev.value=numberVal(prev.raw)
  }else numbers.push({raw,value:numberVal(raw),x:p.x,end:p.x+p.w})
 }
 return numbers
}
function extractTextRows(words,slope=0){
 const groups=wordLines(words,slope),hits=[]
 const result={items:[],total:'',printedNet:'',printedTax:''}
 const known={'006':'м','055':'м²','113':'м³','112':'л','166':'кг','796':'шт','168':'т','778':'упак'}
 const amount=v=>/^\d+[.,]\d{2}$/.test(v.raw)
 for(let [idx,g] of groups.entries()){
  let parts=g.parts,n=numericTokens(parts.filter(p=>p.x>210))
  if(/итого|всего\s*(?:к оплате|по)/i.test(g.txt)){
   let m=n.filter(amount)
   if(m.length)result.total=m.at(-1).value
   if(m.length>=3){result.printedNet=m.at(-3).value;result.printedTax=m.at(-2).value}
   continue
  }
  let rateText=g.txt.match(/(?:^|\D)(\d{1,2})\s*%/),exempt=/без\s*ндс/i.test(g.txt)
  let rate=exempt?'без':rateText?.[1]||''
  const taxMarker=parts.find(p=>p.s.includes('%'))
  if(taxMarker)n=n.filter(v=>Math.abs(taxMarker.x-v.end)>5||v.raw!==rate)
  const count=exempt?4:5
  if(n.length<count||!/[а-яa-z]{2}/i.test(g.txt))continue
  let choices=[]
  for(let i=0;i<=n.length-count;i++){
   let slice=n.slice(i,i+count)
   let [q,p,net,tax,sum]=slice
   if(exempt){sum=tax;tax={value:'0'}}
   if(q.x<270||q.x>1060||sum.x<630||!dec(q.value))continue
   if(taxMarker&&(net.x>taxMarker.x||sum.x<taxMarker.x))continue
   const matchesNet=Math.abs(money(dec(q.value)*dec(p.value))-dec(net.value))<.011
   const matchesSum=money(dec(net.value)+dec(tax.value))===dec(sum.value)
   let cents=slice.slice(1).filter(amount).length
   if(cents<count-2&&!matchesNet&&!matchesSum)continue
   if(!matchesNet&&!matchesSum&&(!rate||cents<count-1))continue
   choices.push({q,p,net,tax,sum,score:cents+4*matchesNet+5*matchesSum})
  }
  const picked=choices.sort((a,b)=>b.score-a.score)[0]
  if(!picked)continue
  const {q,p,net,tax,sum}=picked
  const left=parts.filter(o=>o.x<q.x-1).map(o=>({...o,s:trimToken(o.s)})).filter(o=>o.s&&!/^[-—–.]+$/.test(o.s))
  const ui=left.findLastIndex(o=>o.x>q.x*.52&&/^(шт|м[²³23]?|кг|т|упак|л|пог\.?м|компл|пар|рул|усл)\.?$/i.test(o.s))
  const oi=left.findLastIndex(o=>o.x>q.x*.5&&/^\d{3}$/.test(o.s)&&o.x<=(left[ui]?.x??q.x))
  let okei=left[oi]?.s||'',unit=left[ui]?.s||known[okei]||''
  let nameEnd=oi>=0?oi:ui>=0?ui:left.length
  let nameParts=left.slice(0,nameEnd)
  let code='',pos=''
  if(nameParts.length>=2&&/^\d{1,4}$/.test(nameParts[0].s)&&nameParts[0].x<270)pos=nameParts.shift().s
  else if(nameParts.length>=2&&nameParts[0].x<230&&(nameParts[1].x-nameParts[0].x-nameParts[0].w>22||/^\d{1,4}$/.test(nameParts[1].s))){
   code=nameParts.shift().s
   if(nameParts.length>=2&&/^\d{1,4}$/.test(nameParts[0].s))pos=nameParts.shift().s
  }
  if(!nameParts.length||!nameParts.some(o=>/[а-яa-z]{2}/i.test(o.s)))continue
  let name=nameParts.map(o=>o.s).join(' ')
  let a={name,code,pos,okei,unit,qty:q.value,price:p.value,net:net.value,tax:tax.value,sum:sum.value,rate,uncertain:true}
  hits.push({a,idx,x:nameParts[0].x,end:left[nameEnd]?.x??q.x-30,coords:{y:g.y,q:q.x,p:p.x,sum:sum.x}})
 }
 for(const hit of hits){
  let {a,idx,x,end}=hit
  for(let i=idx+1;i<groups.length&&i<=idx+12;i++){
   let line=groups[i]
   if(line.y-groups[i-1].y>27||hits.some(h=>h.idx===i)||/итого|оплате|всего|руководител|основание|подпис/i.test(line.txt))break
   const more=line.parts.filter(v=>v.x>=x-20&&v.x<end-15)
   if(!more.length||Math.abs(more[0].x-x)>36||line.parts.some(v=>v.x>end+40&&/\d+[.,]\d{2}/.test(v.s)))break
   a.name+=' '+more.map(v=>v.s.replace(/^[|[\]]+/,'')).join(' ')
  }
  ;(result.coords??=[]).push(hit.coords)
  result.items.push(a)
 }
 return result
}

function headerColumns(t,band){
 if(!band?.top)return band
 let xs=[]
 for(let x=0;x<1800;x+=150){
  let y=band.start(x+75)
  const lines=t.lines(y-Math.max(54,Math.min(83,band.gap*3.6)),y+Math.min(14,band.gap*.76),x,x+150,true,-band.m,.34,.66)
  xs.push(...lines.map(o=>({x:o.at(band.start(o.y)),m:o.m})))
 }
 xs=xs.filter(v=>v.x>0&&v.x<1800).sort((a,b)=>a.x-b.x).filter((v,i,arr)=>!i||v.x-arr[i-1].x>8)
 const l=xs[0]?.x,r=xs.at(-1)?.x
 if(xs.length>=5&&l<375&&r>1400)return {...band,cols:xs}
 return band
}
async function refineTextRows(c,t,band,other,progress,continued){
 if(!band?.breaks?.length||!other?.coords?.length)return
 const f=headerColumns(t,band),cols=f.cols
 if(cols.length<12||cols.length>27)return
 const first=other.coords[0]
 f.name=cols.findIndex((col,j)=>j<=3&&cols[j+11]&&first.q>cols[j+4].x-3&&first.q<cols[j+5].x&&first.p>cols[j+5].x-3&&first.p<cols[j+6].x&&first.sum>cols[j+10].x-3&&first.sum<cols[j+11].x)
 if(f.name<0)return
 f.rows=[]
 for(let point of other.coords){
  const n=band.breaks.findIndex(y=>y>point.y+2)
  if(n<1||point.y<band.breaks[n-1]-2||f.rows.at(-1)?.[1]>=band.breaks[n])return
  f.rows.push([band.breaks[n-1],band.breaks[n]])
 }
 const details=await scanPage(c,v=>progress('Уточняю ячейки · '+v.toLowerCase()),false,[],continued,{t,f})
 if(details.items.length!==other.items.length)return
 for(let [i,a] of other.items.entries()){
  const b=details.items[i]
  if(issues(b))continue
  if(!issues(a)&&['qty','price','net','sum'].some(k=>dec(a[k])!==dec(b[k])))continue
  if(!b.name||b.name.length<a.name.length*.65)b.name=a.name
  if(!b.code)b.code=a.code
  if(!b.pos)b.pos=a.pos
  b.uncertain=true
  other.items[i]=b
 }
 const balanced=d=>d.total&&d.printedNet&&d.printedTax&&money(dec(d.printedNet)+dec(d.printedTax))===dec(d.total)
 if(balanced(details)&&!balanced(other)){
  for(const key of ['total','printedTax','printedNet'])other[key]=details[key]
 }
}
async function recoverHeader(c,t,band,info,progress){
 progress('Читаю продавца и покупателя')
 if(band?.top){
  const f=headerColumns(t,band)
  mergeDetails(info,await requisites(c,t,f))
 }
 if(partyReady(info))return
 const h=Math.min(t.H,band?.top||Math.min(560,t.H*.42))
 const words=await sparseRead(c,60,Math.min(38,h*.08),1280,h-Math.min(38,h*.08),1.7)
 const extra=partiesFromText(words,band?.m||0)
 if(values().num||qrDoc||info.num)delete extra.num
 if(values().date||qrDoc||info.date)delete extra.date
 mergeDetails(info,extra)
}
function textResult(words,m=0){
 let best,score=-1
 for(let slope of new Set([m,0,m-.01,m+.01])){
  const candidate=extractTextRows(words,slope)
  const quality=candidate.items.reduce((s,a)=>s+(issues(a)?1:6),0)+(candidate.total?0.1:0)
  if(quality>score){best=candidate;score=quality}
 }
 return best
}
async function recoverRows(c,t,band,progress){
 let start=band?band.base-band.gap+1:0,bottom=band?band.bottom:t.H
 let words=[],result,part=0
 while(start<bottom-9){
  const size=band&&!part?123:Math.min(bottom-start,390)
  const h=Math.min(t.H-start,size)
  const end=start+h
  progress('Читаю текст таблицы · часть '+(++part))
  const batch=await sparseRead(c,0,start,band?1350:1560,h,band?2.1:1.75)
  words.push(...batch.filter(p=>part===1||p.y>=start+15))
  result=textResult(words,band?.m||0)
  if(end>=bottom-2||h<=32||result.items.length&&result.total)break
  start=end-30
  words=words.filter(p=>p.y<start+15)
 }
 return result||{items:[]}
}
async function readDocument(c,progress,first,words=[],continued=false,located=undefined,deep=false){
 let t=located?.t||sheet(c),f=located===undefined?t.locate(continued):located?.f
 const info={},sourceInfo=words.length?pdfDetails(words).info:{}
 const missingParties=first&&!partyReady({...values(),...sourceInfo})
 let result={items:[],info,total:''}
 if(f){
  try{result=await scanPage(c,progress,missingParties,words,continued,located?{t,f}:null)}
  catch(e){console.warn('Повторяю чтение листа',e)}
 }
 mergeDetails(info,result.info||{})
 const needsRows=!result.items.some(readableItem)
 const needHeader=missingParties&&!partyReady({...values(),...info})
 if(needsRows||needHeader||deep){
  let band=bandBounds(t,continued)
  if(needsRows||deep){
   let other=words.length?textResult(words):null
   if(!other?.items.length){
    try{
     other=await recoverRows(c,t,band,progress)
     if(!other?.items?.length&&band&&(deep||!words.length)){
      const flat=await recoverRows(c,t,null,progress)
      if(flat?.items?.length){other=flat;band=null}
     }
    }catch(e){console.warn('Не удалось прочитать строки',e)}
   }
   if(!words.length&&needsRows&&other?.items?.length){
    try{await refineTextRows(c,t,band,other,progress,continued)}catch(e){console.warn('Оставляю данные из текста',e)}
   }
   if(other?.items.some(readableItem)&&(needsRows||other.items.filter(a=>!issues(a)).length>result.items.filter(a=>!issues(a)).length)){
    result.items=other.items;result.viaText=true
    if(!words.length&&other.total&&other.printedTax&&other.printedNet){
     ;[other.printedNet,other.printedTax]=await rereadFooter(c,continued,other.printedNet,other.printedTax,other.total)
    }
    for(let k of ['total','printedTax','printedNet'])if(other[k])result[k]=other[k]
   }
  }
  if(needHeader){
   try{await recoverHeader(c,t,band,info,progress)}catch(e){console.warn('Не удалось прочитать шапку',e)}
  }
 }
 result.info=info
 result.issue=!result.items.some(readableItem)?'Не удалось прочитать товары. Нажмите «Распознать ещё раз» под листом или загрузите более чёткий снимок.':result.viaText?'Строки прочитаны по тексту. Сверьте наименования, коды и суммы.':''
 return result
}

let pages=[],index=0,busy=false,dirty=false,qrDoc=null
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
 sheetStatus()
 let d=values(),items=all(),audit=auditDocument(items),sum=audit.sums.sum/100,warnings=[]
 $('sum').textContent=fmt(sum)+' ₽';$('summary').textContent=items.length?'Строк '+items.length+' · НДС '+fmt(audit.sums.tax/100)+' ₽':'Всего по документу'
 if(!items.length)warnings.push('Добавьте товары.')
 if(pages.some(x=>!x.items.length))warnings.push('На одной из страниц нет товаров. Проверьте этот лист.')
 if(!d.num||!validDate(d.date))warnings.push('Укажите номер и дату УПД.')
 if(!d.seller||!d.buyer||!validInn(d.inn)||!validInn(d.binn))warnings.push('Проверьте названия и ИНН сторон.')
 if([[d.inn,d.kpp],[d.binn,d.bkpp]].some(([i,k])=>i.length==10&&!/^\d{9}$/.test(k)))warnings.push('Проверьте КПП организации.')
 if($('amount').value&&dec($('amount').value)!==items.length)warnings.push('Число строк отличается от оригинала.')
 let bad=items.findIndex(issues);if(bad>=0)warnings.push('Строка '+(bad+1)+' — '+issues(items[bad])+'.')
 warnings.push(...audit.errors)
 let mismatch=catalog.problems();if(mismatch)warnings.push(mismatch)
 let codes=items.flatMap((v,i)=>v.uncertain?[i+1]:[]);let order=items.some((a,i)=>a.pos&&dec(a.pos)!==i+1)
 $('checks').textContent=(!items.length&&!pages.length?'':warnings.join(' ')||audit.msg)+(order?' Проверьте порядок и нумерацию строк.':'')+(codes.length?' Сверьте коды поставщика в строках '+codes.join(', ')+'.':'')
 $('checks').className='notice '+(warnings.length||order||codes.length||audit.missing.length?'warning':'good')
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

function switchPage(step){let i=index+step;if(i<0||i>=pages.length)return;[pages[index],pages[i]]=[pages[i],pages[index]];index=i;lastTotal();render();changed()}
$('prev').onclick=()=>switchPage(-1);$('next').onclick=()=>switchPage(1)
$('remove').onclick=()=>{
 if(!confirm('Удалить лист вместе с его товарами?'))return
 let p=pages.splice(index,1)[0];if(p.url)URL.revokeObjectURL(p.url);index=Math.max(0,Math.min(index,pages.length-1));lastTotal();render();changed()
 setMsg(pages.length?'Проверьте итог на последней странице.':'Реквизиты сохранены. Для другого документа нажмите «Новый УПД».')
}
$('add').onclick=()=>{if(!page())pages.push({items:[]});page().items.push({});render();changed();$('items').querySelector('.item:last-child textarea').focus()}
auditTable();$('amount').oninput=changed
$('confirmed').onchange=check
$('reset').onclick=()=>{if(!pages.length&&!dirty||confirm('Очистить текущий документ и начать новый?')){pages.forEach(p=>p.url&&URL.revokeObjectURL(p.url));pages=[];index=0;qrDoc=null;Object.values(inputs).forEach(i=>i.value='');$('amount').value='';lastTotal();$('confirmed').checked=false;dirty=false;setMsg('');render()}}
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
   if(only||q?.only&&!words.length&&!sheet(c).locate(index>0)){
    if(!q)problem('Код УПД не распознан.');else messages.push('Номер и дата из QR. Фото кода не считается листом.')
    render();continue
   }
   fill(details.info)
   let p={url:URL.createObjectURL(file),file,key,items:[],total:'',source:rot?page().source:doc?(source.name||'PDF')+' · '+n+' / '+count:''}
   if(rot){URL.revokeObjectURL(page().url);pages[index]=p}else{index=pages.push(p)-1}
   added++;render();changed();status('Ищу таблицу')
   try{
    Object.assign(p,await readDocument(c,status,!partyReady(values()),words,index>0))
    fill(p.info)
    if(details.total){p.total=details.total;p.printedNet=details.printedNet||p.printedNet||'';p.printedTax=details.printedTax||p.printedTax||''}
   }catch(e){console.error(e);p.issue='Не удалось прочитать таблицу. Добавьте строки вручную.'}
   if(p.issue)problem('Лист '+(index+1)+'. '+p.issue)
   saveDetected(p);lastTotal();render();changed()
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

function sheetStatus(){
 const p=page(),button=$('retryRead'),box=$('readState')
 button.hidden=box.hidden=!p?.file
 if(!p?.file)return
 const n=p.items.filter(readableItem).length
 const need=!partyReady(values())
 const counts=n?'Товарных строк на листе — '+n:'Товары не прочитаны'
 box.textContent=counts+(index===0?(need?' · Проверьте реквизиты':' · Реквизиты заполнены'):'')+(n&&p.items.some(issues)?' · Проверьте строки':p.viaText?' · Сверьте строки с оригиналом':'')
 box.className='notice '+(!n||p.viaText||p.items.some(issues)||!index&&need?'warning':'good')
 button.disabled=busy
}
$('retryRead').onclick=async()=>{
 const p=page()
 if(!p?.file||busy)return
 lock(true)
 let c,alt
 try{
  const report=t=>{setMsg(t+'…');$('readState').textContent=t+'…'}
  report('Читаю сохранённый лист')
  c=await load(p.file)
  const d=values(),q=await qr(c).catch(()=>null)
  if(q&&((d.num&&q.num!==d.num)||(d.date&&q.date!==d.date)))return setMsg('Номер или дата отличаются. Проверьте, что это тот же УПД.',true)
  const sm=document.createElement('canvas'),rect=inspectFrame(c,sm).rect
  sm.width=sm.height=1
  let grid=frameGrid(c,rect,index>0)
  alt=grid?.c||c
  const result=await readDocument(alt,report,!partyReady(d),[],index>0,grid,true)
  if(q){fill(q);qrDoc=q}
  fill(result.info)
  p.info={...p.info,...result.info}
  const rows=result.items.filter(readableItem)
  let added=0
  if(rows.length&&!p.items.length){
   p.items=rows;added=rows.length;p.viaText=result.viaText;p.printedRows=rowIdentity(rows)
  }else if(rows.length===p.items.length){
   rows.forEach((v,i)=>{
    const a=p.items[i]
    if(a.pos&&v.pos&&a.pos!==v.pos)return
    if(a.code&&v.code&&a.code!==v.code)return
    if(a.name&&a.name!==v.name&&!(a.pos&&a.pos===v.pos||a.code&&a.code===v.code))return
    for(const k of ['name','code','pos','unit','okei','qty','rate','price','net','tax','sum']){
     if((a[k]??'')===''&&v[k]){a[k]=v[k];if(k==='code')a.uncertain=true}
    }
   })
  }
  for(const key of ['total','printedNet','printedTax']){
   if(!p[key]&&result[key]){p[key]=result[key];p.detectedTotals??={};p.detectedTotals[key]=result[key]}
  }
  p.issue=p.items.some(readableItem)?(p.viaText?'Проверьте строки с оригиналом.':''):result.issue
  lastTotal();render();changed()
  const n=p.items.filter(readableItem).length,missing=!partyReady(values())
  setMsg(!n?'Строки не читаются. Снимите лист ближе, чтобы были видны все колонки, или выберите исходный PDF.':(added?'Добавлено строк — '+added+'. ':'Заполненные поля сохранены. ')+(missing?'Проверьте реквизиты сторон. ':'')+'Сверьте товары и итог с оригиналом.',!n||missing||!!p.viaText)
 }catch(e){console.warn(e);setMsg('Не удалось прочитать лист повторно. Проверьте ориентацию или выберите исходный PDF.',true)}
 finally{if(alt)alt.width=alt.height=1;if(c)c.width=c.height=1;lock(false)}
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


;const scanAudio = { context: null, search: null, success: null, source: null, owner: null };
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

function inspectFrame(video,small){
 const vw=video.videoWidth||video.width,vh=video.videoHeight||video.height,scale=512/Math.max(vw,vh)
 const w=Math.round(vw*scale),h=Math.round(vh*scale)
 if(small.width!==w||small.height!==h){small.width=w;small.height=h}
 const g=small.getContext('2d',{alpha:false,willReadFrequently:true})
 g.drawImage(video,0,0,w,h)
 const rgba=g.getImageData(0,0,w,h).data
 const lum=new Uint8Array(w*h),hist=new Uint32Array(256)
 for(let i=0;i<lum.length;i++){
  const p=4*i,v=(rgba[p]+2*rgba[p+1]+rgba[p+2])>>2
  lum[i]=v;hist[v]++
 }
 let white=255,total=0
 while(white>0&&(total+=hist[white])<w*h*.17)white--
 const threshold=Math.max(50,white*.68),hor=new Uint16Array(h),vert=new Uint16Array(w)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(lum[y*w+x]>=threshold){hor[y]++;vert[x]++}
 }
 function span(profile){
  const n=profile.length,cut=.48*Math.max(...profile)
  let a=0,b=n-1
  while(a<b&&profile[a]<cut)a++
  while(b>a&&profile[b]<cut)b--
  return [a,b]
 }
 let [x0,x1]=span(vert),[y0,y1]=span(hor)
 const width=x1-x0+1,height=y1-y0+1
 const rect={x:x0/w,y:y0/h,w:width/w,h:height/h}

 let edges=0,detail=0,whiteCount=0,ink=0,rows=0,cols=0
 let vertical=new Uint16Array(w)
 const xMin=Math.max(2,x0+4),xMax=Math.min(w-2,x1-4),yMin=Math.max(2,y0+4),yMax=Math.min(h-2,y1-4)
 for(let y=yMin;y<yMax;y++){
  let peak=0
  for(let x=xMin;x<xMax;x++){
   let p=y*w+x,l=lum[p],dx=Math.max(lum[p-1],lum[p+1])-l,dy=Math.max(lum[p-w],lum[p+w])-l
   if(l>threshold)whiteCount++
   if(l<white*.62)ink++
   if(Math.max(dx,dy)>white*.10){edges++;detail+=Math.max(dx,dy)}
   if(Math.max(lum[p-2*w],lum[p+2*w])-l>white*.10)peak++
   if(Math.max(lum[p-2],lum[p+2])-l>white*.10)vertical[x]++
  }
  if(peak>width*.15)rows++
 }
 for(let x=xMin;x<xMax;x++)if(vertical[x]>height*.041)cols++
 const area=Math.max(1,(xMax-xMin)*(yMax-yMin)),contrast=detail/Math.max(1,edges)
 const signature=new Uint8Array(80*60)
 for(let j=0;j<60;j++)for(let i=0;i<80;i++){
  const x=Math.min(w-2,Math.floor(x0+(i+.5)*width/80)),y=Math.min(h-2,Math.floor(y0+(j+.5)*height/60)),p=y*w+x
  signature[j*80+i]=Math.min(255,Math.round((lum[p]+lum[p+1]+lum[p+w]+lum[p+w+1])*62/Math.max(white,1)))
 }
// At preview size, printed text moves by several pixels even in a steady hand.
 // Compare ink density in large tiles instead of requiring individual letters to stay put.
 const tiles=new Float32Array(20*16),counts=new Uint16Array(tiles.length)
 for(let y=2;y<h-2;y+=2)for(let x=2;x<w-2;x+=2){
  let j=Math.floor(y*16/h)*20+Math.floor(x*20/w)
  tiles[j]+=Math.min(1,Math.max(0,1-lum[y*w+x]/Math.max(1,white)))
  counts[j]++
 }
 for(let j=0;j<tiles.length;j++)tiles[j]/=counts[j]||1
 const density=edges/area,light=whiteCount/area
 const possible=white>=63&&light>.36&&ink/area<.58&&density>.0014&&edges>90&&(cols>=2||rows>=1||edges>420)
 const good=possible&&rect.w>=.42&&rect.h>=.18&&light>.52&&density>.0025&&contrast>white*.115
 let clue=''
 if(white<63)clue='Добавьте света или включите фонарик.'
 else if(!possible)clue='Покажите весь лист с текстом. Можно нажать «Считать сейчас».'
 else if(!good)clue='Приблизьте таблицу. Пробую считать автоматически.'
 return {rect,signature,clue,good,possible,white,rows,cols,contrast,w,h,tiles}
}
function motionBetween(a,b){
 if(!a||!b||a.w!==b.w||a.h!==b.h)return 1
 let changes=0
 for(let i=0;i<a.tiles.length;i++)changes+=Math.abs(a.tiles[i]-b.tiles[i])
 return changes/a.tiles.length
}

function signatureDistance(a,b){
 if(!a||!b||a.length!==b.length)return 1
 let changes=0
 for(let i=0;i<a.length;i++)if(Math.abs(a[i]-b[i])>30)changes++
 return changes/a.length
}
// Estimate the angle of long rules from a small luminance image, ignoring slow shading.
function ruleAngle(src){
 const w=640,h=Math.round(src.height*w/src.width),s=crop(src,0,0,src.width,src.height,w/src.width)
 const p=s.getContext('2d').getImageData(0,0,w,h).data
 s.width=s.height=1
 const pts=[]
 for(let y=3;y<h-3;y++)for(let x=10;x<w-10;x+=2){
  let j=(y*w+x)*4+1
  if(p[j]+14<Math.min(p[j-w*12],p[j+w*12])&&p[j]<=p[j-4*w]&&p[j]<p[j+4*w])pts.push(x-w/2,y)
 }
 let best=0,angle=0
 const bins=new Uint16Array(h+260)
 for(let i=-60;i<=60;i++){
  const m=Math.tan(i*Math.PI/720)
  bins.fill(0)
  for(let j=0;j<pts.length;j+=2)bins[Math.round(pts[j+1]-m*pts[j])+130]++
  let score=0
  for(let y=0;y<bins.length-1;y++){
   let n=bins[y]+bins[y+1]
   if(n>48)score+=n*n
  }
  if(score>best){best=score;angle=i/4}
 }
 return angle
}
function deskewLive(src,angle){
 const c=document.createElement('canvas'),r=-angle*Math.PI/180
 c.width=Math.round(src.width*Math.cos(r)+src.height*Math.abs(Math.sin(r)))
 c.height=Math.round(src.height*Math.cos(r)+src.width*Math.abs(Math.sin(r)))
 const g=c.getContext('2d',{willReadFrequently:true})
 g.fillStyle='#484848';g.fillRect(0,0,c.width,c.height)
 g.translate(c.width/2,c.height/2);g.rotate(r);g.drawImage(src,-src.width/2,-src.height/2)
 const sm=document.createElement('canvas')
 const {rect}=inspectFrame(c,sm)
 sm.width=sm.height=1
 if(rect.w<.48||rect.h<.2||rect.w>=.98&&rect.h>=.98)return c
 const x=Math.max(0,rect.x-.012),y=Math.max(0,rect.y-.012)
 let cut=crop(c,x*c.width,y*c.height,Math.min(1-x,rect.w+.024)*c.width,Math.min(1-y,rect.h+.024)*c.height)
 c.width=c.height=1;return cut
}
function balanceLight(src){
 // Use local paper brightness so fine lines stay visible in a shadow.
 const w=src.width,h=src.height,c=crop(src),g=c.getContext('2d',{willReadFrequently:true})
 const d=g.getImageData(0,0,w,h),a=d.data,step=Math.max(24,Math.round(w/32))
 for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){
  const right=Math.min(w,x+step),bottom=Math.min(h,y+step)
  let high=0
  for(let v=y;v<bottom;v+=3)for(let u=x;u<right;u+=3)high=Math.max(high,a[(v*w+u)*4+1])
  let k=Math.min(3.2,300/Math.max(85,high))
  for(let v=y;v<bottom;v++)for(let i=(v*w+x)*4,end=(v*w+right)*4;i<end;i+=4){
   a[i]=a[i]*k-54;a[i+1]=a[i+1]*k-54;a[i+2]=a[i+2]*k-54
  }
 }
 g.putImageData(d,0,0);return c
}
function frameGrid(original,rect,continuation){
 const x=Math.max(0,rect.x-.015),y=Math.max(0,rect.y-.016)
 const wid=Math.min(1-x,rect.w+.03),ht=Math.min(1-y,rect.h+.032)
 let work=original
 if((wid<.91||ht<.72)&&rect.w>.4&&rect.h>.16)work=crop(original,x*original.width,y*original.height,wid*original.width,ht*original.height)
 const detect=c=>{const t=sheet(c),f=t.locate(continuation);return f?{c,t,f}:null}
 let match=detect(work)
 if(match)return match
 let angle=ruleAngle(work)
 let fixed=Math.abs(angle)>=1.25?deskewLive(work,angle):work
 let lit=balanceLight(fixed)
 if(fixed!==work)fixed.width=fixed.height=1
 if(work!==original)work.width=work.height=1
 match=detect(lit)
 if(match)return match
 lit.width=lit.height=1
 if(work!==original)return detect(original)
 return null
}

function rowIdentity(items){
 return items.map(a=>[a.pos,a.code,a.name,a.qty,a.net,a.sum].map(v=>String(v||'').toLowerCase().replace(/[\s.,]/g,'')).join('|')).join('\n')
}
function sameSheet(result,p){
 if(!p.items.length||p.items.length!==result.items.length)return false
 if(rowIdentity(result.items)===(p.printedRows||rowIdentity(p.items)))return true
 let hits=0
 for(let i=0;i<result.items.length;i++){
  const a=result.items[i],b=p.items[i]
  if(a.pos&&b.pos&&a.pos!==b.pos)return false
  let commonName=a.name&&b.name&&a.name.toLowerCase().slice(0,25)===b.name.toLowerCase().slice(0,25)
  let commonCode=a.code&&a.code===b.code&&a.code!=='-'
  let commonValue=(a.sum&&a.sum===b.sum)||(a.net&&a.net===b.net)
  if((commonName||commonCode)&&commonValue)hits++
 }
 return hits===result.items.length
}

function blueFilter(a,strength){
 const b=crop(a,a.width*.1,0,a.width*.9,a.height),g=b.getContext('2d',{willReadFrequently:true})
 const img=g.getImageData(0,0,b.width,b.height),p=img.data
 for(let k=0;k<p.length;k+=4)p[k]=p[k+1]=p[k+2]=p[k+2]+strength*Math.max(0,p[k+2]-p[k])
 g.putImageData(img,0,0)
 return b
}
async function liveCheck(c,t,f,row,i,a){
 if(!issues(a))return
 const read=async(n,chars)=>{
  const raw=patch(c,t,f,row,i+n)
  const im=crop(raw,0,0,raw.width,Math.min(raw.height,f.gap*3.1+15))
  let text=await recognize(im,7,chars)
  return text.replace(/\s/g,'')
 }
 const rate=await read(8,'0123456789%')
 const tax=numberVal(await read(9,digits))
 const fresh={...a}
 if(/^\d{1,2}%?$/.test(rate))fresh.rate=rate.replace('%','')
 if(tax)fresh.tax=tax
 if(issues(fresh)){
  for(const [k,n] of [['sum',10],['net',6],['price',5],['qty',4]]){
   const value=numberVal(await read(n,digits));if(value)fresh[k]=value
   if(!issues(fresh))break
  }
 }
 if(!issues(fresh))return Object.assign(a,fresh)
 for(let field of ['rate','tax','net','sum','qty','price']){
  if(fresh[field]!==a[field]&&!issues({...a,[field]:fresh[field]})){a[field]=fresh[field];break}
 }
}
async function liveTotal(c,t,f,row,j,total,items){
 let area=patch(c,t,f,row,j+10)
 if(!items.length||items.some(x=>issues(x)))return total
 let minimum=money(items.reduce((s,v)=>s+dec(v.sum),0))
 if(total&&dec(total)>=minimum)return total
 let readings=[]
 for(let power of [4,5,3]){
  let img=blueFilter(area,power)
  for(let b of [img,clean(img)]){
   let text=await recognize(b,7,digits)
   if(!/^\d+[.,]\d\d$/.test(text))continue
   let value=numberVal(text)
   if(dec(value)>=minimum&&readings.includes(value)){
    let net=numberVal(await recognize(blueFilter(patch(c,t,f,row,j+6),2),7,digits))
    let tax=numberVal(await recognize(blueFilter(patch(c,t,f,row,j+9),2),7,digits))
    if(net&&tax&&money(dec(net)+dec(tax))===dec(value))return value
   }
   readings.push(value)
  }
 }
 return total
}

;const liveScanner=(()=>{
 const cam=$('cam'),video=$('video'),stage=$('stage'),box=$('liveBox')
 const small=document.createElement('canvas'),now=()=>performance.now()
 let current=null,sound=true
 const valid=s=>s===current&&cam.open&&!s.closed
 function say(title,hint,state='look',progress=0){
  if($('liveTitle').textContent!==title)$('liveTitle').textContent=title
  if($('liveHint').textContent!==hint)$('liveHint').textContent=hint
  cam.dataset.state=state;$('liveBar').style.width=Math.round(progress*100)+'%'
  $('camPill').textContent=({look:'Автосканирование',ready:'Лист в кадре',reading:'Кадр получен · можно опустить телефон',done:'Лист добавлен',review:'Нужна проверка',error:'Проверьте кадр',pause:'Пауза'})[state]
 }
 function count(){$('liveCount').textContent='Листов — '+pages.length+' · Строк — '+all().length}
 function fit(){
  if(!video.videoWidth||!stage.clientWidth)return
  let k=Math.min(stage.clientWidth/video.videoWidth,stage.clientHeight/video.videoHeight)
  box.style.width=Math.floor(video.videoWidth*k)+'px';box.style.height=Math.floor(video.videoHeight*k)+'px'
 }
 function bounds(rect){
  let r=rect||{x:.045,y:.06,w:.91,h:.88}
  $('sheetEdge').style.inset=[r.y,1-r.x-r.w,1-r.y-r.h,r.x].map(v=>Math.max(1.3,100*v).toFixed(1)+'%').join(' ')
 }
 function controls(s){
  const disabled=!valid(s)||!s.active||s.reading
  $('pauseLive').disabled=disabled
  $('pauseLive').textContent=s.paused?'Продолжить':'Пауза'
  $('snap').disabled=disabled||s.paused
  $('again').hidden=!s.warning||pages.length<=s.initial||disabled||s.paused
  $('again').textContent='Переснять лист '+pages.length
  $('cancel').textContent=s.reading?'Завершить':'Готово'
 }
 function stop(s){
  clearTimeout(s.timer);clearTimeout(s.mark);clearTimeout(s.wait)
  s.feed?.getTracks().forEach(t=>t.stop())
  if(video.srcObject===s.feed){video.pause();video.srcObject=null}
  s.feed=null;s.active=false
 }
 function finish(s){
  if(current!==s)return
  current=null;document.body.classList.remove('streaming');small.width=1;small.height=1
  lock(false);render()
  const n=pages.length-s.initial
  if(n>0&&pages.slice(s.initial).some(p=>!p.items.some(readableItem)))setMsg('На одном из листов не прочитаны товары. Выберите его и нажмите «Распознать ещё раз».',true)
  else if(n>0)setMsg('Добавлено листов — '+n+'. Сверьте строки, реквизиты и итог с оригиналом.'+(s.notice?' '+s.notice:''),!!s.notice)
  else if(s.notice)setMsg(s.notice,true)
 }
 function close(){
  let s=current;if(!s||s.closed)return
  s.closed=true;stop(s)
  if(cam.open)cam.close()
  if(s.reading)setMsg('Завершаю распознавание последнего листа…')
  else finish(s)
 }
 function error(s,title,hint){
  if(!valid(s))return
  stop(s);s.notice=hint;controls(s)
  $('nativeShot').hidden=false;$('torch').hidden=true;$('again').hidden=true
  $('pauseLive').hidden=true;$('snap').hidden=true
  say(title,hint,'error')
 }
 function schedule(s,delay=160){
  clearTimeout(s.timer)
  if(valid(s)&&s.active&&!s.paused&&!s.reading)s.timer=setTimeout(()=>tick(s),delay)
 }
 function tick(s){
  if(!valid(s)||s.paused||s.reading||!s.active)return
  if(!video.videoWidth||video.readyState<2||video.paused){
   if(now()-s.lastVideo>5000)return error(s,'Камера остановлена','Откройте сканер снова или выберите готовое фото.')
   schedule(s);return
  }
  try{
   s.lastVideo=now();fit()
let sample=inspectFrame(video,small),delta=motionBetween(sample,s.last),drift=motionBetween(sample,s.first)
   s.last=sample;bounds(sample.possible?sample.rect:null)
   if(s.hold){
    const different=signatureDistance(sample.signature,s.hold.signature)
    const shifted=motionBetween(sample,s.hold)
    if(!sample.possible||delta>.063)s.moved=true
    if(!sample.possible)s.lost++
    else s.lost=0
    if(s.lost>=2)s.away=true
    const changedSheet=(s.away&&different>.0003)||(s.moved&&different>.008)||shifted>.061&&different>.02
    const retry=s.retry===1&&now()>s.unlock+1300
    if(sample.possible&&now()>s.unlock&&(changedSheet||retry)){
     s.hold=null;s.first=null;s.stable=0;s.since=0
     if(changedSheet)s.retry=0
    }else{
     if(now()>s.unlock&&!s.blocked)say('Переверните страницу','Если сканирование не началось, нажмите «Считать сейчас».',s.warning?'review':'done',1)
     schedule(s,150);return
    }
   }
   if(!sample.possible){
    s.first=null;s.stable=0
    if(!s.seen||now()-s.seen>400)s.since=0
    say('Наведите на весь лист',sample.clue);schedule(s);return
   }
   const ts=now()
   s.seen=ts
   if(!s.since||s.first&&s.first.w!==sample.w)s.since=ts
   if(!s.first||delta>.052||drift>.078||sample.w!==s.first.w){
    s.first=sample;s.stable=ts;s.samples=0
   }
   s.samples++
   const fast=(ts-s.stable)/(sample.good?520:950)
   const fallback=(ts-s.since)/1600
   const progress=Math.min(1,Math.max(fast,fallback))
   if(progress>=1&&(s.samples>=3||fallback>=1)){capture(s,false);return}
   say('Лист в кадре',sample.clue||'Считываю автоматически. Держите лист в рамке.','ready',Math.max(.06,progress))
   schedule(s,110)

  }catch(e){console.warn(e);error(s,'Нет видеокадра','Проверьте доступ к камере или выберите фото.')}
 }
 function waitFlip(s,sample,blocked=false){
  s.hold=sample;s.moved=false;s.away=false;s.lost=0;s.first=null;s.stable=0;s.since=0;s.blocked=blocked
  s.unlock=now()+(blocked?500:1150);s.last=sample
 }
 function flag(s,title,hint){
  s.notice=hint;$('liveSum').textContent=''
  if(valid(s))say(title,hint,'error')
 }
 async function capture(s,manual,replace=false){
  if(!valid(s)||s.reading||s.paused||!s.active||!video.videoWidth)return
  clearTimeout(s.timer);s.reading=true;controls(s)
  let original,c
  const report=t=>{
   if(valid(s))say(t,'Кадр уже получен. Телефон можно опустить.','reading')
   else setMsg(t+'…')
  }
  try{
   let sample=inspectFrame(video,small)
   const prev=replace?pages.at(-1):null,continuation=pages.length>(replace?1:0)
   if(manual&&sample.white<35){flag(s,'Темно','Дайте камере сфокусироваться и добавьте света.');return}
   original=crop(video,0,0,video.videoWidth,video.videoHeight,Math.min(1,2880/Math.max(video.videoWidth,video.videoHeight)))
   waitFlip(s,sample,true)
   const still=$('still')
   still.width=small.width;still.height=small.height
   still.getContext('2d').drawImage(original,0,0,still.width,still.height)
   still.hidden=false
   $('liveSum').textContent=''
   report('Проверяю границы таблицы')
   await new Promise(resolve=>setTimeout(resolve,35))
   let grid=frameGrid(original,sample.rect,continuation)
   c=grid?.c||original
   report('Читаю QR и реквизиты')
   let q=await qr(c).catch(()=>null)
   if(q&&((inputs.num.value.trim()&&inputs.num.value.trim()!==q.num)||(inputs.date.value.trim()&&inputs.date.value.trim()!==q.date))){
    flag(s,'Другой УПД','Номер или дата отличаются. Завершите текущий документ и откройте новый.');return
   }
   if(q?.only&&!grid){
    s.retry=0;fill(q);qrDoc=q;changed()
    flag(s,'QR прочитан','Получены номер и дата. Теперь покажите лист целиком.');return
   }
   if(!grid&&!manual&&!q&&!sample.good){
    s.retry=(s.retry||0)+1;s.unlock=now()+500
    flag(s,'Таблица не найдена','Приблизьте таблицу или нажмите «Считать сейчас» для чтения текста.');return
   }
   let result=await readDocument(c,report,!partyReady(values())||replace&&!continuation,[],continuation,grid)
   let usable=result.items.some(readableItem)
   if(replace&&(!usable||result.items.length<prev.items.length||result.items.filter(a=>issues(a)).length>prev.items.filter(a=>issues(a)).length)){
    flag(s,'Сохранён прежний лист','Новый кадр читается хуже. Поднесите телефон ближе.');return
   }
   if(!usable&&!manual&&!q&&!result.info.seller&&!result.info.inn){
    s.retry=(s.retry||0)+1;s.unlock=now()+500;flag(s,'Не удалось прочитать товары','Покажите таблицу крупнее. Для ручной проверки нажмите «Считать сейчас».');return
   }
   s.retry=0
   const repeat=pages.findIndex(p=>p!==prev&&sameSheet(result,p))
   if(repeat>=0&&(replace||!manual||!valid(s)||!confirm('Товары совпадают с листом '+(repeat+1)+'. Добавить ещё один такой лист?'))){
    flag(s,'Лист уже считан','Повтор пропущен. Переверните страницу или нажмите «Готово».');return
   }
   let file=await jpeg(c)
   let key=crypto.subtle?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))).join('.'):'live-'+Date.now()
   if(!manual&&pages.some(p=>p.key===key)){flag(s,'Повтор пропущен','Покажите следующий лист.');return}
   let p={...result,file,url:URL.createObjectURL(file),key,printedRows:rowIdentity(result.items),source:'Камера · '+c.width+' × '+c.height}
   p.before=prev?.before||values()
   if(replace){
    for(let [k,v] of Object.entries(result.info))if(inputs[k]&&!p.before[k]&&v)inputs[k].value=v
    URL.revokeObjectURL(prev.url);index=pages.length-1;pages[index]=p
   }else index=pages.push(p)-1
   if(q){fill(q);qrDoc=q}
   fill(result.info);saveDetected(p);lastTotal();render();changed();count()
   const balance=liveBalance()
   $('liveSum').textContent=balance.text;$('liveSum').classList.toggle('warnSum',balance.warning)
   const bad=result.items.filter(a=>issues(a)).length
   const missing=!partyReady(values())
   s.warning=!usable||balance.warning||!!bad||missing||!!result.viaText
   s.notice=!usable?'Товары не прочитаны. Нажмите «Переснять лист» или после «Готово» выберите «Распознать ещё раз».':bad?'Проверьте строки.':balance.warning?'Проверьте итоги.':missing?'Проверьте реквизиты сторон.':result.viaText?'Строки прочитаны по тексту. Сверьте с оригиналом.':''
   if(!usable)$('liveSum').textContent=''
   waitFlip(s,sample,!usable)
   if(valid(s)){
    say(!usable?'На листе нет распознанных товаров':'Лист '+pages.length+(replace?' обновлён':' добавлен'), (usable?'Строк — '+p.items.length+'. ':'')+(s.notice||'Можно перевернуть страницу.'),!usable?'error':s.warning?'review':'done',1)
    if(usable){
     $('scanMark').hidden=false
     clearTimeout(s.mark);s.mark=setTimeout(()=>$('scanMark').hidden=true,780)
     if(sound){prepareScanAudio();playScanAudio(scanAudio.success,false)}
    }
   }
  }catch(e){
   console.warn(e)
   flag(s,'Ошибка распознавания','Проверьте освещение, попробуйте ещё раз или загрузите фото.')
  }finally{
   for(let a of [original,c])if(a){a.width=1;a.height=1}
   $('still').hidden=true;s.reading=false;s.lastVideo=now()
   if(s.closed)finish(s)
   else if(valid(s)){controls(s);schedule(s)}
  }
 }
 async function open(){
  if(busy||current)return
  const s=current={initial:pages.length,active:false,closed:false,paused:false,reading:false}
  if(sound)prepareScanAudio()
  lock(true);count();bounds();controls(s);$('liveSum').textContent=''
  $('scanMark').hidden=true;$('nativeShot').hidden=true;$('torch').hidden=true;$('torch').setAttribute('aria-pressed','false')
  $('pauseLive').hidden=false;$('snap').hidden=false
  say('Запускаю камеру…','Разрешите доступ к задней камере.')
  document.body.classList.add('streaming');cam.showModal()
  if(!navigator.mediaDevices?.getUserMedia)return error(s,'Камера недоступна','Откройте сайт в Safari по HTTPS или загрузите фото.')
  try{
   let feed
   try{feed=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:3840},height:{ideal:2880},aspectRatio:{ideal:4/3},frameRate:{ideal:24}}})}
   catch(e){if(!valid(s)||!['OverconstrainedError','TypeError'].includes(e.name))throw e;feed=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'environment'}})}
   if(!valid(s)){feed.getTracks().forEach(t=>t.stop());return}
   s.feed=feed
   const track=feed.getVideoTracks()[0]
   track.onended=()=>{if(valid(s)&&s.feed===feed)error(s,'Камера отключена','Откройте сканер снова.')}
   video.muted=true;video.playsInline=true;video.srcObject=feed
   s.wait=setTimeout(()=>{if(valid(s)&&!s.active)error(s,'Видео не запустилось','Проверьте разрешение камеры в Safari и откройте сканер снова.')},10000)
   await video.play()
   if(!valid(s)||s.feed!==feed)return
   clearTimeout(s.wait);fit();s.active=true;s.lastVideo=now()
   let caps={}
   try{caps=track.getCapabilities?.()||{}}catch{}
   $('torch').hidden=!caps.torch
   if(caps.focusMode?.includes('continuous'))track.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{})
   controls(s);say('Наведите на весь лист','Для широкого УПД держите телефон горизонтально.')
   schedule(s,160)
   getOcr().catch(()=>{})
  }catch(e){error(s,'Камера недоступна',e.name==='NotAllowedError'?'Разрешите доступ к камере в настройках Safari или выберите фото.':'Проверьте, свободна ли камера, или загрузите фото.')}
 }
 $('camera').onclick=open
 $('cancel').onclick=close
 cam.oncancel=e=>{e.preventDefault();close()}
 cam.onclose=()=>{if(!cam.open)close()}
 $('again').onclick=()=>{
  const s=current
  if(s&&s.warning&&pages.length>s.initial)capture(s,true,true)
 }
 $('snap').onclick=()=>{if(current)capture(current,true)}
 $('nativeShot').onclick=()=>{close();$('capture').click()}
 $('beep').onclick=()=>{
  sound=!sound;$('beep').setAttribute('aria-pressed',String(sound))
  if(sound){prepareScanAudio();playScanAudio(scanAudio.success,false)}
 }
 $('pauseLive').onclick=()=>{
  const s=current;if(!s||s.reading)return
  s.paused=!s.paused;s.first=null;s.since=0;controls(s)
  if(s.paused){clearTimeout(s.timer);say('Сканирование приостановлено','Камера включена. Листы не добавляются.','pause')}
  else{s.hold=null;s.lastVideo=now();schedule(s,0)}
 }
 $('torch').onclick=async()=>{
  const s=current,track=s?.feed?.getVideoTracks()[0],b=$('torch')
  if(!track)return
  const active=b.getAttribute('aria-pressed')!=='true'
  b.disabled=true
  try{await track.applyConstraints({advanced:[{torch:active}]});if(valid(s))b.setAttribute('aria-pressed',String(active))}
  catch{if(valid(s))b.hidden=true}
  finally{b.disabled=false}
 }
 video.addEventListener('resize',fit)
 window.addEventListener('resize',fit)
 window.addEventListener('pagehide',close)
 document.addEventListener('visibilitychange',()=>{if(document.hidden)close()})
 return {close}
})()

;render();catalog.start()