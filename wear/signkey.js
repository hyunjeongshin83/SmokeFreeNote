/* 휴대폰에서 앱 서명 열쇠 만들기 (docs/SIGN-KEY.md). 열쇠는 이 화면의 메모리와 클립보드에만 있고, 저장하거나 보내지 않습니다.
   PC 판(tools/sign-key.ps1)과 하는 일이 같습니다. 꼴만 달라서(PEM) tools/ci/sign-key.sh 가 둘 다 받습니다. 시험: tools/test/sign-key-page-test.mjs */
const NAME = 'DEBUG_KEYSTORE_B64';
const CERT = 'https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/android/signing-cert.sha256';

// 인증서(X.509)를 만드는 데 필요한 만큼의 DER
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const der = (tag, ...a) => { const b = cat(...a), n = b.length; return cat(Uint8Array.of(tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])), b); };
const seq = (...a) => der(0x30, ...a);
const hex = (s) => Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));
const txt = (s) => new TextEncoder().encode(s);
const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const pem = (k, u) => `-----BEGIN ${k}-----\n${b64(u).replace(/.{1,64}/g, '$&\n')}-----END ${k}-----\n`;
const when = (d) => der(0x18, txt(d.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z'));

/** 비밀값 칸에 넣을 글자: base64(개인 키 PEM + 인증서 PEM) */
export async function newKeyText() {
  const S = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' };
  const { privateKey, publicKey } = await crypto.subtle.generateKey(S, true, ['sign', 'verify']);
  const alg = seq(hex('06092a864886f70d01010b'), hex('0500'));                       // sha256WithRSAEncryption
  const rdn = (oid, tag, v) => der(0x31, seq(hex('0603' + oid), der(tag, txt(v))));
  const who = seq(rdn('550403', 0x0c, 'Android Debug'), rdn('55040a', 0x0c, 'Android'), rdn('550406', 0x13, 'US'));
  const serial = crypto.getRandomValues(new Uint8Array(8)); serial[0] = (serial[0] & 0x7f) | 0x40;   // 늘 양수
  const now = Date.now(), day = 864e5;
  const tbs = seq(der(0xa0, hex('020102')), der(0x02, serial), alg, who, seq(when(new Date(now - day)), when(new Date(now + 30 * 365 * day))), who,
    new Uint8Array(await crypto.subtle.exportKey('spki', publicKey)));
  const sig = new Uint8Array(await crypto.subtle.sign(S.name, privateKey, tbs));
  const cert = seq(tbs, alg, der(0x03, Uint8Array.of(0), sig));
  return b64(txt(pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey))) + pem('CERTIFICATE', cert)));
}

/** main 에 적힌 지문. 비어 있으면 아직 등록 전 */
export const registered = (t) => t.split('\n').filter((l) => !l.startsWith('#')).join('').trim();

function screen() {
  const $ = (id) => document.getElementById(id), say = (t) => { $('msg').textContent = t; };
  let key = '';
  const copy = async (t, ok) => { try { await navigator.clipboard.writeText(t); say(ok); return true; } catch { say('복사하지 못했어요. 크롬에서 이 화면을 다시 열어 주세요.'); return false; } };
  $('make').onclick = async () => {
    $('make').disabled = true; say('확인하는 중…');
    try {
      const r = await fetch(CERT, { cache: 'no-store' }); if (!r.ok) throw 0;
      if (registered(await r.text())) { say('열쇠가 이미 등록돼 있어요. 바꾸면 깔린 앱이 새 판을 거절하니 아무것도 하지 않았어요.'); return; }
    } catch { say('이미 등록된 열쇠가 있는지 확인하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.'); $('make').disabled = false; return; }
    try { key = await newKeyText(); } catch { say('이 브라우저에서는 열쇠를 만들지 못했어요. 크롬에서 열어 주세요.'); $('make').disabled = false; return; }
    $('steps').hidden = false; say('만들었어요. 아래 순서대로 해 주세요. 이 화면은 끝날 때까지 닫지 마세요.');
  };
  $('name').onclick = () => copy(NAME, '이름을 복사했어요. GitHub 화면의 Name 칸에 붙여 넣으세요.');
  $('key').onclick = () => copy(key, '열쇠를 복사했어요. GitHub 화면의 Secret 칸에만 붙여 넣으세요.');
  $('done').onclick = async () => { if (await copy('지웠어요', '끝났어요. 대화창에 "넣었어요"라고만 알려 주세요.')) { key = ''; $('steps').hidden = true; $('after').hidden = false; } };
}
if (typeof document !== 'undefined') screen();
