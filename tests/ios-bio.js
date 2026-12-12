(async () => {
  const $ = (s) => document.querySelector(s);
  const has = (t) => document.body.innerText.includes(t);
  const click = (sel, t) => { const e = [...document.querySelectorAll(sel)].find((x) => !t || x.textContent.includes(t)); if (!e) throw new Error('no ' + sel + ' ' + (t || '')); e.click(); };
  const wait = async (f, what, n = 300) => { for (let i = 0; i < n; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout: ' + what + ' / ' + $('#toast').textContent); };
  const pin = (p) => { for (const d of p) click('.keys button', d); };
  const report = (t) => setInterval(() => { const el = $('#toast'); el.hidden = false; el.textContent = t; }, 300);
  const N = (m, o = {}) => window.Capacitor.nativePromise('VaultNative', m, o);
  const done = [];
  try {
    const avail = (await N('bioAvailable')).value; done.push('Face ID 사용 가능=' + avail); if (!avail) throw new Error('시뮬레이터에 얼굴이 등록되지 않음');
    click('button', '시작하기'); await wait(() => $('.keys'), 'pinpad'); pin('482915'); await wait(() => has('한 번 더'), 'confirm'); pin('482915');
    await wait(() => has('Face ID도'), 'bio offer'); click('button', 'Face ID·지문 켜기'); await wait(() => has('안부 확인'), 'home after bio on'); done.push('켜기');
    if (has('Face ID를 켜 두세요')) throw new Error('켰는데 권유가 남음');
    click('nav button', '금고'); await wait(() => has('새 항목 추가'), 'vault'); click('button', '새 항목 추가'); await wait(() => $('form[data-f=item]'), 'edit');
    $('[name=name]').value = '시험 은행'; $('[name=pass]').value = 'Bio-Pass-1'; $('form[data-f=item]').requestSubmit(); await wait(() => has('시험 은행') && has('비밀번호'), 'saved');
    click('nav button', '설정'); await wait(() => has('지금 잠그기'), 's'); click('button.row', '지금 잠그기'); await wait(() => $('.keys') && [...document.querySelectorAll('.keys button')].some((b) => b.textContent === 'Face ID'), 'lock with Face ID key'); done.push('잠금 화면에 Face ID 키');
    click('.keys button', 'Face ID'); await wait(() => has('안부 확인'), 'Face ID unlock', 500); done.push('Face ID로 열림');
    click('nav button', '금고'); await wait(() => has('시험 은행'), 'data'); 
    click('nav button', '설정'); await wait(() => $('#adv'), 's'); if (!has('켜짐')) throw new Error('설정에 켜짐 표시 없음');
    $('#adv summary').click(); await wait(() => has('복구 키 만들기'), 'adv'); click('button.ghost', '복구 키'); await wait(() => has('내 복구 키'), 'rk'); $('#rkok').click(); click('#rkbtn'); await wait(() => $('#adv'), 'back');
    click('button.row', '백업 파일 내보내기'); done.push('백업 내보내기 누름');
    report('SELFTEST BIO OK: ' + done.join(' → '));
  } catch (e) { report('SELFTEST FAIL: ' + e.message + ' (완료: ' + done.join(', ') + ')'); }
})();
