// Cache only our static shell; never cache API responses or other products.
const PREFIX="meeting-notes-96-";
const CACHE=PREFIX+"v7";
const SHELL=["./","index.html","privacy.html","styles.css","app.js","vault.mjs",
  "config.mjs","transcribe.mjs","shared-96-auth.mjs","auth96.mjs","sealed96.mjs",
  "vault-link.mjs","autosave.mjs","help.html","manifest.webmanifest","icon.svg"];
const urls=new Set(SHELL.map(p=>new URL(p,self.registration.scope).pathname));
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
  const url=new URL(e.request.url);
  if(e.request.method!=="GET"||url.origin!==self.location.origin||!urls.has(url.pathname))return;
  // Page asset ?v= suffix may use the same cached shell only when offline.
  e.respondWith(fetch(e.request).then(async res=>{
    if(res.ok&&res.type==="basic"&&!res.redirected){
      const copy=res.clone(); const cache=await caches.open(CACHE);
      await cache.put(e.request,copy);
    }
    return res;
  }).catch(async()=>{
    const cache=await caches.open(CACHE);
    return await cache.match(e.request)||await cache.match(url.origin+url.pathname)||Response.error();
  }));
});
