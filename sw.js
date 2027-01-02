// うずまきドリル：オフラインでも あそべるように する
const V='pittari-0fb039d493',FONT='pittari-font',FILES=["./", "strokes.js", "uzukuma.png", "flags.webp", "icon.png", "icon-192.png", "icon-512.png", "icon-maskable.png", "manifest.webmanifest", "oya.html", "oya.webmanifest", "qr.js", "hogosha.html"];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>Promise.all(FILES.map(f=>fetch(f,{cache:'reload'}).then(r=>{if(!r.ok)throw new Error(f);return c.put(f,r)})))).then(()=>self.skipWaiting())));
// おなじ サイトの ほかの ゲームの ものは さわらない
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('pittari-')&&n!==V&&n!==FONT).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET')return;const u=new URL(q.url);
 if(/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)){e.respondWith(caches.open(FONT).then(async c=>{const m=await c.match(q.url);if(m)return m;const r=await fetch(q.url,{mode:'cors',credentials:'omit'});if(r.ok)c.put(q.url,r.clone());return r}).catch(()=>fetch(q)));return}
 if(u.origin!==location.origin||!u.pathname.startsWith(new URL('./',location).pathname))return;
 // 新しいものを 先に さがし、3秒 まっても だめなら ほぞんした ものを つかう
 e.respondWith((async()=>{const c=await caches.open(V),top=q.mode==='navigate'&&/\/(index\.html)?$/.test(u.pathname),old=await c.match(top?'./':q,{ignoreSearch:true}),net=fetch(q.mode==='navigate'?q.url:q,{cache:'no-cache'});
  if(!old)return net;net.catch(()=>{});return Promise.race([net.then(r=>r.ok?r:old,()=>old),new Promise(f=>setTimeout(()=>f(old),3000))])})())});
// 保護者の スマホへの お知らせ
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch(x){}e.waitUntil(self.registration.showNotification(String(d.t||'うずまきドリル'),{body:String(d.b||'学習の記録が届きました。'),icon:'icon-192.png',tag:String(d.g||'uz'),renotify:true,lang:'ja'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{const l=await self.clients.matchAll({type:'window',includeUncontrolled:true}),c=l.find(x=>new URL(x.url).pathname.endsWith('/oya.html'));return c?c.focus():self.clients.openWindow('oya.html')})())});
