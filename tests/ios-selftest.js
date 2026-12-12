(async () => {
  const $ = (s) => document.querySelector(s);
  const has = (t) => document.body.innerText.includes(t);
  const click = (sel, t) => { const e = [...document.querySelectorAll(sel)].find((x) => !t || x.textContent.includes(t)); if (!e) throw new Error('no ' + sel + ' ' + (t || '')); e.click(); };
  const wait = async (f, what) => { for (let i = 0; i < 300; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout: ' + what); };
  const pin = (p) => { for (const d of p) click('.keys button', d); };
  const report = (t, ok) => document.body.insertAdjacentHTML('beforeend', `<div style="position:fixed;left:0;right:0;top:60px;z-index:99;padding:14px;background:${ok ? '#0B2E2C' : '#A3261C'};color:#fff;font:700 15px system-ui;text-align:center">${t}</div>`);
  try {
    if (has('시작하기')) {
      click('button', '시작하기'); await wait(() => $('.keys'), 'pinpad');
      pin('482915'); await wait(() => has('한 번 더'), 'confirm'); pin('482915');
      await wait(() => has('Face ID도') || has('안부 확인'), 'after pin');
      const offered = has('Face ID도'); if (offered) click('button.link', '나중에'); await wait(() => has('안부 확인'), 'home');
      click('nav button', '금고'); await wait(() => has('새 항목 추가'), 'vault'); click('button', '새 항목 추가'); await wait(() => $('form[data-f=item]'), 'edit');
      $('[name=name]').value = '시험 은행'; $('[name=pass]').value = 'Native-Pass-1'; $('form[data-f=item]').requestSubmit(); await wait(() => has('시험 은행') && has('비밀번호'), 'saved');
      report('SELFTEST 1 OK: 금고 생성·항목 저장 (Face ID 제안: ' + offered + ')', true);
    } else {
      await wait(() => $('.keys'), 'pinpad on relaunch'); pin('000001'); await wait(() => has('맞지 않습니다'), 'wrong pin rejected');
      await new Promise((r) => setTimeout(r, 300)); pin('482915'); await wait(() => has('안부 확인'), 'unlock');
      click('nav button', '금고'); await wait(() => has('시험 은행'), 'item kept'); click('button.row', '시험 은행'); await wait(() => has('비밀번호'), 'item'); click('button', '보기'); await wait(() => has('Native-Pass-1'), 'password shown');
      report('SELFTEST 2 OK: 재실행 후 숫자 암호로 열림, 데이터 유지', true);
    }
  } catch (e) { report('SELFTEST FAIL: ' + e.message, false); }
})();
