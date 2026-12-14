/**
 * 연구실 자료 수신기 — Google Apps Script (연구실 Google 계정에서 배포)
 *
 * 앱(금연노트·금주노트)이 참여자가 동의·켠 뒤에 보내는 표를, 연구실 Google 시트의 시트(탭)에 모읍니다.
 * 이름·연락처·글은 앱이 보내지 않습니다. 사진은 아래 PHOTO_FOLDER_ID 를 정하고 참여자가 따로 동의한 경우에만 옵니다. 연구 번호(P-xxxxxxxx)만 있습니다.
 *
 * 설정 (스크립트 속성): SHEET_ID = 연구실 시트의 id (주소의 /d/ 와 /edit 사이)
 *                      PHOTO_FOLDER_ID = (선택) 사진을 받을 연구실 Drive 폴더 id. 비어 있으면 사진은 받지 않습니다(앱의 labPhotos 와 함께 켬 · 2026-12-15).
 * 사진: 참여자가 「사진도 보내기」를 따로 켠 경우에만 옵니다. 앱이 320px 로 다시 그려 위치·기기 정보를 지운 JPEG 이고, 메모(글)는 오지 않습니다.
 *       「보낸 자료 지우기」 요청이 오면 그 번호의 사진 파일도 휴지통으로 보냅니다.
 * 배포: 배포 → 새 배포 → 웹 앱 → 실행 계정 「나」 · 액세스 「모든 사용자」 → 나온 주소(…/exec)를 research-config.js 의 labUrl 에.
 * 주의: 이 주소를 아는 사람은 누구나 보낼 수 있습니다(앱이 공개 코드라 숨길 수 없음). 그래서 아래에서 모양·크기·연구 번호 형식을 검사하고,
 *       의심스러운 요청은 버립니다. 필요하면 시트의 「_log」 탭으로 확인하세요. 주소가 새면 새로 배포해 주소를 바꾸세요.
 */
var ALLOWED = ['participant', 'records', 'measures', 'daily', 'meds'];   // meds: 코드북 v2 (2026-11-11)   // codebook 은 시트에 넣지 않습니다(틀 파일에 있음)
var PHOTO_PER_PID = 300, PHOTO_MAX_B64 = 420000, PHOTO_ID_RE = /^[a-z0-9]{6,24}$/, PHOTO_HEAD = ['pid', 'photo_id', 'taken_at_ms', 'barcode', 'file_id', 'received_at'];
var MAX_ROWS = 20000, MAX_COLS = 60, PID_RE = /^P-[0-9a-f]{8}$/, HEAD_RE = /^[a-z][a-z0-9_]{0,39}$/;

function doPost(e) {
  var out = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    var b = JSON.parse(e.postData.contents);
    if (!b || !PID_RE.test(String(b.pid))) return out({ ok: false, error: 'bad_pid' });
    var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    if (b.action === 'delete') { if (!dropPhotos(ss, b.pid)) return out({ ok: false, error: 'photo_trash' }); ALLOWED.concat(['photos']).forEach(function (n) { dropPid(ss, n, b.pid); }); log(ss, 'delete', b.pid); return out({ ok: true }); }   // 사진 파일을 먼저 지우고, 다 지워졌을 때만 줄을 지운다
    if (b.action === 'photo') return out(putPhoto(ss, b));
    if (b.action !== 'put' || !b.sheets || typeof b.sheets !== 'object') return out({ ok: false, error: 'bad_action' });
    var done = [], todo = [];
    // 1) 먼저 모든 탭을 검사만 한다 — 하나라도 어긋나면 아무 것도 바꾸지 않는다 (탭마다 다른 때의 자료가 섞이지 않게 · #88 Sourcery)
    ALLOWED.forEach(function (n) {
      var rows = b.sheets[n]; if (!rows) return;
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ROWS + 1 || !Array.isArray(rows[0]) || rows[0].length > MAX_COLS) throw new Error('bad_shape_' + n);
      var head = rows[0].map(String);
      if (!head.every(function (h) { return HEAD_RE.test(h); })) throw new Error('bad_header_' + n);   // 머리글은 영문 소문자·숫자·밑줄만 — 수식(=IMPORTRANGE 등)이 새 탭 머리글로 들어가지 않게 (#88 Sourcery)
      var sh = ss.getSheetByName(n);
      if (sh && sh.getLastRow() > 0 && sh.getRange(1, 1, 1, head.length).getValues()[0].join('|') !== head.join('|')) throw new Error('header_changed_' + n);   // 열이 바뀌면(코드북 버전) 사람이 먼저 맞춘다
      todo.push({ n: n, rows: rows, head: head });
    });
    // 2) 그다음에 쓴다
    todo.forEach(function (t) {
      var n = t.n, rows = t.rows, head = t.head;
      var sh = ss.getSheetByName(n) || ss.insertSheet(n);
      if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, head.length).setValues([head]);
      dropPid(ss, n, b.pid);
      var data = rows.slice(1).filter(function (r) { return Array.isArray(r) && String(r[0]) === b.pid && r.length === head.length; });   // 자기 번호의 줄만
      if (data.length) sh.getRange(sh.getLastRow() + 1, 1, data.length, head.length).setValues(data.map(function (r) { return r.map(cell); }));
      done.push(n + ':' + data.length);
    });
    log(ss, 'put', b.pid + ' ' + done.join(',') + ' v' + String(b.consentVersion || '').slice(0, 20));
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err).slice(0, 40) });
  } finally { try { lock.releaseLock(); } catch (x) {} }
}
function cell(v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }   // 수식으로 해석되지 않게
function dropPid(ss, n, pid) {
  var sh = ss.getSheetByName(n); if (!sh || sh.getLastRow() < 2) return;
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var keep = vals.filter(function (r, i) { return i === 0 || String(r[0]) !== pid; });
  if (keep.length === vals.length) return;
  sh.getRange(1, 1, vals.length, vals[0].length).clearContent();
  sh.getRange(1, 1, keep.length, keep[0].length).setValues(keep);
}
function log(ss, what, note) { var l = ss.getSheetByName('_log') || ss.insertSheet('_log'); l.appendRow([new Date(), what, note]); }

// ── 사진 (2026-12-15) ── 폴더가 정해져 있을 때만 받는다. 파일 이름은 「번호_사진id.jpg」, 같은 사진이 다시 오면 바꿔 넣는다
function photoFolder() { var id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID'); return id ? DriveApp.getFolderById(id) : null; }
function putPhoto(ss, b) {
  var folder = photoFolder(); if (!folder) return { ok: false, error: 'no_photo_folder' };
  if (!PHOTO_ID_RE.test(String(b.id)) || typeof b.jpeg !== 'string' || b.jpeg.length > PHOTO_MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(b.jpeg)) return { ok: false, error: 'bad_photo' };
  var bytes = Utilities.base64Decode(b.jpeg);
  if (bytes.length < 4 || (bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8) return { ok: false, error: 'not_jpeg' };
  if (hasApp1(bytes)) return { ok: false, error: 'has_exif' };   // 앱이 다시 그린 JPEG 에는 EXIF(APP1) 가 없다 — 어느 위치에 있든 거절
  var sh = ss.getSheetByName('photos') || ss.insertSheet('photos');
  if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, PHOTO_HEAD.length).setValues([PHOTO_HEAD]);
  else if (sh.getRange(1, 1, 1, PHOTO_HEAD.length).getValues()[0].join('|') !== PHOTO_HEAD.join('|')) return { ok: false, error: 'photo_header_changed' };
  var vals = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues() : [];
  if (vals.filter(function (r) { return String(r[0]) === b.pid && String(r[1]) !== b.id; }).length >= PHOTO_PER_PID) return { ok: false, error: 'photo_limit' };   // 한 번호당 장수 상한 (앱은 200장까지만 둔다)
  var name = b.pid + '_' + b.id + '.jpg';
  var f = folder.createFile(Utilities.newBlob(bytes, 'image/jpeg', name)), old = folder.getFilesByName(name);   // 새 파일을 먼저 만들고, 그다음 옛 파일을 휴지통으로
  while (old.hasNext()) { var o = old.next(); if (o.getId() !== f.getId()) o.setTrashed(true); }
  var code = typeof b.code === 'string' && /^[0-9A-Za-z-]{4,32}$/.test(b.code) ? "'" + b.code : '';
  var t = typeof b.t === 'number' && isFinite(b.t) ? b.t : '';
  for (var i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === b.pid && String(vals[i][1]) === b.id) sh.deleteRow(i + 2);
  sh.appendRow([b.pid, b.id, t, code, f.getId(), new Date()]);
  log(ss, 'photo', b.pid + ' ' + b.id);
  return { ok: true };
}
// 지울 때는 시트에 적어 둔 파일 id(폴더를 옮겨도 찾음)와, 사진 폴더 안에서 이 번호의 이름으로 찾는다. 하나라도 못 지우면 false
// JPEG 머리 조각을 영상 자료(SOS) 앞까지 차례로 보며 APP1(EXIF·XMP) 이 있는지 본다
function hasApp1(b) {
  var i = 2;
  while (i + 4 <= b.length) {
    if ((b[i] & 255) !== 0xFF) return false;
    while (i + 1 < b.length && (b[i + 1] & 255) === 0xFF) i++;   // 표식 앞에 FF 를 여러 번 채워도 된다(규격)
    if (i + 4 > b.length) return false;
    var m = b[i + 1] & 255; if (m === 0xDA || m === 0xD9) return false; if (m === 0xE1) return true;
    if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    i += 2 + (((b[i + 2] & 255) << 8) | (b[i + 3] & 255));
  }
  return false;
}
function dropPhotos(ss, pid) {
  var ok = true, trash = function (f) { try { if (!f.isTrashed()) f.setTrashed(true); } catch (x) { ok = false; } };
  var sh = ss.getSheetByName('photos');
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(function (r) { if (String(r[0]) === pid && r[4]) { try { trash(DriveApp.getFileById(String(r[4]))); } catch (x) { ok = false; log(ss, 'photo_trash_fail', pid + ' ' + String(r[4]).slice(0, 60)); } } });   // 못 여는 파일은 지웠다고 보지 않는다 — 줄을 남기고 실패로 답한다(연구실이 _log 를 보고 직접 정리)
  var folder = photoFolder();   // 이름으로 찾는 것은 사진 폴더 안에서만 (Drive 의 다른 파일은 건드리지 않음)
  if (folder) { try { var it = folder.searchFiles("title contains '" + pid + "_' and trashed = false"); while (it.hasNext()) { var f = it.next(); if (f.getName().indexOf(pid + '_') === 0 && /\.jpg$/.test(f.getName())) trash(f); } } catch (x) { ok = false; } }
  return ok;
}
