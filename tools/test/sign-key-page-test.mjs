// 휴대폰 화면(wear/signkey.js)이 만드는 열쇠 둘을 $1/a.txt · b.txt 로 적습니다. 그다음 sign-key-test.sh 가 빌드처럼 풀고 서명해 봅니다. 시험 열쇠는 버립니다.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import assert from 'node:assert/strict';
const d = process.argv[2]; mkdirSync(d, { recursive: true });
const { newKeyText, registered } = await import('../../wear/signkey.js');
for (const n of ['a', 'b']) {
  const t = await newKeyText(); writeFileSync(`${d}/${n}.txt`, t);
  const p = Buffer.from(t, 'base64').toString(), c = new X509Certificate(p.slice(p.indexOf('-----BEGIN CERT')));
  assert.ok(c.verify(c.publicKey), '스스로 서명한 인증서'); assert.ok(c.checkPrivateKey(createPrivateKey(p)), '열쇠와 인증서가 한 짝');
  assert.match(c.raw.toString('latin1'), /\x17\x0d\d{12}Z\x18\x0f\d{14}Z/, '2050년 앞은 UTCTime, 뒤는 GeneralizedTime (RFC 5280)');
  assert.ok(new Date(c.validTo) - Date.now() > 29 * 365 * 864e5, '30년'); assert.ok(t.length < 48 * 1024, 'GitHub 비밀값 크기');
}
assert.equal(registered('# 설명\n'), ''); assert.equal(registered('# 설명\nAB:CD\n'), 'AB:CD');
const h = readFileSync(new URL('../../wear/signkey.html', import.meta.url), 'utf8');
assert.match(h, /default-src 'none'; script-src 'self'/); assert.match(h, /connect-src https:\/\/raw\.githubusercontent\.com;/);

// 화면 흐름: 끼워진 화면 · 인터넷 실패 · 이미 등록 · 이 휴대폰에서 이미 함 · 처음
async function page({ framed = false, ok = true, cert = '# x\n', done = false, hash = '' }) {
  const E = {}, s = { clip: '', store: done ? '1' : null, asked: 0 };
  for (const i of ['make', 'msg', 'steps', 'name', 'key', 'done', 'after']) E[i] = { hidden: i === 'steps' || i === 'after' };
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  set('document', { getElementById: (i) => E[i] }); set('self', { top: framed ? 1 : 0, self: 0 }); set('location', { hash });
  set('navigator', { clipboard: { writeText: async (t) => { s.clip = t; } } });
  set('localStorage', { getItem: () => s.store, setItem: (_, v) => { s.store = v; } });
  set('fetch', async (_, o) => { s.asked++; assert.ok(o.signal, '기다림에 끝이 있음'); return { ok, text: async () => cert }; });
  await import(`../../wear/signkey.js?${Math.random()}`); if (!framed) await E.make.onclick();
  return { E, s };
}
let p = await page({ framed: true }); assert.ok(p.E.make.disabled && !p.E.make.onclick, '끼워진 화면에서는 안 됨');
p = await page({ ok: false }); assert.ok(p.E.steps.hidden && !p.E.make.disabled, '확인 못 하면 만들지 않고 다시 누를 수 있음');
p = await page({ cert: '# x\nAA\n' }); assert.ok(p.E.steps.hidden, '등록돼 있으면 만들지 않음');
p = await page({ done: true }); assert.ok(p.E.steps.hidden && !p.s.asked, '이 휴대폰에서 이미 했으면 만들지 않음');
p = await page({ done: true, hash: '#again' }); assert.ok(!p.E.steps.hidden);
p = await page({}); assert.ok(!p.E.steps.hidden); await p.E.name.onclick(); assert.equal(p.s.clip, 'DEBUG_KEYSTORE_B64');
await p.E.key.onclick(); assert.match(Buffer.from(p.s.clip, 'base64').toString(), /^-----BEGIN PRIVATE KEY/); assert.ok(!p.E.msg.textContent.includes(p.s.clip));
await p.E.done.onclick(); assert.ok(p.s.clip.length < 10 && p.s.store === '1' && p.E.steps.hidden, '끝나면 클립보드를 비우고 표시만 남김');
console.log('열쇠 화면 이상 없음');
