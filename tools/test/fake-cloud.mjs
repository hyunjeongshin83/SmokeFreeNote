// 가짜 서버 — 휴대폰 신호 올리기 시험용 (wear-phone-test.sh · wear-phone-test.ps1)
import http from "node:http"; import fs from "node:fs"; let polls = 0, n = 0; const T = "a".repeat(64), D = process.env.FAKE, rows = new Map();
http.createServer((q, s) => { let b = ""; q.on("data", d => b += d).on("end", () => { const j = JSON.parse(b), out = (c, o) => { s.writeHead(c, { "Content-Type": "application/json" }); s.end(JSON.stringify(o)); };
  if (j.action === "pair_start") return out(200, { ok: true, code: "012345", secret: "b".repeat(64), expires_in: 600 });
  if (j.action === "pair_poll") return out(200, ++polls < 3 ? { ok: true, status: "waiting" } : { ok: true, token: T, status: "linked" });
  if (q.headers.authorization !== "Bearer " + T || fs.existsSync(D + "/revoked")) return out(401, { ok: false });
  if (++n === 2) return q.socket.destroy();   // 한 번은 답 없이 끊김
  for (const r of j.rows) { if (r.length !== 12) return out(400, {}); rows.set(r[0], r); } fs.writeFileSync(D + "/got", JSON.stringify([...rows.values()])); out(200, { ok: true }); }); }).listen(18765, "127.0.0.1");
