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
  assert.ok(new Date(c.validTo) - Date.now() > 29 * 365 * 864e5, '30년'); assert.ok(t.length < 48 * 1024, 'GitHub 비밀값 크기');
}
assert.equal(registered('# 설명\n'), ''); assert.equal(registered('# 설명\nAB:CD\n'), 'AB:CD');
const h = readFileSync(new URL('../../wear/signkey.html', import.meta.url), 'utf8');
assert.match(h, /default-src 'none'; script-src 'self'/); assert.match(h, /connect-src https:\/\/raw\.githubusercontent\.com;/);
console.log('열쇠 화면 이상 없음');
