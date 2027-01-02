/* 금연노트 서비스워커 — 오프라인에서도 열리도록 캐시 */
const CACHE="smokefree-v41";   // v41: 웹 잠시 닫음 (closed.js · closed.html, 2027-01-02) · v40: 기록 지우기 되돌리기 · 꼭 고를 칸 안내 (UX 리서치 2026-12-30) · v39: dualwear.js (시계와 링을 함께 찰 때) · v38: visitreport.js (진료·약국 상담용 요약) · 링·밴드 공개 연구 세 줄 · v37: wearables.js (링·밴드 목록 · 블루투스 심박) · v36: trend.js (통계 4주·심박 그래프) · v35: wristgesture.js 두 방향(시계를 찬 방향) · v34: wristgesture.js · watchsense.js (시계 물음) · v33: healthqr.js (건강검진 QR 1단계) · v32: research.js 사진(labPhotos · 기본 꺼짐) · v31: today.js (오늘 한눈에 · 이 폰에서 되는 것) · v30: research.js 에 auto_record 칸 (코드북 3) · v29: research.js 가 IRB 번호 없이는 켜지지 않게 바뀜 (옛 사본이 오프라인에 남지 않게) · v28: 상담자 화면 pro/ 그래프 (#83)
const ASSETS=["closed.html","closed.js","index.html","SmokeFree_app.html","manifest.webmanifest","icon-192.png","icon-512.png","icon-512-maskable.png","apple-touch-icon.png","favicon-32.png","vendor/qrcodejs-1.0.0.min.js","research-config.js","research.js","iqos-ble.js","coach.js","today.js","healthqr.js","wristgesture.js","watchsense.js","trend.js","wearables.js","visitreport.js","dualwear.js"];

const own=(req)=>caches.open(CACHE).then(c=>c.match(req));   // 같은 주소의 다른 앱 캐시는 읽지 않는다
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS).then(()=>c.add("pro/index.html").catch(()=>{}))).then(()=>self.skipWaiting())  /* 상담자 화면은 안드로이드 앱 묶음에 없어서 못 받아도 설치는 계속 */);});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith("smokefree-")&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});

self.addEventListener("fetch",e=>{
  const req=e.request; if(req.method!=="GET")return;
  const u=new URL(req.url);
  if(/\/wear\/signkey\.(html|js)$/.test(u.pathname)) return; // 서명 열쇠 화면: 늘 서버의 지금 판만 (옛 사본을 쓰지 않음 · Sourcery #170)
  if(u.origin!==self.location.origin){ e.respondWith(fetch(req).catch(()=>own(req))); return; } // 글꼴 등 외부: 네트워크 우선
  // HTML: 네트워크 우선(항상 최신), 오프라인 시 캐시
  if(req.mode==="navigate"){
    e.respondWith(fetch(req).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(req,c)).catch(()=>{});return r;}).catch(()=>own(req).then(h=>h||own("SmokeFree_app.html"))));
    return;
  }
  // 화면이 부르는 코드(research.js · coach.js · iqos-ble.js): **네트워크 우선 + 매번 서버에 최신 여부 확인**, 오프라인일 때만 캐시 (캐시 우선이면 옛 코드가 새 화면과 섞임 —
  // 새 화면이 옛 coach.js 의 없는 함수를 불러 통계가 통째로 안 그려진 적이 있음, Codex #80 P1).
  if(/\/(closed|research|coach|iqos-ble|today|healthqr|wristgesture|watchsense|trend|wearables|visitreport|dualwear)\.js$/.test(u.pathname)){
    // 서버가 오류(404·500)로 답하면 그 응답을 캐시에 넣지 않고, 캐시에 있는 좋은 사본을 씁니다 (#113 리뷰)
    e.respondWith(fetch(req,{cache:"no-cache"}).then(r=>{ if(!r.ok) return own(req).then(h=>h||r); const c=r.clone();caches.open(CACHE).then(x=>x.put(req,c)).catch(()=>{});return r;}).catch(()=>own(req)));
    return;
  }
  // 연구 설정(research-config.js)은 비상 차단 스위치(enabled:false)라 **캐시를 절대 대신 쓰지 않습니다.**
  // 서버에서 못 받거나(오프라인 · 오류 응답) 하면 꺼진 설정을 돌려줘, 옛 enabled:true 로 업로드가 나가지 않게 합니다 (Codex 5차 P1).
  if(/\/research-config\.js$/.test(u.pathname)){
    const off=()=>new Response('window.SF_RESEARCH_CONFIG={enabled:false,clientId:"",consentVersion:"",consentText:"",irb:""};',{status:200,headers:{"Content-Type":"text/javascript; charset=utf-8","Cache-Control":"no-store"}});
    e.respondWith(fetch(req,{cache:"no-store"}).then(r=>r&&r.ok?r:off()).catch(off));
    return;
  }
  // 그 외 정적 자산: 캐시 우선
  e.respondWith(own(req).then(h=>h||fetch(req).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(req,c)).catch(()=>{});return r;})));
});

// 알림 단추 — 「기록하기」는 기록 탭으로, 그 밖은 닫기만
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  if(e.action==="ok") return;
  const url=(e.notification.data&&e.notification.data.url)||"./SmokeFree_app.html?tab=log";
  e.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const c of list){ if("focus" in c){ c.navigate(url); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
