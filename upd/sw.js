const key='upd-scanner-7e07c779f52c',files=["app.webmanifest","icon-192.png","icon-512.png","qr.wasm","core.js","ocr-worker.js","eng.traineddata.gz","rus.traineddata.gz","jbig2.wasm","openjpeg.wasm","qcms_bg.wasm","pdf.js","pdf.worker.js","qr-reader.js","zxing.js","tesseract.js","exceljs.js","index.html","scanner.js"]
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const cache=await caches.open(key)
 await cache.addAll(files.map(n=>new Request(new URL(n,self.registration.scope),{cache:'reload'})))
 await self.skipWaiting()
})()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 await self.clients.claim()
 for(const n of await caches.keys())if(n.startsWith('upd-scanner-')&&n!==key)await caches.delete(n)
})()))
self.addEventListener('message',e=>{if(e.data==='check')e.waitUntil((async()=>{
 const c=await caches.open(key);if((await c.keys()).length===files.length)e.ports[0]?.postMessage('ready')
})())})
self.addEventListener('fetch',e=>{
 const r=e.request
 if(r.method!=='GET'||!r.url.startsWith(self.registration.scope))return
 e.respondWith((async()=>{
 const c=await caches.open(key)
 return await c.match(r.mode==='navigate'?'index.html':r,{ignoreSearch:true})||fetch(r)
 })())
})
