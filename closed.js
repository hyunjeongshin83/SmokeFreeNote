/* 웹 잠시 닫음 (대표님 2027-01-02 · 학생이 열지 못하게). 안드로이드 앱(window.Native)에서는 그대로 열립니다.
   다시 열려면 OPEN 을 true 로 바꾸면 됩니다. 이 기기에 저장된 기록(localStorage)은 건드리지 않습니다. */
(function () {
  var OPEN = false;
  if (OPEN || window.Native) return;
  try {
    var s = document.currentScript, u = new URL("closed.html", s && s.src ? s.src : location.href);
    if (location.pathname !== u.pathname) { document.documentElement.style.visibility = "hidden"; location.replace(u.href); }
  } catch (e) {}
})();
