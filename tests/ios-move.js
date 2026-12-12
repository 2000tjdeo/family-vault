(async () => {
  const $ = (s) => document.querySelector(s);
  const has = (t) => document.body.innerText.includes(t);
  const click = (sel, t) => { const e = [...document.querySelectorAll(sel)].find((x) => !t || x.textContent.includes(t)); if (!e) throw new Error('no ' + sel + ' ' + (t || '')); e.click(); };
  const wait = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout: ' + what); };
  const pin = (p) => { for (const d of p) click('.keys button', d); };
  // 앱의 CSP가 인라인 스타일을 막으므로 결과는 앱의 알림 칸에 적는다.
  const report = (t) => setInterval(() => { const el = $('#toast'); el.hidden = false; el.textContent = t; }, 300);
  try {
    click('button.link', '옮겨 온 금고 붙여넣기'); await wait(() => has('가져올 항목이 기다리고') || $('form[data-f=moveBox]'), 'paste result');
    if (!has('가져올 항목이 기다리고')) { // 자동 읽기가 안 되는 환경: 직접 붙여넣는 칸으로 넘어가는지 확인하고 그 칸으로 넣는다
      $('[name=text]').value = 'FV1:' + btoa(unescape(encodeURIComponent(JSON.stringify({ items: [{ id: 'a', name: '옮김시험', pass: 'p' }], recipients: [], settings: {} }))));
      $('form[data-f=moveBox]').requestSubmit(); await wait(() => has('가져올 항목이 기다리고'), 'pending after manual paste');
    }
    click('button', '시작하기'); await wait(() => $('.keys'), 'pinpad'); pin('482915'); await wait(() => has('한 번 더'), 'confirm'); pin('482915');
    await wait(() => has('옮김시험'), 'moved item visible');
    report('SELFTEST MOVE OK: 붙여넣은 금고가 새 금고에 들어옴');
  } catch (e) { report('SELFTEST FAIL: ' + e.message, false); }
})();
