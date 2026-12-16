/* 감지기 본체는 앱이 함께 쓰도록 저장소 맨 위 wristgesture.js 로 옮겼다 — 실험(run.mjs)·시험은 이 이름 그대로 쓴다.
 * 브라우저에서는 ../../wristgesture.js 를 직접 불러 쓰세요(window.WristGesture). 이 파일은 Node 에서만 다시 내보낸다. */
if (typeof module === "object" && module.exports) module.exports = require("../../wristgesture.js");
