// 앱이 시작하다 멈추면 빈 화면 대신 이유를 보여 준다. app.js보다 먼저 실행된다.
function showBootError(e) {
  var t = document.getElementById('toast');
  var why = e && (e.reason || e.error || e);
  if (t) { t.hidden = false; t.textContent = '문제가 생겼습니다: ' + ((why && why.message) || why || '알 수 없는 오류'); }
}
addEventListener('error', showBootError);
addEventListener('unhandledrejection', showBootError);
