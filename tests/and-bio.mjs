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


// 지문 창이 뜬 동안 가상 지문을 대 준다.
const withFinger = async (promise) => { let over = false; promise.finally(() => { over = true; }); while (!over) { await sleep(1200); if (!over) { sh('emu finger touch 1'); await sleep(300); sh('emu finger remove'); } } return promise; };
const runF = async (ev, name, body) => { console.log('ok  ' + name + ': ' + await withFinger(ev(`(async () => { ${helpers} ${body} })()`))); };
sh('shell input keyevent KEYCODE_WAKEUP'); sh('shell wm dismiss-keyguard'); sh('shell input text 1111'); sh('shell input keyevent 66'); await sleep(1500);
sh('shell pm clear app.familyvault.app'); sh('shell am start -n app.familyvault.app/.MainActivity'); await sleep(3000);
let ev = await attach();
await run(ev, '지문 사용 가능', `const v = (await N('bioAvailable')).value; if (!v) throw new Error('지문이 등록되지 않음'); return v;`);
await runF(ev, '지문으로 열기 켜기', `click('button', '시작하기'); await wait(() => $('.keys'), 'pinpad'); pin('482915'); await wait(() => has('한 번 더'), 'confirm'); pin('482915'); await wait(() => has('Face ID도'), 'bio offer');
  click('button', 'Face ID·지문 켜기'); await wait(() => has('안부 확인'), 'home after enabling', 600); if (has('Face ID를 켜 두세요')) throw new Error('켜지지 않음: ' + $('#toast').textContent); return '지문 인증 창을 통과해 켜짐';`);
await run(ev, '항목 저장 후 잠그기', `click('nav button', '금고'); await wait(() => has('새 항목 추가'), 'v'); click('button', '새 항목 추가'); await wait(() => $('form[data-f=item]'), 'e'); $('[name=name]').value = '시험 은행'; $('[name=pass]').value = 'Finger-Pass-1'; $('form[data-f=item]').requestSubmit(); await wait(() => has('시험 은행') && has('비밀번호'), 'saved');
  click('nav button', '설정'); await wait(() => has('지금 잠그기'), 's'); click('button.row', '지금 잠그기'); await wait(() => $('.keys') && [...document.querySelectorAll('.keys button')].some((b) => b.textContent === 'Face ID'), 'lock'); return '잠금 화면에 생체 인증 키 표시';`);
await runF(ev, '지문으로 열기', `click('.keys button', 'Face ID'); await wait(() => has('안부 확인'), 'unlock by fingerprint', 600); click('nav button', '금고'); await wait(() => has('시험 은행'), 'data'); return '지문으로 금고가 열리고 데이터 확인';`);
sh('shell am force-stop app.familyvault.app'); sh('shell am start -n app.familyvault.app/.MainActivity'); await sleep(3000);
ev = await attach();
await runF(ev, '재실행 후 지문으로 열기', `await wait(() => $('.keys'), 'lock'); click('.keys button', 'Face ID'); await wait(() => has('안부 확인'), 'unlock after restart', 600); return '앱을 껐다 켠 뒤에도 지문으로 열림';`);
await run(ev, '백업 내보내기(공유 창)', `click('nav button', '설정'); await wait(() => $('#adv'), 's'); $('#adv summary').click(); await wait(() => has('복구 키 만들기'), 'adv'); click('button.ghost', '복구 키'); await wait(() => has('내 복구 키'), 'rk'); $('#rkok').click(); click('#rkbtn'); await wait(() => $('#adv'), 'back'); click('button.row', '백업 파일 내보내기'); await new Promise(r => setTimeout(r, 1500)); return '누름';`);
console.log('focus: ' + sh('shell dumpsys window').split('\n').filter((l) => l.includes('mCurrentFocus')).join(' ').trim().slice(0, 150));
sh('shell input keyevent KEYCODE_BACK'); await sleep(500);
await run(ev, '지문 끄기', `click('button.row', 'Face ID'); await wait(() => has('꺼짐'), 'off'); return '끄면 설정에 꺼짐 표시';`);
process.exit(0);
