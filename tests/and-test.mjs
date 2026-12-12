// 실행: node --experimental-websocket and-test.mjs  (에뮬레이터의 앱 화면을 WebView 디버깅으로 직접 조작한다)
import { execSync } from 'node:child_process';
const ADB = process.env.HOME + '/Library/Android/sdk/platform-tools/adb';
const sh = (c) => execSync(`${ADB} ${c}`, { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function attach() {
  for (let i = 0; i < 40; i++) {
    const m = sh('shell cat /proc/net/unix').match(/webview_devtools_remote_(\d+)/);
    if (m) {
      sh(`forward tcp:9444 localabstract:webview_devtools_remote_${m[1]}`);
      try {
        const page = (await (await fetch('http://127.0.0.1:9444/json')).json()).find((t) => t.type === 'page' && t.url.includes('localhost'));
        if (page) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
          let seq = 0; const pending = new Map();
          ws.addEventListener('message', (e) => { const d = JSON.parse(e.data); pending.get(d.id)?.(d); });
          return async (expression) => {
            const r = await new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
            if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
            return r.result.result.value;
          };
        }
      } catch {}
    }
    await sleep(500);
  }
  throw new Error('WebView에 연결하지 못함');
}
const helpers = `
const $ = (s) => document.querySelector(s);
const has = (t) => document.body.innerText.includes(t);
const click = (sel, t) => { const e = [...document.querySelectorAll(sel)].find((x) => !t || x.textContent.includes(t)); if (!e) throw new Error('no ' + sel + ' ' + (t || '')); e.click(); };
const wait = async (f, what) => { for (let i = 0; i < 300; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout: ' + what + ' / toast=' + $('#toast').textContent); };
const pin = (p) => { for (const d of p) click('.keys button', d); };
const N = (m, o = {}) => window.Capacitor.nativePromise('VaultNative', m, o);`;
const run = async (ev, name, body) => { console.log('ok  ' + name + ': ' + await ev(`(async () => { ${helpers} ${body} })()`)); };

sh('shell pm clear app.familyvault.app'); sh('shell am start -n app.familyvault.app/.MainActivity'); await sleep(3000);
let ev = await attach();
await run(ev, '네이티브 환경', `return JSON.stringify({ native: window.Capacitor.isNativePlatform(), platform: window.Capacitor.getPlatform(), bio: (await N('bioAvailable')).value, origin: location.origin });`);
await run(ev, '금고 생성·항목 저장', `await wait(() => has('시작하기'), 'welcome'); click('button', '시작하기'); await wait(() => $('.keys'), 'pinpad'); pin('482915'); await wait(() => has('한 번 더'), 'confirm'); pin('482915');
  await wait(() => has('Face ID도') || has('안부 확인'), 'after pin'); if (has('Face ID도')) click('button.link', '나중에'); await wait(() => has('안부 확인'), 'home');
  click('nav button', '금고'); await wait(() => has('새 항목 추가'), 'vault'); click('button', '새 항목 추가'); await wait(() => $('form[data-f=item]'), 'edit');
  $('[name=name]').value = '시험 은행'; $('[name=pass]').value = 'Android-Pass-1'; $('form[data-f=item]').requestSubmit(); await wait(() => has('시험 은행') && has('비밀번호'), 'saved');
  const raw = (await N('fileGet', { key: 'blob' })).value; if (!raw || raw.includes('Android-Pass-1') || raw.includes('시험')) throw new Error('앱 파일에 평문 또는 빈 값');
  return '앱 파일에 잠긴 채 저장됨 (' + raw.length + '자)';`);
await run(ev, '클립보드 쓰기·읽기', `click('button.text', '복사'); await wait(() => has('복사했어요'), 'copied'); const v = (await N('clipGet')).value; if (v !== 'Android-Pass-1') throw new Error('읽은 값이 다름'); await N('clipSet', { value: 'x', seconds: 1 }); await new Promise(r => setTimeout(r, 1800)); const after = (await N('clipGet')).value; return '복사한 값 일치, 1초 뒤 값=' + JSON.stringify(after);`);
await run(ev, '옮기기(복사→붙여넣기)', `click('nav button', '설정'); await wait(() => has('홈 화면 앱으로 옮기기'), 's'); click('button.row', '홈 화면 앱으로 옮기기'); await wait(() => has('복사했습니다'), 'moveOut'); const t = (await N('clipGet')).value; if (!t.startsWith('FV1:')) throw new Error('형식'); click('button.row', '옮겨 온 금고 붙여넣기'); await wait(() => has('이미 모두 들어 있습니다'), 'moveIn dedupe'); return '같은 금고를 다시 붙여넣으면 중복 없이 처리';`);
sh('shell am force-stop app.familyvault.app'); sh('shell am start -n app.familyvault.app/.MainActivity'); await sleep(3000);
ev = await attach();
await run(ev, '재실행 후 열기', `await wait(() => $('.keys'), 'pinpad on relaunch'); pin('000001'); await wait(() => has('맞지 않습니다'), 'wrong pin'); await new Promise(r => setTimeout(r, 300)); pin('482915'); await wait(() => has('안부 확인'), 'unlock');
  click('nav button', '금고'); await wait(() => has('시험 은행'), 'kept'); click('button.row', '시험 은행'); await wait(() => has('비밀번호'), 'item'); click('button', '보기'); await wait(() => has('Android-Pass-1'), 'shown'); return '틀린 번호 거부, 맞는 번호로 열림, 데이터 유지';`);
// 가족 링크로 앱 열기
import { readFileSync } from 'node:fs';
const invite = readFileSync(new URL('./invite.txt', import.meta.url), 'utf8').trim();
sh(`shell am start -a android.intent.action.VIEW -d "familyvault://m#m=${invite}" app.familyvault.app`); await sleep(2500);
await run(ev, '링크로 열면 초대 화면', `await wait(() => has('엄마 님과') && has('확인 숫자'), 'invite via link'); click('button', '연결하기'); await wait(() => has('내 연결 정보 보내기'), 'reply form'); return '켜져 있는 앱이 링크를 받아 초대를 보여 줌';`);
await run(ev, '공유 창 띄우기', `$('[name=name]').value = '아들'; $('form[data-f=invite]').requestSubmit(); await wait(() => has('연결됨') && has('엄마'), 'family list'); return '보내기 후 가족 목록에 엄마 표시';`);
console.log('focus: ' + sh('shell dumpsys window').split('\n').filter((l) => l.includes('mCurrentFocus')).join(' ').trim().slice(0, 160));
sh('shell input keyevent KEYCODE_BACK'); await sleep(800);
sh('shell am force-stop app.familyvault.app');
sh(`shell am start -a android.intent.action.VIEW -d "familyvault://m#m=${invite}" app.familyvault.app`); await sleep(3000);
ev = await attach();
await run(ev, '꺼진 상태에서 링크로 켜기', `await wait(() => $('.keys') && has('가족이 보낸 내용이 있습니다'), 'lock hint'); pin('482915'); await wait(() => has('엄마 님과') && has('확인 숫자'), 'invite after unlock'); return '잠금 화면 안내 → 열면 초대 표시';`);
process.exit(0);
