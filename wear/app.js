/* 내 시계 기록 화면 — docs/WEAR-CLOUD.md
   읽기·지우기·연결 허락은 로그인한 본인(행 단위 권한)만, 올리기는 1시간짜리 기기 토큰으로. 아래 키는 누구에게나 공개되는 접속용 키라 이것만으로는 아무 기록도 못 봅니다. */
(() => {
  "use strict";
  const URL_ = "https://xaclqvveppvccdpebzsz.supabase.co", KEY = "sb_publishable_i0msp00o_4-JOBp9JjZLww_VExbio2b";
  const $ = id => document.getElementById(id);
  const sb = window.supabase.createClient(URL_, KEY, { auth: { storageKey: "wear-auth", flowType: "pkce", detectSessionInUrl: true } });   // 같은 주소의 다른 앱 로그인과 섞이지 않게 따로 둡니다
  const H = 3600e3, RANGES = [["1시간", H], ["6시간", 6 * H], ["24시간", 24 * H], ["7일", 168 * H], ["30일", 720 * H]];
  let span = 24 * H, end = null /* null = 지금까지 */, cells = [], stepMs = 6e4, view = [0, 0], first = null, last = null, loadNo = 0, phone = [], sig = [], sigMs = 6e4;
  const isPhone = !!navigator.userAgentData?.mobile && navigator.userAgentData.platform === "Android" && !!navigator.getBattery;

  const fmt = (t, o) => new Intl.DateTimeFormat("ko-KR", { hourCycle: "h23", ...o }).format(t);
  const hm = t => fmt(t, { hour: "2-digit", minute: "2-digit" });
  const full = t => fmt(t, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? "방금" : m < 60 ? m + "분 전" : m < 1440 ? Math.floor(m / 60) + "시간 전" : Math.floor(m / 1440) + "일 전"; };
  const num = (v, d = 0) => v == null ? "–" : Number(v).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const say = t => { $("msg").textContent = t; };
  async function rpc(fn, args) { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; }

  /* ── 그림 ── */
  const NS = "http://www.w3.org/2000/svg";
  const el = (n, a, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; };
  function nice(lo, hi, n) { const r = Math.max(hi - lo, 1e-6) / n, p = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 5, 10].map(x => x * p).find(x => x >= r); return { lo: Math.floor(lo / s) * s, hi: Math.ceil(hi / s) * s, s }; }
  function draw(box, o, rows = cells, step = stepMs) {
    box.replaceChildren();
    const pts = rows.map(c => ({ t: c[0], v: c[o.v], lo: o.lo && c[o.lo], hi: o.hi && c[o.hi] })).filter(p => p.v != null);
    if (!pts.length) { const p = document.createElement("p"); p.textContent = "이 기간에는 기록이 없어요."; box.append(p); return; }
    const W = Math.max(280, box.clientWidth), HT = 190, R = 8, T = 10, B = 24;
    const lo = Math.min(...pts.map(p => p.lo ?? p.v)), hi = Math.max(...pts.map(p => p.hi ?? p.v));
    const y0 = nice(o.zero ? 0 : lo, Math.max(hi, (o.zero ? 0 : lo) + 1), 4), L = Math.max(40, 12 + 7 * Math.max(...[y0.lo, y0.hi].map(v => num(v).length))), X = t => L + (t - view[0]) / (view[1] - view[0]) * (W - L - R), Y = v => T + (y0.hi - v) / (y0.hi - y0.lo) * (HT - T - B);
    const svg = el("svg", { viewBox: `0 0 ${W} ${HT}`, role: "img", tabindex: 0, "aria-label": `${o.name}: 평균 ${num(pts.reduce((a, p) => a + p.v, 0) / pts.length, o.d)}, 가장 낮음 ${num(lo, o.d)}, 가장 높음 ${num(hi, o.d)}. 값은 아래 표에도 있어요.` }, box);
    for (let v = y0.lo; v <= y0.hi + 1e-9; v += y0.s) { el("line", { class: "grid", x1: L, x2: W - R, y1: Y(v), y2: Y(v) }, svg); el("text", { x: L - 8, y: Y(v) + 4, "text-anchor": "end" }, svg).textContent = num(v, y0.s < 1 ? 1 : 0); }
    const most = Math.max(2, Math.floor((W - L - R) / 76)), days = span > 24 * H, ts = [H / 6, H / 2, H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H, 48 * H, 120 * H, 240 * H].find(s => span / s <= most) || 240 * H, off = new Date(view[0]).getTimezoneOffset() * 6e4;
    for (let t = Math.ceil((view[0] - off) / ts) * ts + off; t <= view[1]; t += ts) { const x = X(t); if (x < L + 14 || x > W - R - 14) continue; el("text", { x, y: HT - 6, "text-anchor": "middle" }, svg).textContent = days ? fmt(t, { month: "numeric", day: "numeric" }) : hm(t); }
    const runs = []; pts.forEach((p, i) => { if (!i || p.t - pts[i - 1].t > step * 2.5) runs.push([]); runs[runs.length - 1].push(p); });   // 기록이 빈 곳은 잇지 않음
    for (const r of runs) {
      const P = (k, a) => a.map(p => `${X(p.t).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");
      if (o.hi && r.length > 1) el("polygon", { points: P("hi", r) + " " + P("lo", [...r].reverse()), fill: o.color, opacity: .22 }, svg);
      if (r.length > 1) el("polyline", { points: P("v", r), fill: "none", stroke: o.color, "stroke-width": 2, "stroke-linejoin": "round" }, svg); else el("circle", { cx: X(r[0].t), cy: Y(r[0].v), r: 2.5, fill: o.color }, svg);
    }
    const hair = el("line", { y1: T, y2: HT - B, stroke: "#8A93A5", visibility: "hidden" }, svg), dot = el("circle", { r: 4, fill: o.color, stroke: "#0E1116", "stroke-width": 2, visibility: "hidden" }, svg);
    const tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; box.append(tip); let at = pts.length - 1;
    const show = i => { at = i; const p = pts[i], x = X(p.t); hair.setAttribute("x1", x); hair.setAttribute("x2", x); dot.setAttribute("cx", x); dot.setAttribute("cy", Y(p.v)); hair.setAttribute("visibility", "visible"); dot.setAttribute("visibility", "visible");
      tip.replaceChildren(); const b = document.createElement("b"); b.textContent = num(p.v, o.d) + " " + o.unit; tip.append(b, ` ${p.hi != null ? `(${num(p.lo)}~${num(p.hi)}) ` : ""}· ${full(p.t)}`); tip.hidden = false;
      const s = box.clientWidth / W; tip.style.left = Math.max(0, Math.min(box.clientWidth - tip.offsetWidth, x * s - tip.offsetWidth / 2)) + "px"; };
    const hide = () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
    const near = e => { const b = svg.getBoundingClientRect(), t = view[0] + ((e.clientX - b.left) / b.width * W - L) / (W - L - R) * (view[1] - view[0]); let a = 0, z = pts.length - 1; while (a < z) { const m = (a + z) >> 1; if (pts[m].t < t) a = m + 1; else z = m; } return a && t - pts[a - 1].t < pts[a].t - t ? a - 1 : a; };
    svg.addEventListener("pointermove", e => show(near(e))); svg.addEventListener("pointerdown", e => show(near(e))); svg.addEventListener("pointerleave", hide); svg.addEventListener("blur", hide); svg.addEventListener("focus", () => show(at));
    svg.addEventListener("keydown", e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(Math.max(0, Math.min(pts.length - 1, at + d))); } });
  }
  function drawAll() {
    draw($("pHr"), { name: "맥박", v: 6, lo: 7, hi: 8, color: "#3D8BE0", unit: "번/분", d: 0 });
    draw($("pMv"), { name: "손 움직임", v: 2, color: "#B5364A", unit: "m/s²", d: 2, zero: true });
    $("phone").hidden = !phone.length && !isPhone;
    if (phone.length) draw($("pBt"), { name: "휴대폰 배터리", v: 1, color: "#3D8BE0", unit: "%", d: 0, zero: true }, phone, 6e5); else $("pBt").replaceChildren();
    $("sig").hidden = !sig.length; if (!sig.length) return;
    draw($("pWf"), { name: "와이파이 신호 세기", v: 1, color: "#3D8BE0", unit: "dBm", d: 0 }, sig, sigMs);
    draw($("pCe"), { name: "통신사 신호 세기", v: 3, color: "#3D8BE0", unit: "dBm", d: 0 }, sig, sigMs);
    draw($("pMa"), { name: "배터리 전류", v: 7, color: "#B5364A", unit: "mA", d: 0 }, sig, sigMs);
    const s = sig[sig.length - 1]; $("sgNow").textContent = [s[1] != null && `와이파이 ${num(s[1])}dBm${s[2] ? ` · ${num(s[2])}Mbps` : ""}`, s[3] != null && `${s[4] === 5 ? "5G" : "LTE"} ${num(s[3])}dBm`, s[5] != null && `블루투스 ${!s[5] ? "꺼짐" : s[6] ? "연결됨" : "켜짐"}`, s[7] != null && `전류 ${num(s[7])}mA`, s[8] != null && `${num(s[8] / 1000, 2)}V`, s[9] != null && `${num(s[9], 1)}°C`, ago(s[0])].filter(Boolean).join(" · ");
  }
  function table() {
    const every = Math.max(1, Math.ceil(cells.length / 300)), f = document.createDocumentFragment();
    for (let i = cells.length - 1; i >= 0; i -= every) { const c = cells[i], tr = document.createElement("tr"); for (const x of [full(c[0]), num(c[6]), c[7] == null ? "–" : `${c[7]}~${c[8]}`, num(c[2], 2), c[3] == null ? "–" : num(c[3]) + "°"]) { const td = document.createElement("td"); td.textContent = x; tr.append(td); } f.append(tr); }
    $("tb").replaceChildren(f);
  }

  /* ── 불러오기 ── */
  const iso = t => new Date(t).toISOString();
  async function load() {
    const no = ++loadNo, to = end ?? Date.now(), from = to - span; $("pHr").style.opacity = $("pMv").style.opacity = .5;
    try {
      const want = [10, 30, 60, 120, 300, 600, 900, 1800, 3600].find(s => span / 1000 / s <= 750);
      const [rows, st, tail, ph, sg] = await Promise.all([rpc("wear_read", { p_from: iso(from), p_to: iso(to), p_step: want }), rpc("wear_status"), rpc("wear_read", { p_from: iso(Date.now() - 24 * H), p_to: iso(Date.now() + 6e5), p_step: 60 }), rpc("wear_phone_read", { p_from: iso(from), p_to: iso(to) }), rpc("wear_signal_read", { p_from: iso(from), p_to: iso(to), p_step: Math.max(60, want) }).catch(() => [])]);   // 신호 표가 아직 없어도 시계 기록은 보이게
      if (no !== loadNo) return;
      cells = rows; phone = ph; sig = sg; sigMs = Math.max(60, want) * 1000; stepMs = want * 1000; view = [from, to]; first = st.first && Date.parse(st.first); last = st.last && Date.parse(st.last);
      const hr = [...tail].reverse().find(c => c[6] != null);
      $("tHr").textContent = hr ? num(hr[6]) : "–"; $("tHrAt").textContent = hr ? `번/분 · ${ago(hr[0])}` : "지난 24시간에는 없어요";
      $("tLast").textContent = last ? ago(last) : "–"; $("tLastAt").textContent = last ? full(last) : "아직 없어요";
      $("tRows").textContent = num(st.rows * 10 / 3600, 1) + "시간"; $("tSince").textContent = first ? fmt(first, { year: "numeric", month: "numeric", day: "numeric" }) + "부터" : "";
      $("span").textContent = `${full(from)} ~ ${full(to)} · ${want < 60 ? want + "초" : want < 3600 ? want / 60 + "분" : "1시간"} 단위`;
      $("next").disabled = end == null; drawAll(); table(); phoneText(); devices(st.devices); say("");
    } catch (e) { if (no === loadNo) say("불러오지 못했어요. 인터넷을 확인하고 새로고침해 주세요."); console.warn(e?.code || e?.message); }
    finally { $("pHr").style.opacity = $("pMv").style.opacity = 1; }
  }
  function devices(list) {
    const on = list.filter(d => !d.temp && !d.revoked);
    $("devs").replaceChildren(...on.map(d => { const r = document.createElement("div"); r.className = "dev"; const t = document.createElement("span"); t.textContent = `${d.label} · ${d.seen ? "마지막 보냄 " + ago(Date.parse(d.seen)) : "아직 보낸 기록 없음"}`;
      const b = document.createElement("button"); b.textContent = "끊기"; b.setAttribute("aria-label", d.label + " 끊기"); b.onclick = async () => { b.disabled = true; try { await rpc("wear_device_revoke", { p_id: d.id }); say("끊었어요. 이 기기는 더 이상 기록을 올리지 못해요. 모은 기록은 그대로 있어요."); load(); } catch { b.disabled = false; say("끊지 못했어요. 다시 눌러 주세요."); } }; r.append(t, b); return r; }));
  }

  /* ── 휴대폰 상태: 이 휴대폰에서 본인이 켰을 때만, 이 화면이 열려 있는 동안 10분마다. 위치·식별번호는 읽지 않습니다 ── */
  const P_ON = "wear-phone-on", NET = { wifi: "와이파이", cellular: "모바일 데이터", none: "연결 없음", other: "다른 연결" };
  const pOn = () => localStorage.getItem(P_ON) === "1";
  function phoneText() {
    const p = phone[phone.length - 1]; $("phNow").textContent = p ? [p[4], p[5] && "안드로이드 " + p[5], p[1] != null && `배터리 ${p[1]}%${p[2] ? " 충전 중" : ""}`, NET[p[3]], ago(p[0])].filter(Boolean).join(" · ") : "이 기간에는 휴대폰 기록이 없어요.";
    $("phBtn").hidden = !isPhone; $("phBtn").textContent = pOn() ? "이 휴대폰 상태 그만 올리기" : "이 휴대폰 상태도 올리기"; $("phBtn").setAttribute("aria-pressed", pOn());
  }
  async function sendPhone() {
    if (!isPhone || !pOn() || $("app").hidden) return;
    try { const [b, u] = await Promise.all([navigator.getBattery(), navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"])]), c = navigator.onLine === false ? "none" : navigator.connection?.type || null;
      await rpc("wear_phone_add", { p_battery: Math.round(b.level * 100), p_charging: b.charging, p_net: c, p_model: u.model || null, p_os: (u.platformVersion || "").split(".")[0] || null }); } catch { /* 다음 차례에 다시 */ }
  }

  /* ── PC 파일 올리기: 파일마다 따로 줄여 보내고, 겹치는 칸은 서버가 표본이 더 많은 쪽만 남깁니다 ── */
  async function push(token, rows) {
    for (let k = 0; ; k++) {
      let r = null; try { r = await fetch(URL_ + "/functions/v1/wear", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ action: "push", rows }) }); } catch { /* 끊김 → 다시 */ }
      if (r?.ok) return (await r.json()).kept;
      if (r?.status === 507) throw new Error("full"); if (r && r.status < 500 && r.status !== 429) throw new Error("no"); if (k >= 4) throw new Error("net");
      await new Promise(s => setTimeout(s, 1000 * 2 ** k));
    }
  }
  async function readFile(f, tick) {
    const g = window.WearAgg.create(), rd = f.stream().pipeThrough(new TextDecoderStream()).getReader(); let rest = "", prev = { 2: 0, 4: 0 }, used = 0, skip = 0, seen = 0;
    const one = l => { l = l.trim().replace(/^\uFEFF/, ""); if (!l || /^t,/.test(l)) return; const c = l.split(",").length, t = parseInt(l, 10); if (!(c in prev) || !(t > prev[c])) { skip++; return; } if (g.line(l)) { prev[c] = t; used++; } else skip++; };   // 시각이 뒤로 가거나 같은 줄은 겹친 것이라 뺍니다
    for (;;) { const { done, value } = await rd.read(); if (done) break; seen += value.length; const a = (rest + value).split("\n"); rest = a.pop(); a.forEach(one); tick(seen / f.size); }
    one(rest); return { rows: g.take(), used, skip };
  }
  async function upload(files) {
    const out = $("up"); let total = 0, skip = 0, none = [];
    try {
      const tk = await rpc("wear_import_token"); if (!tk.ok) throw new Error("owner");
      for (const [i, f] of files.entries()) {
        const head = `${i + 1}/${files.length} ${f.name}: `;
        const r = await readFile(f, p => { out.textContent = head + `읽는 중 ${Math.min(99, Math.round(p * 100))}%`; }); skip += r.skip; if (!r.rows.length) { none.push(f.name); continue; }
        for (let k = 0; k < r.rows.length; k += 900) { out.textContent = head + `올리는 중 ${Math.round(k / r.rows.length * 100)}%`; total += await push(tk.token, r.rows.slice(k, k + 900)); }
      }
      out.textContent = `끝났어요. ${num(total)}칸을 새로 넣거나 채웠어요.` + (skip ? ` 모양이 다르거나 겹친 ${num(skip)}줄은 뺐어요.` : "") + (none.length ? ` 읽을 기록이 없던 파일: ${none.join(", ")}` : ""); load();
    } catch (e) { out.textContent = e.message === "full" ? "저장소 자리가 찼어요. 오래된 기록을 지운 뒤 다시 올려 주세요." : "올리다가 멈췄어요. 같은 파일을 다시 고르면 이어서 올려요."; }
  }

  async function csv() {
    const b = $("csv"); b.disabled = true; const lines = ["시각,가속도표본,움직임,팔각도평균,팔각도최대,맥박표본,맥박평균,맥박최저,맥박최고"];
    try {
      for (let a = Math.max(view[0], first ?? view[1]); a < view[1]; a += 19000e3) { say(`내려받을 파일을 만드는 중이에요… ${Math.round((a - view[0]) / (view[1] - view[0]) * 100)}%`); for (const c of await rpc("wear_read", { p_from: iso(a), p_to: iso(Math.min(view[1], a + 19000e3)), p_step: 10 })) { const d = new Date(c[0] - new Date(c[0]).getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace("T", " "); lines.push([d, ...c.slice(1).map(x => x ?? "")].join(",")); } }
      const u = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n") + "\r\n"], { type: "text/csv" })), l = document.createElement("a"); l.href = u; l.download = `시계기록_${iso(view[0]).slice(0, 10)}_${iso(view[1]).slice(0, 10)}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1e4); say(`${num(lines.length - 1)}줄을 내려받았어요.`);
    } catch { say("내려받지 못했어요. 다시 눌러 주세요."); } b.disabled = false;
  }
  let pend = null;
  function askDel(text, args) { pend = args; $("askT").textContent = text; $("ask").hidden = false; $("no").focus(); }

  /* ── 시작 ── */
  RANGES.forEach(([n, ms]) => { const b = document.createElement("button"); b.textContent = n; b.setAttribute("aria-pressed", ms === span); b.onclick = () => { span = ms; end = null; [...$("ranges").children].forEach(x => x.setAttribute("aria-pressed", x === b)); load(); }; $("ranges").append(b); });
  $("prev").onclick = () => { end = (end ?? Date.now()) - span; load(); };
  $("next").onclick = () => { end += span; if (end >= Date.now()) end = null; load(); };
  $("in").onclick = async () => { $("in").disabled = true; const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: "select_account" } } }); if (error) { $("in").disabled = false; say("로그인을 시작하지 못했어요. 다시 눌러 주세요."); } };
  $("out").onclick = async () => { await sb.auth.signOut({ scope: "local" }); location.replace(location.pathname); };
  $("link").onclick = async () => { const c = $("code").value.replace(/\D/g, ""); if (c.length !== 6) { say("시계에 보이는 여섯 자리 숫자를 넣어 주세요."); $("code").focus(); return; } $("link").disabled = true;
    try { const r = await rpc("wear_pair_approve", { p_code: c }); if (r.ok) { $("code").value = ""; say(r.label === "휴대폰 신호" ? "휴대폰 신호 기록과 연결했어요. Termux 에 「연결됐어요」가 보이면 끝이에요." : `${r.label}와(과) 연결했어요. 시계에 「클라우드: 켜짐」이 보이면 끝이에요.`); } else say("맞는 숫자가 없어요. 시계나 Termux 에 뜬 숫자를 다시 확인해 주세요. 10분이 지났으면 거기서 다시 시작하세요."); } catch { say("연결하지 못했어요. 다시 눌러 주세요."); } $("link").disabled = false; };
  $("code").addEventListener("keydown", e => { if (e.key === "Enter") $("link").click(); });
  $("files").onchange = async e => { const fs = [...e.target.files]; if (!fs.length) return; e.target.disabled = true; await upload(fs); e.target.disabled = false; e.target.value = ""; };
  $("phBtn").onclick = async () => { localStorage.setItem(P_ON, pOn() ? "0" : "1"); await sendPhone(); load(); };
  setInterval(sendPhone, 6e5);
  $("csv").onclick = csv;
  $("delR").onclick = () => askDel(`${full(view[0])} ~ ${full(view[1])} 기록을 서버에서 지울까요? 되돌릴 수 없어요.`, { p_from: iso(view[0]), p_to: iso(view[1]) });
  $("delA").onclick = () => askDel("서버에 있는 기록을 전부 지울까요? 되돌릴 수 없어요.", { p_from: null, p_to: null });
  $("no").onclick = () => { $("ask").hidden = true; pend = null; };
  $("yes").onclick = async () => { const a = pend; $("no").onclick(); if (!a) return; try { const n = await rpc("wear_delete", a); await load(); say(`${num(n * 10 / 3600, 1)}시간어치 기록을 지웠어요.`); } catch { say("지우지 못했어요. 다시 눌러 주세요."); } };
  let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (!$("app").hidden) drawAll(); }, 150); });
  setInterval(() => { if (!document.hidden && !$("app").hidden && end == null && $("ask").hidden) load(); }, 60e3);

  (async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) { say(""); $("login").hidden = false; return; }
    $("out").hidden = false;
    try { if (!await rpc("wear_is_owner")) { say("이 계정으로는 볼 수 없어요. 로그아웃한 뒤 등록된 개인 구글 계정으로 로그인해 주세요."); return; } } catch { say("확인하지 못했어요. 새로고침해 주세요."); return; }
    $("app").hidden = false; await sendPhone(); load();
  })();
})();
