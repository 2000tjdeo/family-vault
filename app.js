import * as V from './vault.js';

const KEY = 'family-vault';
const VERSION = 16; // 화면에 보이는 버전. 배포할 때마다 올려서 폰이 새 파일을 받았는지 확인한다.
const VER = `<small class="ver">버전 ${VERSION}</small>`;
const $app = document.getElementById('app'), $toast = document.getElementById('toast');
// 가져온 CSV 등 외부 값이 화면에 들어가므로 모든 출력은 esc()를 거친다.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ponytail: 저장은 localStorage 한 칸(약 5MB). 문서·사진 첨부를 넣게 되면 IndexedDB로 옮긴다.
let blob = (() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })();
let S = null; // 열린 금고. 잠그면 null.
// 스토어 앱(Capacitor) 안에서 돌 때는 저장·Face ID·파일 내보내기를 iOS 기본 기능으로 한다 (ios/App/App/AppDelegate.swift).
// 웹뷰의 localStorage는 iOS가 지울 수 있어서, 앱에서는 앱 전용 파일과 키체인이 원본이다.
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
// 네이티브 쪽이 답하지 않으면 영원히 기다리지 않고 오류로 알린다 (Face ID 창·공유 시트는 사람이 닫을 때까지 기다린다).
const N = (method, opts = {}) => Promise.race([
  window.Capacitor.nativePromise('VaultNative', method, opts).then((r) => r || {}),
  new Promise((_, rej) => ['bioGet', 'bioSet', 'share', 'shareText', 'clipGet'].includes(method) || setTimeout(() => rej(new Error('앱 기능이 응답하지 않습니다 (' + method + ')')), 5000)),
]);
const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
if (NATIVE) blob = parse((await N('fileGet', { key: 'blob' })).value);
const nativeBio = NATIVE && !!(await N('bioAvailable')).value;
// 주소 끝의 #import=…(gzip+base64 CSV)로 들어온 항목. '#' 뒤는 서버로 전송되지 않는다.
// 금고를 열 때까지 이 탭에만 잠깐 두고, 주소창에서는 바로 지운다.
const PKEY = 'family-vault-pending';
{ const m = location.hash.match(/^#import=(.+)$/);
  if (m) { sessionStorage.setItem(PKEY, m[1]); history.replaceState(null, '', location.pathname); } }
const pending = () => sessionStorage.getItem(PKEY);
// 가족이 메신저로 보낸 링크(#m=…). 잠긴 내용이라 금고를 열어야 볼 수 있다.
// 링크 주소는 배포 주소에 맞춘다. 앱이 설치된 폰에서는 이 페이지가 앱(familyvault://)으로 넘겨 준다.
const LINK = 'https://2000tjdeo.github.io/family-vault/#m=';
const MKEY = 'family-vault-msg';
const takeMsg = (url) => { const m = String(url || '').match(/#m=([A-Za-z0-9_-]+)/); if (m) sessionStorage.setItem(MKEY, m[1]); return !!m; };
if (takeMsg(location.hash)) history.replaceState(null, '', location.pathname);
const pendingMsg = () => sessionStorage.getItem(MKEY);
async function flushMsg() {
  const text = pendingMsg(); if (!text || !S) return false;
  sessionStorage.removeItem(MKEY);
  try {
    await V.ensureIdentity(S.data);
    const msg = await V.openMsg(S.data, text);
    if (msg.type === 'invite') {
      if (msg.pub === S.data.identity.pub) throw new Error('내가 보낸 초대입니다. 가족에게 보내 주세요');
      msg.code = await V.pairCode(S.data.identity.pub, msg.pub);
    }
    ui.msg = msg; ui.msgQ = msg.what || ''; go('msg');
    return true;
  } catch (e) { toast(e.message); return false; }
}
// 앱이 링크로 열렸는지 확인한다 (앱이 켜질 때와 다른 앱에서 돌아올 때).
async function checkUrl() {
  if (!NATIVE) return;
  const { value } = await N('urlTake').catch(() => ({}));
  if (value && takeMsg(value)) { if (S) await flushMsg(); else render(); }
}
async function shareText(text) {
  if (NATIVE) return N('shareText', { text });
  if (navigator.share) { try { return await navigator.share({ text }); } catch (e) { if (e.name === 'AbortError') return; } }
  await clipWrite(text, 600); toast('보낼 내용을 복사했습니다. 메신저에 붙여넣어 보내세요');
}
// 아이폰은 사파리 탭과 홈 화면 앱의 저장 공간이 따로다. 한쪽에서 금고 내용을 복사해 다른 쪽에 붙여넣어 옮긴다.
// ponytail: 옮기는 동안 내용이 이 폰의 클립보드에 잠기지 않은 채로 잠깐 놓인다. 붙여넣은 뒤 바로 비운다.
const MOVE = 'FV1:';
const b64u = { enc: (t) => btoa(String.fromCharCode(...new TextEncoder().encode(t))), dec: (b) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))) };
async function moveInData(p) {
  const d = V.cleanData(JSON.parse(b64u.dec(p.slice(MOVE.length))));
  const empty = !S.data.items.length && !S.data.recipients.length;
  const add = (to, from) => { const have = new Set(to.map((x) => x.id)); const fresh = from.filter((x) => !have.has(x.id)); to.push(...fresh); return fresh.length; };
  const n = add(S.data.items, d.items); add(S.data.recipients, d.recipients);
  if (empty) { const { lastCheckin, easy, ...rest } = d.settings; Object.assign(S.data.settings, rest); }
  V.syncCats(S.data);
  await save(); Promise.resolve(clipWrite('', 1)).catch(() => {});
  toast(n ? `${n}개를 옮겨 왔어요` : '이미 모두 들어 있습니다'); go('vault');
  return true;
}
function acceptMove(text) {
  text = String(text || '').trim();
  if (!text.startsWith(MOVE)) return toast('옮길 금고 내용이 아닙니다. 사파리에서 “홈 화면 앱으로 옮기기”를 먼저 눌러 주세요'), false;
  sessionStorage.setItem(PKEY, text); return true;
}
async function flushPending() {
  const p = pending(); if (!p || !S) return false;
  sessionStorage.removeItem(PKEY);
  try {
    if (p.startsWith(MOVE)) return await moveInData(p);
    const bytes = Uint8Array.from(atob(p.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    await importCsv(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    return true;
  } catch (e) { toast('가져오지 못했어요: ' + e.message); return false; }
}
// 이 기기에서만 쓰는 간편 암호 포장. 금고 백업(blob)과 따로 둔다.
const QKEY = 'family-vault-quick';
let quick = parse(NATIVE ? (await N('fileGet', { key: 'quick' })).value : localStorage.getItem(QKEY)) || {};
// 부르는 쪽이 기다리지 않아도 되게 앱 파일 쓰기는 뒤에서 한다. 실패하면 알려 준다.
const saveQuick = () => (NATIVE ? N('fileSet', { key: 'quick', value: JSON.stringify(quick) }).catch(() => toast('설정을 저장하지 못했어요'))
  : localStorage.setItem(QKEY, JSON.stringify(quick)));
const clearQuick = () => { quick = {}; if (NATIVE) N('fileRemove', { key: 'quick' }).catch(() => {}); else localStorage.removeItem(QKEY); };
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const firstMode = () => (quick.pin ? 'pin' : blob?.pw ? 'pw' : blob?.rk ? 'rk' : 'none');
const ui = { view: 'home', id: null, q: '', cat: '', show: false, lockMode: firstMode(), pin: '', newRk: null, bundle: null, out: null };

// 꺼낼 수 없는 기기 열쇠는 CryptoKey 그대로 IndexedDB에 둔다 (localStorage에는 못 넣는다).
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('family-vault', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('k');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function deviceKey(create = false) {
  if (NATIVE) {
    let v = (await N('secretGet')).value;
    if (!v && create) { v = b64(rand(32)); await N('secretSet', { value: v }); }
    return v ? crypto.subtle.importKey('raw', unb64(v), 'AES-GCM', false, ['encrypt', 'decrypt']) : undefined;
  }
  const db = await idb();
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  let k = await done(db.transaction('k').objectStore('k').get('device'));
  if (!k && create) { k = await V.newDeviceKey(); await done(db.transaction('k', 'readwrite').objectStore('k').put(k, 'device')); }
  return k;
}
const bioOk = () => (NATIVE ? nativeBio : !!window.PublicKeyCredential && !!navigator.credentials);
// 금고에 저장된 생체 열쇠를 이 환경에서 쓸 수 있는가 (앱의 Face ID 열쇠는 그 폰에만 있다).
const bioHere = () => !!blob?.bio && !!blob.bio.native === NATIVE;
async function prfGet() {
  const c = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(blob.bio.id) }], userVerification: 'required',
    extensions: { prf: { eval: { first: unb64(blob.bio.salt) } } },
  } });
  const r = c.getClientExtensionResults().prf?.results?.first;
  if (!r) throw new Error('no prf');
  return new Uint8Array(r);
}
function paintDots() { document.querySelectorAll('.dots6 span').forEach((el, i) => el.classList.toggle('on', i < ui.pin.length)); }
async function pinUnlock(pin) {
  // 시도 횟수는 계산 전에 먼저 기록한다. 도중에 탭을 닫아도 횟수가 되돌아가지 않는다.
  const left = (quick.pin.until || 0) - Date.now();
  if (left > 0) { toast(`${Math.ceil(left / 60e3)}분 뒤에 다시 시도해 주세요`); return paintDots(); }
  quick.pin.tries = (quick.pin.tries || 0) + 1; saveQuick();
  try { S = await V.openWith(blob, await V.pinUnwrap(quick.pin.box, pin, await deviceKey())); } catch {
    // 아이폰처럼 틀릴수록 오래 기다리게 한다. 지우지는 않는다: 복구 키가 없는 금고는 지우면 영영 잃는다.
    const wait = WAITS[Math.min(quick.pin.tries, WAITS.length - 1)];
    if (wait) { quick.pin.until = Date.now() + wait * 60e3; saveQuick(); toast(`여러 번 틀렸습니다. ${wait}분 뒤에 다시 시도해 주세요`); }
    else toast('맞지 않습니다. 다시 눌러 주세요');
    return paintDots();
  }
  quick.pin.tries = 0; delete quick.pin.until; saveQuick(); await afterUnlock();
}
const WAITS = [0, 0, 0, 0, 0, 1, 5, 15, 60]; // n번째 오답 뒤 기다릴 분
// 어떤 열쇠로 열었든 여기로 모인다. 이 기기에 간편 암호가 없으면(새 폰, 잊어버림) 새로 정하게 한다.
async function afterUnlock() {
  if (quick.bio && !S.bio) { S.bio = quick.bio; delete quick.bio; saveQuick(); await save(); } // 버전 4의 저장 위치에서 옮김
  if (quick.pin && (await flushPending() || await flushMsg())) return;
  go(quick.pin || quick.asked ? 'home' : 'pinSetup');
}

let toastT;
function toast(m) {
  $toast.textContent = m; $toast.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $toast.hidden = true; }, 2600);
}
async function save() {
  blob = await V.toBlob(S);
  if (NATIVE) await N('fileSet', { key: 'blob', value: JSON.stringify(blob) }); else localStorage.setItem(KEY, JSON.stringify(blob));
}
function lock() {
  S = null;
  Object.assign(ui, { view: 'home', id: null, q: '', show: false, out: null, lockMode: firstMode(), pin: '', newRk: null });
  render();
}
let idleT;
// 복구 키를 보여 주는 동안에는 잠그지 않는다. 그 화면은 한 번뿐이다.
function idle() { clearTimeout(idleT); if (S) idleT = setTimeout(() => (ui.newRk ? idle() : lock()), (S.data.settings.lockMin || 5) * 60e3); }
function download(name, obj) {
  if (NATIVE) return N('share', { name, text: JSON.stringify(obj) }).catch(() => toast('내보내지 못했어요'));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// 클립보드는 앱 안에서는 iOS 기능으로, 브라우저에서는 브라우저 기능으로 다룬다.
const clipRead = async () => (NATIVE ? (await N('clipGet')).value || '' : navigator.clipboard.readText());
const clipWrite = (text, seconds = 30) => (NATIVE ? N('clipSet', { value: text, seconds }) : navigator.clipboard.writeText(text));
async function copy(text) {
  try {
    await clipWrite(text);
    toast('복사했어요. 30초 뒤 지워집니다');
    if (!NATIVE) setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30e3); // 앱에서는 iOS가 시간 맞춰 지운다
  } catch { toast('복사하지 못했어요'); }
}
const item = () => S.data.items.find((i) => i.id === ui.id);
const go = (view, id = null) => { Object.assign(ui, { view, id, show: false, pin: '', pinFirst: '' }); if (view !== 'vault' && view !== 'item' && view !== 'edit') ui.cat = ''; render(); };

const ICON = {
  home: '<path d="M4 11l8-7 8 7v9H4z"/>',
  vault: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  family: '<circle cx="9" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M3 19c0-3 3-5 6-5s6 2 6 5M15 15c3 0 6 1 6 4"/>',
  handover: '<path d="M4 12h13M13 7l5 5-5 5"/><path d="M20 5v14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2 2M16.400 16.400l2 2M5.600 18.400l2-2M16.400 7.600l2-2"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
};
const svg = (n) => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
const TABS = [['home', '홈'], ['vault', '금고'], ['family', '가족'], ['handover', '전달'], ['settings', '설정']];
const nav = () => `<nav aria-label="주요 메뉴">${TABS.map(([v, t]) =>
  `<button data-a="go" data-id="${v}" ${ui.view === v ? 'aria-current="page"' : ''}>${svg(v)}${t}</button>`).join('')}</nav>`;
const back = (to, label) => `<button class="icon" data-a="go" data-id="${to}" aria-label="${label}">${svg('back')}</button>`;

function badge(i) {
  const d = V.certDays(i);
  if (d !== null && d <= S.data.settings.certDays) return `<span class="tag warn">${d < 0 ? '인증서 만료' : `만료 ${d}일 전`}</span>`;
  return i.shared ? '<span class="tag">가족 공유</span>' : '';
}
const row = (i) => `<button class="row" data-a="open" data-id="${i.id}">
<span class="av" aria-hidden="true">${esc([...i.name][0] || '?')}</span>
<span class="grow"><b>${esc(i.name)}</b><small>${esc(i.cat)}${i.user ? ' · ' + esc(i.user) : ''}</small></span>${badge(i)}</button>`;
function listHtml() {
  const q = ui.q.trim().toLowerCase();
  const items = S.data.items.filter((i) => (!ui.cat || i.cat === ui.cat) && (!q || [i.name, i.user, i.url, i.cat].some((x) => x.toLowerCase().includes(q))))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (!items.length) return `<p class="empty">${q ? '찾는 항목이 없어요.' : '아직 담은 계정이 없어요. 아래 버튼으로 첫 항목을 적어 보세요.'}</p>`;
  return `<div class="card list">${items.map(row).join('')}</div>`;
}

function catChips() {
  const count = {}; for (const i of S.data.items) count[i.cat] = (count[i.cat] || 0) + 1;
  const cats = S.data.settings.cats.filter((c) => count[c]);
  if (cats.length < 2) return '';
  const chip = (id, label, n) => `<button class="chip ${ui.cat === id ? 'on' : ''}" aria-pressed="${ui.cat === id}" data-a="cat" data-id="${esc(id)}">${esc(label)} <span>${n}</span></button>`;
  return `<div class="chips" role="group" aria-label="분류로 걸러 보기">${chip('', '전체', S.data.items.length)}${cats.map((c) => chip(c, c, count[c])).join('')}</div>`;
}

// ── 금고를 열기 전 화면 ──────────────────────────────────────────
const vWelcome = () => `<main class="hero">
<svg role="img" aria-label="가족 금고" width="64" height="64" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="16" fill="#fff"/><circle cx="32" cy="27" r="8" fill="#0B2E2C"/><path d="M28 30h8l3 16H25z" fill="#0B2E2C"/></svg>
<h1>내가 없을 때도<br>가족이 곤란하지 않게</h1>
<p>계정과 비밀번호를 이 기기에 잠가 두고, 필요한 가족에게만 꾸러미로 넘겨줍니다. 서버로 보내는 것은 없습니다.</p>
${pendingMsg() ? (NATIVE ? '<p class="note">가족이 보낸 내용이 있습니다. 먼저 “시작하기”로 금고를 만들어 주세요.</p>' : `<p class="note">가족이 보낸 내용입니다. 가족 금고 앱에서 열어 주세요.</p><a class="btn white" href="familyvault://m#m=${esc(pendingMsg())}">가족 금고 앱에서 열기</a>`) : ''}
${pending() ? '<p class="note">가져올 항목이 기다리고 있습니다. 아래 “시작하기”로 숫자 암호를 정하면 바로 들어갑니다.</p>' : ''}
<button class="white" data-a="start">시작하기</button>
${pending() ? '' : ui.moveBox ? `<form data-f="moveBox" class="card stack"><label>아래 칸을 길게 눌러 “붙여넣기”<textarea name="text" rows="3" required autocomplete="off" autocapitalize="off" spellcheck="false"></textarea></label><button class="primary">붙여넣은 금고 가져오기</button></form>` : '<button class="link" data-a="moveIn">옮겨 온 금고 붙여넣기 (웹앱·사파리에서 복사)</button>'}
<button class="link" data-a="go" data-id="openBundle">가족에게 꾸러미를 받았어요</button>
<label class="link filelabel">백업 파일에서 되살리기<input type="file" accept=".json,application/json" data-imp="backup"></label>
${VER}</main>`;

const vRk = () => `<main>
<h1>복구 키를<br>안전한 곳에 두세요</h1>
<p class="sub">Face ID를 쓸 수 없는 기기에서 백업 파일을 열 때 쓰는 비상 열쇠입니다. 이 화면은 다시 나오지 않습니다. 새로 만들면 예전 키는 못 씁니다.</p>
<div class="panel"><small>내 복구 키</small><div class="code">${ui.newRk.split('-').map((g) => `<span>${g}</span>`).join('')}</div>
<button class="ghost" data-a="copyRk">복사</button></div>
<p class="note warn">종이에 적어 따로 보관하세요. 이 키를 가진 사람은 백업 파일을 열 수 있습니다.</p>
<label class="check"><input type="checkbox" id="rkok">복구 키를 보관했어요</label>
<button class="primary" data-a="rkDone" id="rkbtn" disabled>다음</button>
</main>`;

const LOGO = '<svg role="img" aria-label="가족 금고" width="64" height="64" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="16" fill="#fff"/><circle cx="32" cy="27" r="8" fill="#0B2E2C"/><path d="M28 30h8l3 16H25z" fill="#0B2E2C"/></svg>';
// 아이폰 잠금 화면처럼 앱이 직접 그리는 숫자판. 기기 키보드에 기대지 않으므로 어디서나 같은 모양이다.
// 12번째 칸: 잠금 화면에서 Face ID가 켜져 있으면 Face ID, 아니면 '모두 지움'.
const pinpad = (title, sub, links, bio = false) => `<main class="hero pinpad">${LOGO}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}
<div class="dots6" role="img" aria-label="숫자 6자리 입력">${'<span></span>'.repeat(6)}</div>
<div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-a="key" data-id="${n}">${n}</button>`).join('')}
${bio ? '<button class="word" data-a="bioUnlock">Face ID</button>' : '<button class="word" data-a="key" data-id="clr">모두<br>지움</button>'}<button data-a="key" data-id="0">0</button><button data-a="key" data-id="del" aria-label="지우기">←</button></div>${links}</main>`;
const vPinSetup = () => pinpad(ui.pinFirst ? '한 번 더 눌러 주세요' : '간편 암호 정하기',
  ui.pinFirst ? '' : '숫자 6자리로 금고를 엽니다. 잊지 않을 번호로 정해 주세요.',
  // 다른 열쇠가 하나도 없으면 간편 암호가 유일한 열쇠라서 건너뛸 수 없다.
  !blob ? '<button class="link" data-a="cancelStart">취소</button>'
    : quick.pin || S.pw || S.bio ? '<button class="link" data-a="pinLater">나중에 하기</button>' : '');
const vBioOffer = () => `<main class="hero">${LOGO}<h1>Face ID도<br>켜 둘까요?</h1>
<p>숫자 암호를 잊어도 얼굴이나 지문으로 금고를 열 수 있습니다. 켜 두지 않으면, 번호를 잊었을 때 금고를 되찾을 방법이 없습니다.</p>
<button class="white" data-a="bioOn">Face ID·지문 켜기</button>
<button class="link" data-a="go" data-id="home">나중에 하기</button></main>`;
async function pinSetupDone(pin) {
  if (!ui.pinFirst) {
    if (/^(.)\1{5}$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin)) return toast('너무 쉬운 번호입니다. 다른 번호로 정해 주세요'), paintDots();
    ui.pinFirst = pin; return render();
  }
  if (pin !== ui.pinFirst) { ui.pinFirst = ''; toast('두 번호가 서로 다릅니다. 처음부터 다시 정해 주세요'); return render(); }
  quick.pin = { box: await V.pinWrap(S.dekRaw, pin, await deviceKey(true)), tries: 0 };
  const creating = !blob;
  quick.asked = true; saveQuick(); if (creating) await save();
  if (await flushPending() || await flushMsg()) return;
  toast('간편 암호를 정했습니다'); go(creating && bioOk() ? 'bioOffer' : 'home');
}
const vLock = () => {
  const m = ui.lockMode;
  const links = `${bioHere() && m !== 'pin' ? '<button class="white" data-a="bioUnlock">Face ID·지문으로 열기</button>' : ''}
${m !== 'pin' && quick.pin ? '<button class="link" data-a="lockTo" data-id="pin">간편 암호로 열기</button>' : ''}
${m !== 'pw' && blob.pw ? '<button class="link" data-a="lockTo" data-id="pw">마스터 비밀번호로 열기</button>' : ''}
${m !== 'rk' && blob.rk ? '<button class="link" data-a="lockTo" data-id="rk">복구 키로 열기</button>' : ''}
<button class="link" data-a="go" data-id="openBundle">가족에게 꾸러미를 받았어요</button>${VER}`;
  if (m === 'pin') return pinpad('간편 암호 입력', pendingMsg() ? '가족이 보낸 내용이 있습니다. 금고를 열면 보입니다.' : pending() ? '금고를 열면 가져올 항목이 들어갑니다.' : '', links, bioHere());
  if (m === 'none') return `<main class="hero">${LOGO}<h1>금고 열기</h1>${links}</main>`;
  return `<main class="hero">${LOGO}<h1>금고 열기</h1>
<form data-f="unlock" class="card stack">
<label>${m === 'rk' ? '복구 키' : '마스터 비밀번호'}
<input name="secret" type="${m === 'rk' ? 'text' : 'password'}" required autofocus autocomplete="${m === 'rk' ? 'off' : 'current-password'}"></label>
<button class="primary">열기</button>
</form>${links}</main>`;
};

const vOpenBundle = () => `<main>
<header class="bar">${back('home', '돌아가기')}<h1>받은 꾸러미 열기</h1></header>
<p class="sub">가족이 준 꾸러미 파일과 24자 코드가 모두 있어야 열립니다.</p>
<form data-f="bundleOpen" class="card stack">
<label>꾸러미 파일<input name="file" type="file" accept=".json,application/json" required></label>
<label>코드<input name="code" type="text" required autocomplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"></label>
<button class="primary">열기</button>
</form></main>`;

const vBundle = () => {
  const b = ui.bundle;
  return `<main>
<h1>${esc(b.from || '가족')}의 꾸러미</h1>
<p class="sub">${new Date(b.made).toLocaleDateString('ko-KR')}에 만든 꾸러미 · 항목 ${b.items.length}개. 이 화면을 닫으면 다시 파일과 코드가 필요합니다.</p>
${b.message ? `<div class="note"><b>남긴 말</b><br>${esc(b.message)}</div>` : ''}
<div class="card list">${b.items.map((i) => `<details><summary><b>${esc(i.name)}</b><small>${esc(i.cat)}</small></summary>
<dl>${[['아이디', i.user], ['비밀번호', i.pass], ['주소', i.url], ['로그인 방법', i.methods.join(', ')], ['인증서 만료일', i.certExpiry], ['남긴 말', i.note]]
    .filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`).join('') || '<p class="empty">담긴 항목이 없습니다.</p>'}</div>
<button class="ghost" data-a="closeBundle">닫기</button></main>`;
};

// ── 금고를 연 뒤 화면 ───────────────────────────────────────────
const views = {
  home() {
    const { settings: st, items, recipients } = S.data, left = V.daysLeft(st), al = V.alerts(S.data);
    return `<header class="bar"><div class="grow"><small>${st.ownerName ? esc(st.ownerName) + '의 금고' : '이 기기의 금고'}</small><h1>내 금고</h1></div>
<button class="pill" data-a="easyOn">쉬운 모드</button></header>
<section class="panel"><small>안부 확인</small>
<div class="big">${left > 0 ? `${left}일` : '기간 지남'}<span>${left > 0 ? '뒤에 다시 확인해요' : '확인 버튼을 눌러 주세요'}</span></div>
<p>${st.days}일마다 확인하면서, 가족에게 준 꾸러미가 지금 내용과 맞는지 살펴보세요.</p>
<div class="two"><button class="white" data-a="checkin">지금 확인하기</button><button class="outline" data-a="go" data-id="handover">전달 설정</button></div></section>
<div class="stats"><div><small>계정</small><b>${items.length}</b></div><div><small>가족 공유</small><b>${items.filter((i) => i.shared).length}</b></div><div><small>받는 사람</small><b>${recipients.length}</b></div></div>
${!S.bio && bioOk() ? '<button class="note warn action" data-a="go" data-id="settings"><b>Face ID를 켜 두세요</b><br>숫자 암호를 잊어도 금고를 열 수 있습니다. 설정에서 켭니다</button>' : ''}
${items.length ? '' : '<button class="note action" data-a="go" data-id="settings"><b>쓰던 비밀번호를 가져올 수 있어요</b><br>크롬 등에서 내보낸 CSV 파일을 설정에서 불러옵니다</button>'}
${al.length ? `<h2>챙겨야 할 항목 ${al.length}개</h2><div class="card list">${(ui.allAlerts ? al : al.slice(0, 5)).map((a) => `<button class="row" data-a="open" data-id="${a.id}">
<span class="grow"><b>${esc(a.name)}</b></span><span class="tag ${a.warn ? 'warn' : ''}">${a.text}</span></button>`).join('')}</div>
${al.length > 5 ? `<button class="link" data-a="allAlerts">${ui.allAlerts ? '접기' : `나머지 ${al.length - 5}개 모두 보기`}</button>` : ''}` : ''}`;
  },
  vault() {
    const easy = S.data.settings.easy;
    return `<h1>${easy ? '어떤 비밀번호가<br>필요하세요?' : '금고'}</h1>
<label class="search">${easy ? '이름으로 찾기' : '<span class="sr">찾기</span>'}<input id="q" type="search" placeholder="예: 은행, 와이파이" value="${esc(ui.q)}"></label>
${easy ? '' : catChips()}
<div id="list">${listHtml()}</div>
<button class="primary" data-a="edit">${easy ? '새 비밀번호 적어 두기' : '새 항목 추가'}</button>
${easy && S.data.family.length ? '<button class="ghost" data-a="go" data-id="ask">가족에게 물어보기</button>' : ''}`;
  },
  item() {
    const i = item(); if (!i) return views.vault();
    const d = V.certDays(i), names = S.data.recipients.filter((r) => i.recipientIds.includes(r.id)).map((r) => r.name);
    const f = (label, value, k) => value ? `<div class="field"><div class="grow"><small>${label}</small><span>${value}</span></div>${k ? `<button class="text" data-a="copy" data-k="${k}">복사</button>` : ''}</div>` : '';
    return `<header class="bar">${back('vault', '목록으로')}<span class="av" aria-hidden="true">${esc([...i.name][0] || '?')}</span>
<div class="grow"><h1 class="small">${esc(i.name)}</h1><small>${esc(i.cat)} · ${new Date(i.updated).toLocaleDateString('ko-KR')} 수정</small></div></header>
${d !== null && d <= S.data.settings.certDays ? `<p class="note warn"><b>공동인증서가 ${d < 0 ? '만료되었습니다' : `${d}일 뒤 만료됩니다`}.</b> 갱신한 뒤 날짜를 바꿔 주세요.</p>` : ''}
<div class="card">${f('아이디', esc(i.user), 'user')}
<div class="field"><div class="grow"><small>비밀번호</small><span class="${ui.show ? '' : 'dots'}">${ui.show ? esc(i.pass) : '••••••••••'}</span></div>
<button class="text" data-a="show">${ui.show ? '숨기기' : '보기'}</button><button class="text" data-a="copy" data-k="pass">복사</button></div>
${f('주소', esc(i.url), 'url')}${f('로그인 방법', i.methods.map((m) => `<span class="tag">${esc(m)}</span>`).join(' '))}${f('공동인증서 만료일', esc(i.certExpiry))}</div>
<div class="card">${f('내가 없을 때 받는 사람', esc(names.join(', ')) || '<span class="muted">정하지 않음</span>')}${f('가족 공유', i.shared ? '공유함에 표시' : '')}
${i.note ? `<div class="field col"><small>받는 사람에게 남기는 말</small><p>${esc(i.note)}</p></div>` : ''}</div>
<div class="two"><button class="ghost danger" data-a="del">삭제</button><button class="primary" data-a="edit" data-id="${i.id}">수정</button></div>`;
  },
  edit() {
    const i = item() || V.newItem();
    const chk = (name, value, on, label) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}>${esc(label)}</label>`;
    return `<header class="bar">${back(item() ? 'item' : 'vault', '취소')}<h1 class="small">${item() ? '항목 수정' : '새 항목'}</h1></header>
<form data-f="item" class="stack">
<label>이름<input name="name" required value="${esc(i.name)}" placeholder="예: 주거래 은행"></label>
<label>분류<select name="cat">${[...new Set([...S.data.settings.cats, i.cat])].map((c) => `<option ${c === i.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
<label>아이디<input name="user" value="${esc(i.user)}" autocomplete="off" autocapitalize="off"></label>
<label>비밀번호<span class="inline"><input name="pass" type="text" value="${esc(i.pass)}" autocomplete="off" autocapitalize="off"><button type="button" class="ghost" data-a="gen">새로 만들기</button></span></label>
<label>주소 (선택)<input name="url" type="url" value="${esc(i.url)}" placeholder="https://"></label>
<fieldset><legend>로그인 방법</legend>${[...new Set([...S.data.settings.methods, ...i.methods])].map((m) => chk('methods', m, i.methods.includes(m), m)).join('')}</fieldset>
<label>공동인증서 만료일 (선택)<input name="certExpiry" type="date" value="${esc(i.certExpiry)}"></label>
<fieldset><legend>내가 없을 때 받는 사람</legend>${S.data.recipients.map((r) => chk('rcp', r.id, i.recipientIds.includes(r.id), r.name)).join('') || '<p class="muted">전달 탭에서 받는 사람을 먼저 추가하세요.</p>'}</fieldset>
${chk('shared', '1', i.shared, '가족 공유함에 표시')}
<label>받는 사람에게 남기는 말 (선택)<textarea name="note" rows="3" placeholder="예: 해지 전에 잔액부터 확인">${esc(i.note)}</textarea></label>
<button class="primary">저장</button></form>`;
  },
  family() {
    const shared = S.data.items.filter((i) => i.shared);
    const fam = S.data.family;
    return `<h1>가족</h1>
<div class="two"><button class="primary" data-a="go" data-id="ask" ${fam.length ? '' : 'disabled'}>비밀번호 물어보기</button><button class="ghost" data-a="go" data-id="invite">가족 초대하기</button></div>
${fam.length ? `<div class="card list">${fam.map((f) => `<div class="row"><span class="av round" aria-hidden="true">${esc([...f.name][0] || '?')}</span>
<span class="grow"><b>${esc(f.name)}</b><small>연결됨</small></span><button class="text danger" data-a="delFam" data-id="${f.id}">끊기</button></div>`).join('')}</div>`
    : '<p class="note">가족을 초대해 연결하면, 비밀번호를 물어보고 받을 수 있습니다. 보내는 내용은 받는 사람만 열 수 있게 잠겨서 갑니다.</p>'}
<h2>가족 공유함</h2><p class="sub">와이파이·도어락·구독처럼 같이 쓰는 것만 모아 둡니다. 항목 수정에서 “가족 공유함에 표시”를 켜면 여기에 나옵니다.</p>
${shared.length ? `<div class="card list">${shared.map((i) => `<div class="row"><button class="grow plain" data-a="open" data-id="${i.id}"><b>${esc(i.name)}</b><small>${esc(i.cat)}</small></button>
<button class="text" data-a="copyOf" data-id="${i.id}">복사</button></div>`).join('')}</div>
<button class="primary" data-a="sharedBundle">공유 꾸러미 만들기</button>
<p class="muted">기기 사이 자동 동기화는 없습니다. 내용이 바뀌면 꾸러미를 새로 만들어 가족에게 보내세요.</p>` : '<p class="empty">아직 공유한 항목이 없어요.</p>'}
${outPanel()}`;
  },
  invite() {
    return `<header class="bar">${back('family', '돌아가기')}<h1 class="small">가족 초대하기</h1></header>
<p class="sub">${ui.replyTo ? `${esc(ui.replyTo)} 님을 내 가족으로 추가했습니다. 이제 내 연결 정보를 ${esc(ui.replyTo)} 님에게 보내면 연결이 끝납니다.` : '초대 링크를 메신저로 보내면, 가족이 눌러서 연결합니다. 연결한 뒤에는 서로 화면에 같은 확인 숫자가 보입니다.'}</p>
<form data-f="invite" class="card pad stack"><label>가족에게 보일 내 이름<input name="name" required maxlength="30" value="${esc(S.data.settings.ownerName)}" placeholder="예: 엄마"></label>
<button class="primary">${ui.replyTo ? '내 연결 정보 보내기' : '초대 링크 보내기'}</button></form>`;
  },
  ask() {
    return `<header class="bar">${back(S.data.settings.easy ? 'vault' : 'family', '돌아가기')}<h1 class="small">비밀번호 물어보기</h1></header>
<form data-f="ask" class="card pad stack">
<label>누구에게<select name="to">${S.data.family.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select></label>
<label>무엇의 비밀번호인가요<input name="what" required maxlength="40" placeholder="예: 은행, 와이파이"></label>
<button class="primary">물어보기</button></form>
<p class="muted">메신저로 요청이 갑니다. 가족이 답하면 메신저 알림이 오고, 눌러서 이 앱에서 확인합니다.</p>`;
  },
  msg() {
    const m = ui.msg; if (!m) return views.home();
    if (m.type === 'invite') return `<h1>${esc(m.name)} 님과<br>연결할까요?</h1>
<div class="panel"><small>확인 숫자</small><div class="big">${m.code.slice(0, 3)} ${m.code.slice(3)}</div><p>${esc(m.name)} 님의 화면에도 같은 숫자가 보이면 안전하게 연결된 것입니다.</p></div>
<p class="sub">연결하면 서로 비밀번호를 물어보고 보낼 수 있습니다. 금고 내용이 자동으로 공유되지는 않습니다.</p>
<div class="two"><button class="ghost" data-a="msgClose">취소</button><button class="primary" data-a="acceptInvite">연결하기</button></div>`;
    if (m.type === 'req') {
      const q = ui.msgQ.trim().toLowerCase();
      const hits = S.data.items.filter((i) => q && [i.name, i.user, i.url, i.cat].some((x) => x.toLowerCase().includes(q))).slice(0, 30);
      return `<h1>${esc(m.member.name)} 님이<br>비밀번호를 물어봤어요</h1>
<div class="note"><b>“${esc(m.what)}”</b> · ${new Date(m.at).toLocaleString('ko-KR')}</div>
<label class="search">내 금고에서 찾기<input id="mq" type="search" value="${esc(ui.msgQ)}" placeholder="이름으로 찾기"></label>
<div id="mlist">${hits.length ? `<div class="card list">${hits.map((i) => `<div class="row"><span class="grow"><b>${esc(i.name)}</b><small>${esc(i.cat)}${i.user ? ' · ' + esc(i.user) : ''}</small></span>
<button class="text" data-a="sendPw" data-id="${i.id}">보내기</button></div>`).join('')}</div>` : '<p class="empty">맞는 항목이 없어요. 이름을 바꿔 찾아보세요.</p>'}</div>
<button class="ghost" data-a="msgClose">닫기</button>`;
    }
    return `<h1>${esc(m.member.name)} 님이 보낸<br>비밀번호</h1>
<div class="card"><div class="field"><div class="grow"><small>어디</small><span>${esc(m.name)}</span></div></div>
${m.user ? `<div class="field"><div class="grow"><small>아이디</small><span class="huge">${esc(m.user)}</span></div><button class="text" data-a="copyMsg" data-k="user">복사</button></div>` : ''}
<div class="field"><div class="grow"><small>비밀번호</small><span class="huge">${esc(m.pass)}</span></div><button class="text" data-a="copyMsg" data-k="pass">복사</button></div>
${m.note ? `<div class="field col"><small>남긴 말</small><p>${esc(m.note)}</p></div>` : ''}</div>
<button class="primary" data-a="copyMsg" data-k="pass">비밀번호 복사</button>
<div class="two"><button class="ghost" data-a="msgClose">닫기</button><button class="ghost" data-a="saveMsg">내 금고에 저장</button></div>`;
  },
  handover() {
    const { settings: st, recipients, items } = S.data;
    return `<h1>전달 설정</h1><p class="sub">받는 사람마다 꾸러미 파일과 코드를 만들어 미리 전해 둡니다.</p>
<section class="card pad"><h2>안부 확인 주기</h2><div class="four">${[30, 60, 90, 180].map((d) =>
  `<button class="${st.days === d ? 'on' : ''}" aria-pressed="${st.days === d}" data-a="days" data-id="${d}">${d}일</button>`).join('')}</div>
<form data-f="days" class="inline"><label class="grow"><span class="sr">직접 정하기 (일)</span><input name="days" type="number" inputmode="numeric" min="7" max="730" required value="${st.days}"></label><button class="ghost">일로 정하기</button></form></section>
<section class="panel"><h2>이렇게 전달합니다</h2><ol>
<li><b>꾸러미 만들기</b> 받는 사람에게 지정한 항목만 파일 하나에 잠급니다</li>
<li><b>파일은 받는 사람에게</b> 메신저나 USB로 지금 보내 둡니다</li>
<li><b>코드는 다른 곳에</b> 봉투, 금고, 다른 가족처럼 파일과 떨어진 곳에 둡니다</li>
<li><b>둘이 만나면 열림</b> 받는 사람이 이 앱에서 파일과 코드로 엽니다</li></ol></section>
<label>모든 꾸러미에 넣을 말 (선택)<textarea id="msg" rows="3" placeholder="예: 급한 것부터 순서대로 적어 뒀다">${esc(st.message)}</textarea></label>
<h2>받는 사람</h2>
${recipients.length ? `<div class="card list">${recipients.map((r) => `<div class="row"><span class="av round" aria-hidden="true">${esc([...r.name][0] || '?')}</span>
<span class="grow"><b>${esc(r.name)}</b><small>${items.filter((i) => i.recipientIds.includes(r.id)).length}개 항목${r.contact ? ' · ' + esc(r.contact) : ''}</small></span>
<button class="text" data-a="bundle" data-id="${r.id}">꾸러미</button><button class="text danger" data-a="delRcp" data-id="${r.id}">삭제</button></div>`).join('')}</div>` : '<p class="empty">아직 받는 사람이 없어요.</p>'}
${outPanel()}
<form data-f="recipient" class="card pad stack"><h2>받는 사람 추가</h2>
<label>이름<input name="name" required placeholder="예: 배우자"></label>
<label>연락처 메모 (선택)<input name="contact" placeholder="전화번호나 메일"></label>
<button class="ghost">추가</button></form>`;
  },
  settings() {
    const st = S.data.settings;
    const opt = (vals, cur, unit) => vals.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${v}${unit}</option>`).join('');
    return `<h1>설정</h1>
<div class="card list"><button class="row" data-a="easyOn"><span class="grow"><b>쉬운 모드</b><small>큰 글씨와 단순한 화면</small></span></button>
<button class="row" data-a="lock"><span class="grow"><b>지금 잠그기</b><small>${st.lockMin}분 동안 쓰지 않으면 자동으로 잠깁니다</small></span></button></div>

<h2>금고 열기</h2>
<div class="card list">${bioOk() ? `<button class="row" data-a="${S.bio ? 'bioOff' : 'bioOn'}"><span class="grow"><b>Face ID·지문으로 열기</b><small>${S.bio ? '누르면 끕니다' : '숫자 암호를 잊었을 때도 열 수 있습니다'}</small></span><span class="tag ${S.bio ? '' : 'warn'}">${S.bio ? '켜짐' : '꺼짐'}</span></button>` : ''}
<button class="row" data-a="go" data-id="pinSetup"><span class="grow"><b>간편 암호 ${quick.pin ? '바꾸기' : '정하기'}</b><small>숫자 6자리</small></span></button></div>

<h2>내 정보와 환경</h2>
<form data-f="prefs" class="card pad stack">
<label>내 이름 (꾸러미에 “누구의 금고”로 표시)<input name="ownerName" value="${esc(st.ownerName)}" placeholder="예: 아버지" autocomplete="off"></label>
<div class="two"><label>자동 잠금<select name="lockMin">${opt([1, 5, 15, 30], st.lockMin, '분')}</select></label>
<label>인증서 만료 알림<select name="certDays">${opt([7, 14, 30, 60], st.certDays, '일 전')}</select></label></div>
<div class="two"><label>만들 비밀번호 길이<input name="genLen" type="number" inputmode="numeric" min="8" max="64" required value="${st.genLen}"></label>
<label class="check"><input type="checkbox" name="genSym" ${st.genSym ? 'checked' : ''}>기호 넣기</label></div>
<label>분류 (쉼표로 나눠 적기)<textarea name="cats" rows="2" required>${esc(st.cats.join(', '))}</textarea></label>
<label>로그인 방법 (쉼표로 나눠 적기)<textarea name="methods" rows="2" required>${esc(st.methods.join(', '))}</textarea></label>
<button class="ghost">저장</button></form>

<h2>가져오기</h2>
<div class="card list"><label class="row filelabel"><span class="grow"><b>CSV 파일에서 가져오기</b><small>크롬 등에서 내보낸 파일이나 이름·계정·비밀번호 열이 있는 표</small></span><input type="file" accept=".csv,text/csv" data-imp="csv"></label>
<button class="row" data-a="pasteCsv"><span class="grow"><b>복사한 표 붙여넣기</b><small>복사해 둔 CSV 내용을 파일 없이 넣습니다</small></span></button>
<button class="row" data-a="moveIn"><span class="grow"><b>옮겨 온 금고 붙여넣기</b><small>사파리에서 복사한 금고 내용을 여기에 넣습니다</small></span></button></div>

<h2>내보내기와 백업</h2>
<div class="card list"><button class="row" data-a="backup"><span class="grow"><b>백업 파일 내보내기</b><small>잠긴 채로 저장됩니다. ${NATIVE ? '복구 키나 마스터 비밀번호로 엽니다' : '같은 Apple 계정의 Face ID나 복구 키로 엽니다'}</small></span></button>
<label class="row filelabel"><span class="grow"><b>백업 파일 불러오기</b><small>지금 금고를 백업 내용으로 바꿉니다</small></span><input type="file" accept=".json,application/json" data-imp="backup"></label>
<button class="row" data-a="moveOut"><span class="grow"><b>홈 화면 앱으로 옮기기</b><small>이 금고 내용을 복사합니다. 홈 화면의 가족 금고에서 붙여넣으세요</small></span></button></div>

<details id="adv" class="card" ${ui.adv ? 'open' : ''}><summary><b>고급</b><small>복구 키, 마스터 비밀번호, 금고 삭제</small></summary><div class="stack pad">
<button class="ghost" data-a="newRk">복구 키 ${S.rk ? '새로 만들기' : '만들기'} (선택)</button>
<p class="muted">Face ID 없이 백업 파일을 열 때 쓰는 비상 열쇠입니다. 지금은 ${S.rk ? '있습니다' : '없습니다'}.</p>
<button class="ghost" data-a="tagsToCats">메모의 “태그”를 분류로 옮기기</button>
<p class="muted">예전에 가져온 항목의 메모에 “태그: …” 줄이 있으면 그 값을 분류로 바꿉니다.</p>
<form data-f="paste" class="stack"><h2>직접 붙여넣기</h2>
<label>붙여넣기 버튼이 안 될 때 여기를 길게 눌러 붙여넣기 (표 또는 옮겨 온 금고)<textarea name="csv" rows="3" required autocomplete="off" autocapitalize="off" spellcheck="false"></textarea></label>
<button class="ghost">붙여넣은 내용 가져오기</button></form>
<form data-f="password" class="stack"><h2>마스터 비밀번호 ${S.pw ? '바꾸기' : '추가 (선택)'}</h2>
<p class="muted">정해 두면 백업 파일을 비밀번호로도 열 수 있습니다.</p>
<label>새 비밀번호 (10자 이상)<input name="pw" type="password" minlength="10" required autocomplete="new-password"></label>
<label>한 번 더<input name="pw2" type="password" minlength="10" required autocomplete="new-password"></label>
<button class="ghost">저장</button></form>
<button class="ghost danger" data-a="wipe">이 기기에서 금고 삭제</button></div></details>${VER}`;
  },
};
const outPanel = () => ui.out ? `<section class="panel" id="out"><small>${esc(ui.out.to)}에게 줄 꾸러미 코드</small>
<div class="code">${ui.out.code.split('-').map((g) => `<span>${g}</span>`).join('')}</div>
<p>파일은 방금 내려받았습니다. 이 코드는 다시 볼 수 없으니 지금 적어서 파일과 다른 곳에 두세요.</p>
<div class="two"><button class="white" data-a="copyOut">코드 복사</button><button class="outline" data-a="closeOut">적어 뒀어요</button></div></section>` : '';

function render() {
  const easy = !!S?.data.settings.easy;
  document.body.classList.toggle('easy', easy);
  let h;
  if (ui.bundle) h = vBundle();
  else if (!S && ui.view === 'openBundle') h = vOpenBundle();
  else if (S && ui.view === 'pinSetup') h = vPinSetup();
  else if (S && ui.view === 'bioOffer') h = vBioOffer();
  else if (ui.newRk) h = vRk();
  else if (!blob) h = vWelcome();
  else if (!S) h = vLock();
  else {
    if (!views[ui.view] || (easy && !['vault', 'item', 'edit', 'ask', 'msg'].includes(ui.view))) ui.view = easy ? 'vault' : 'home';
    h = `<main>${views[ui.view]()}</main>${easy ? '<footer><button class="link" data-a="easyOff">일반 화면으로 돌아가기</button></footer>' : nav()}`;
  }
  $app.innerHTML = h;
  window.scrollTo(0, 0);
  // 화면이 바뀐 것을 화면 낭독기가 알 수 있게 새 제목으로 초점을 옮긴다.
  const h1 = $app.querySelector('h1'); if (h1 && !$app.querySelector('[autofocus]')) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  idle();
}

async function bundleFor(items, to) {
  const { code, file } = await V.makeBundle(items, { to, from: S.data.settings.ownerName, message: S.data.settings.message });
  download(`가족금고-꾸러미-${to}.json`, file);
  ui.out = { to, code }; render();
  document.getElementById('out')?.scrollIntoView();
}

const actions = {
  go: (id) => go(id, id === 'item' ? ui.id : null),
  open: (id) => go('item', id),
  edit: (id) => go('edit', id || null),
  show: () => { ui.show = !ui.show; render(); },
  copy: (_, t) => copy(item()[t.dataset.k]),
  copyOf: (id) => copy(S.data.items.find((i) => i.id === id).pass),
  copyRk: () => copy(ui.newRk),
  copyOut: () => copy(ui.out.code),
  closeOut: () => { ui.out = null; render(); },
  closeBundle: () => { ui.bundle = null; ui.view = 'home'; render(); },
  rkDone: () => { ui.newRk = null; go('settings'); },
  async newRk() { ui.newRk = await V.addRecovery(S); await save(); render(); },
  // 금고는 간편 암호를 다 정한 뒤에야 저장한다. 그 전에 그만두면 아무것도 남지 않는다.
  async start() { S = (await V.createVault()).session; go('pinSetup'); },
  cancelStart: () => lock(),
  pinLater: () => { quick.asked = true; saveQuick(); go(quick.pin ? 'settings' : 'home'); },
  lockTo: (id) => { ui.lockMode = id; ui.pin = ''; render(); },
  async key(id) {
    if (ui.pinBusy) return;
    if (id === 'clr') ui.pin = ''; else if (id === 'del') ui.pin = ui.pin.slice(0, -1); else if (ui.pin.length < 6) ui.pin += id;
    paintDots();
    if (ui.pin.length < 6) return;
    const pin = ui.pin; ui.pin = ''; ui.pinBusy = true;
    try { await (S ? pinSetupDone(pin) : pinUnlock(pin)); } finally { ui.pinBusy = false; }
  },
  async bioUnlock() {
    try { S = await V.openWith(blob, await V.keyUnwrap(blob.bio.box, NATIVE ? unb64((await N('bioGet')).value) : await prfGet())); }
    catch { return toast('생체 인증으로 열지 못했어요. 다시 시도해 주세요'); }
    await afterUnlock();
  },
  async bioOn() {
    const salt = rand(32);
    try {
      if (NATIVE) {
        const secret = rand(32);
        await N('bioSet', { value: b64(secret) });
        S.bio = { native: true, box: await V.keyWrap(S.dekRaw, secret) };
        await save(); toast('이제 Face ID·지문으로 열 수 있습니다');
        return ui.view === 'bioOffer' ? go('home') : render();
      }
      const c = await navigator.credentials.create({ publicKey: {
        challenge: rand(32), rp: { name: '가족 금고' }, user: { id: rand(16), name: '가족 금고', displayName: '가족 금고' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        extensions: { prf: { eval: { first: salt } } },
      } });
      const ext = c.getClientExtensionResults().prf;
      if (!ext?.enabled && !ext?.results?.first) return toast('이 기기·브라우저는 생체 인증으로 열기를 지원하지 않습니다');
      // 등록할 때 열쇠를 바로 주지 않는 기기는 한 번 더 인증해서 받는다. 그때 prfGet이 blob.bio를 읽으므로 먼저 적어 둔다.
      blob = { ...blob, bio: { id: b64(c.rawId), salt: b64(salt) } };
      const secret = ext.results?.first ? new Uint8Array(ext.results.first) : await prfGet();
      S.bio = { ...blob.bio, box: await V.keyWrap(S.dekRaw, secret) };
      await save(); toast('이제 Face ID·지문으로 열 수 있습니다');
    } catch (e) { console.warn(e); S.bio = null; await save(); toast('생체 인증을 켜지 못했어요'); }
    if (ui.view === 'bioOffer') return go('home');
    render();
  },
  async bioOff() {
    if (!quick.pin && !S.pw && !S.rk) return toast('Face ID를 끄려면 먼저 간편 암호를 정해 주세요');
    if (NATIVE) await N('bioClear');
    S.bio = null; await save(); render();
  },
  // 사파리는 누른 직후에만 복사를 허용하므로, 기다리는 작업 없이 바로 클립보드에 쓴다.
  moveOut() {
    const text = MOVE + b64u.enc(JSON.stringify(S.data));
    return Promise.resolve(clipWrite(text, 600)).then(
      () => toast('복사했습니다. 홈 화면의 가족 금고를 열고 “옮겨 온 금고 붙여넣기”를 누르세요'),
      () => toast('복사하지 못했어요'));
  },
  async moveIn() {
    let text = '';
    try { text = await clipRead(); } catch { text = ''; }
    // 자동으로 못 읽었으면(허용 안 함, 빈 클립보드) 직접 붙여넣는 칸으로 안내한다.
    if (!String(text).trim().startsWith(MOVE)) {
      if (S) { ui.adv = true; render(); return toast('자동으로 읽지 못했어요. 고급의 “직접 붙여넣기” 칸을 길게 눌러 붙여넣어 주세요'); }
      ui.moveBox = true; render(); return toast('자동으로 읽지 못했어요. 아래 칸을 길게 눌러 붙여넣어 주세요');
    }
    acceptMove(text);
    if (S) await flushPending(); else render();
  },
  msgClose: () => { ui.msg = null; go(S.data.settings.easy ? 'vault' : 'family'); },
  copyMsg: (_, t) => copy(ui.msg[t.dataset.k]),
  async saveMsg() {
    const m = ui.msg;
    S.data.items.push(V.newItem({ name: m.name, user: m.user || '', pass: m.pass, note: m.note || '', methods: ['비밀번호'] }));
    await save(); toast('내 금고에 저장했습니다'); ui.msg = null; go('vault');
  },
  async acceptInvite() {
    const m = ui.msg, known = S.data.family.find((f) => f.pub === m.pub);
    if (known) known.name = m.name; else S.data.family.push({ id: crypto.randomUUID(), name: m.name, pub: m.pub });
    await save(); ui.msg = null;
    // 초대를 받은 쪽은 내 연결 정보를 돌려보내야 상대도 나를 알게 된다.
    if (!m.reply) { ui.replyTo = m.name; return go('invite'); }
    toast(`${m.name} 님과 연결했습니다`); go('family');
  },
  async delFam(id) {
    const f = S.data.family.find((x) => x.id === id);
    if (!confirm(`“${f.name}” 님과의 연결을 끊을까요? 다시 연결하려면 초대를 새로 주고받아야 합니다.`)) return;
    S.data.family = S.data.family.filter((x) => x.id !== id); await save(); render();
  },
  async sendPw(id) {
    const i = S.data.items.find((x) => x.id === id), m = ui.msg;
    if (!confirm(`“${i.name}”의 아이디와 비밀번호를 ${m.member.name} 님에게 보낼까요?`)) return;
    const text = await V.sealMsg(S.data, m.member.pub, 'pw', { name: i.name, user: i.user, pass: i.pass, note: i.note });
    await shareText(`[가족 금고] ${S.data.settings.ownerName || '가족'}이(가) “${i.name}” 비밀번호를 보냈어요. 눌러서 확인하세요.\n${LINK}${text}`);
    toast('메신저에서 보내기를 마치면 됩니다');
  },
  async pasteCsv() {
    let text = '';
    try { text = await clipRead(); } catch { return toast('바로 읽지 못했어요. 고급의 “직접 붙여넣기” 칸에 붙여 넣어 주세요'); }
    if (!text.trim()) return toast('복사된 내용이 없어요. Mac에서 다시 복사해 주세요');
    try { await importCsv(text); } catch (e) { toast('가져오지 못했어요: ' + e.message); }
  },
  lock,
  gen: () => { document.querySelector('[name=pass]').value = V.genPassword(S.data.settings.genLen, S.data.settings.genSym); },
  cat: (id) => { ui.cat = id; render(); },
  allAlerts: () => { ui.allAlerts = !ui.allAlerts; render(); },
  async tagsToCats() { const n = V.tagsToCats(S.data); await save(); toast(n ? `${n}개 항목의 태그를 분류로 옮겼어요` : '옮길 태그가 없어요'); render(); },
  async del() {
    if (!confirm(`“${item().name}” 항목을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    S.data.items = S.data.items.filter((i) => i.id !== ui.id); await save(); go('vault');
  },
  async checkin() { S.data.settings.lastCheckin = Date.now(); await save(); toast('확인했어요'); render(); },
  async days(id) { S.data.settings.days = Number(id); await save(); render(); },
  async delRcp(id) {
    const r = S.data.recipients.find((x) => x.id === id);
    if (!confirm(`받는 사람 “${r.name}”을(를) 삭제할까요? 이미 준 꾸러미는 그대로 열립니다.`)) return;
    S.data.recipients = S.data.recipients.filter((x) => x.id !== id);
    for (const i of S.data.items) i.recipientIds = i.recipientIds.filter((x) => x !== id);
    await save(); render();
  },
  bundle(id) {
    const r = S.data.recipients.find((x) => x.id === id), items = S.data.items.filter((i) => i.recipientIds.includes(id));
    if (!items.length) return toast('이 사람에게 지정한 항목이 없어요. 항목 수정에서 받는 사람을 고르세요');
    return bundleFor(items, r.name);
  },
  sharedBundle: () => bundleFor(S.data.items.filter((i) => i.shared), '가족'),
  async easyOn() { ui.q = ''; S.data.settings.easy = true; await save(); go('vault'); },
  async easyOff() { ui.q = ''; S.data.settings.easy = false; await save(); go('home'); },
  backup() {
    // 앱의 Face ID 열쇠는 이 폰 밖으로 나가지 않으므로, 앱에서 만든 백업은 복구 키나 마스터 비밀번호가 있어야 열린다.
    if (!(S.bio && !S.bio.native) && !S.pw && !S.rk) return toast(NATIVE ? '백업을 열 열쇠가 없습니다. 먼저 설정의 고급에서 복구 키를 만들어 주세요' : '백업을 열 열쇠가 없습니다. 먼저 Face ID를 켜거나 복구 키를 만들어 주세요');
    download(`가족금고-백업-${new Date().toISOString().slice(0, 10)}.json`, blob);
  },
  wipe() {
    if (!confirm('이 기기의 금고를 완전히 삭제합니다. 백업이 없으면 되찾을 수 없습니다. 계속할까요?')) return;
    if (NATIVE) { N('fileRemove', { key: 'blob' }).catch(() => {}); N('bioClear').catch(() => {}); } else localStorage.removeItem(KEY);
    blob = null; clearQuick(); lock();
  },
};

const samePw = (fd) => {
  const pw = fd.get('pw');
  if (pw.length < 10) return toast('비밀번호는 10자 이상이어야 합니다'), null;
  if (pw !== fd.get('pw2')) return toast('두 비밀번호가 서로 다릅니다'), null;
  return pw;
};
const forms = {
  async unlock(fd) {
    try { S = await V.unlock(blob, fd.get('secret'), ui.lockMode === 'rk'); } catch { return toast('맞지 않습니다. 다시 확인해 주세요'); }
    await afterUnlock();
  },
  async bundleOpen(fd) {
    try { ui.bundle = await V.openBundle(JSON.parse(await fd.get('file').text()), fd.get('code')); render(); }
    catch { toast('열지 못했어요. 파일과 코드를 확인해 주세요'); }
  },
  async item(fd) {
    const f = {
      name: fd.get('name').trim(), cat: fd.get('cat'), user: fd.get('user'), pass: fd.get('pass'), url: fd.get('url'),
      methods: fd.getAll('methods'), certExpiry: fd.get('certExpiry'), recipientIds: fd.getAll('rcp'),
      shared: fd.has('shared'), note: fd.get('note'), updated: Date.now(),
    };
    let i = item();
    if (i) Object.assign(i, f); else { i = V.newItem(f); S.data.items.push(i); }
    await save(); go('item', i.id);
  },
  async invite(fd) {
    const name = fd.get('name').trim();
    await V.ensureIdentity(S.data); S.data.settings.ownerName = name; await save();
    const reply = !!ui.replyTo; ui.replyTo = null;
    await shareText(`[가족 금고] ${name}이(가) 가족 연결을 ${reply ? '수락했어요' : '요청했어요'}. 눌러서 연결하세요.\n${LINK}${V.inviteMsg(S.data, name, reply)}`);
    toast(reply ? '보내면 연결이 끝납니다' : '가족이 링크를 누르면 연결됩니다'); go('family');
  },
  async ask(fd) {
    const to = S.data.family.find((f) => f.id === fd.get('to')), what = fd.get('what').trim();
    if (!to) return toast('먼저 가족을 연결해 주세요');
    await V.ensureIdentity(S.data);
    const text = await V.sealMsg(S.data, to.pub, 'req', { what });
    await shareText(`[가족 금고] ${S.data.settings.ownerName || '가족'}이(가) “${what}” 비밀번호를 물어봤어요. 눌러서 답해 주세요.\n${LINK}${text}`);
    toast(`${to.name} 님이 답하면 메신저로 알림이 옵니다`); go(S.data.settings.easy ? 'vault' : 'family');
  },
  async days(fd) {
    const d = Math.round(Number(fd.get('days')));
    if (!(d >= 7 && d <= 730)) return toast('7일에서 730일 사이로 정해 주세요');
    S.data.settings.days = d; await save(); toast(`${d}일마다 확인합니다`); render();
  },
  async prefs(fd) {
    const st = S.data.settings, listOf = (k) => [...new Set(fd.get(k).split(',').map((x) => x.trim()).filter(Boolean))];
    const cats = listOf('cats'), methods = listOf('methods'), len = Math.round(Number(fd.get('genLen')));
    if (!cats.length || !methods.length) return toast('분류와 로그인 방법은 하나 이상 있어야 합니다');
    if (!(len >= 8 && len <= 64)) return toast('비밀번호 길이는 8에서 64 사이로 정해 주세요');
    Object.assign(st, { ownerName: fd.get('ownerName').trim(), lockMin: Number(fd.get('lockMin')), certDays: Number(fd.get('certDays')), genLen: len, genSym: fd.has('genSym'), cats, methods });
    V.syncCats(S.data); // 쓰는 중인 분류를 목록에서 지웠다면 다시 넣어 항목이 분류를 잃지 않게 한다
    await save(); toast('저장했습니다'); render();
  },
  async recipient(fd) {
    S.data.recipients.push({ id: crypto.randomUUID(), name: fd.get('name').trim(), contact: fd.get('contact').trim() });
    await save(); render();
  },
  // 표(CSV)와 옮겨 온 금고 둘 다 받는다.
  async paste(fd) {
    const text = fd.get('csv').trim();
    if (text.startsWith(MOVE)) { acceptMove(text); await flushPending(); return; }
    if (takeMsg(text)) { await flushMsg(); return; } // 메신저에서 복사해 온 가족 링크
    try { await importCsv(text); } catch (e) { toast('가져오지 못했어요: ' + e.message); }
  },
  moveBox(fd) { if (acceptMove(fd.get('text'))) { ui.moveBox = false; render(); } },
  async password(fd) {
    const pw = samePw(fd); if (!pw) return;
    await V.changePassword(S, pw); await save(); toast('마스터 비밀번호를 저장했습니다'); render();
  },
};

// 같은 내용을 두 번 넣어도 늘어나지 않게, 이름·계정·비밀번호가 모두 같은 항목은 건너뛴다.
async function importCsv(text) {
  const sig = (i) => JSON.stringify([i.name, i.user, i.pass]);
  const have = new Set(S.data.items.map(sig));
  const items = V.csvToItems(text).filter((i) => !have.has(sig(i)) && have.add(sig(i)));
  S.data.items.push(...items); V.syncCats(S.data); await save();
  toast(items.length ? `${items.length}개를 가져왔어요` : '새로 가져올 항목이 없어요 (이미 들어 있습니다)');
  go('vault');
}
async function importFile(kind, file) {
  try {
    if (kind === 'csv') return await importCsv(await file.text());
    const b = JSON.parse(await file.text());
    if (b?.v !== 1 || !b.data || !(b.bio || b.pw || b.rk)) throw new Error('백업 파일이 아닙니다');
    if (blob && !confirm('지금 금고를 이 백업으로 바꿉니다. 계속할까요?')) return;
    if (NATIVE) await N('fileSet', { key: 'blob', value: JSON.stringify(b) }); else localStorage.setItem(KEY, JSON.stringify(b));
    blob = b; clearQuick(); lock();
  } catch (e) { toast('가져오지 못했어요: ' + e.message); }
}

// 암호 계산(PBKDF2)이 1초쯤 걸리므로, 처리 중에는 같은 버튼을 다시 누르지 못하게 한다.
async function busy(el, fn) {
  if (el.disabled) return;
  el.disabled = true;
  try { await fn(); } catch (e) { console.error(e); toast('문제가 생겼어요: ' + e.message); }
  finally { el.disabled = false; }
}
document.addEventListener('click', (e) => {
  idle();
  const t = e.target.closest('[data-a]');
  if (!t || !actions[t.dataset.a]) return;
  // 숫자 키는 같은 키를 연달아 누르므로 버튼을 잠그지 않는다 (중복 실행은 pinBusy가 막는다).
  if (t.dataset.a === 'key') actions.key(t.dataset.id); else busy(t, () => actions[t.dataset.a](t.dataset.id, t));
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button:not([type=button])');
  if (forms[f.dataset.f]) busy(btn, () => forms[f.dataset.f](new FormData(f)));
});
document.addEventListener('input', (e) => {
  idle();
  if (e.target.id === 'q') { ui.q = e.target.value; document.getElementById('list').innerHTML = listHtml(); }
  if (e.target.id === 'mq') { ui.msgQ = e.target.value; const pos = e.target.selectionStart; render(); const el = document.getElementById('mq'); el.focus(); el.setSelectionRange(pos, pos); }
});
document.addEventListener('toggle', (e) => { if (e.target.id === 'adv') ui.adv = e.target.open; }, true);
document.addEventListener('keydown', (e) => {
  if (!document.querySelector('.keys')) return;
  if (/^[0-9]$/.test(e.key)) actions.key(e.key); else if (e.key === 'Backspace') actions.key('del');
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'rkok') document.getElementById('rkbtn').disabled = !t.checked;
  else if (t.id === 'msg') { S.data.settings.message = t.value; await save(); }
  else if (t.dataset.imp && t.files[0]) importFile(t.dataset.imp, t.files[0]);
});

// 개발 중(localhost)에는 캐시가 수정본을 가리지 않도록 서비스 워커를 켜지 않는다.
if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  // 새 버전이 설치되면 잠긴 화면에서 한 번 새로 고쳐 바로 적용한다 (금고가 열려 있으면 작업을 끊지 않는다).
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !S) location.reload(); }, { once: true });
}
render();
checkUrl();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUrl(); });
window.addEventListener('fvurl', checkUrl); // 앱이 켜져 있는 동안 링크로 불렸을 때 네이티브 쪽이 보내는 신호
