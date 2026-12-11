import * as V from './vault.js';

const KEY = 'family-vault';
const VERSION = 4; // 화면에 보이는 버전. 배포할 때마다 올려서 폰이 새 파일을 받았는지 확인한다.
const VER = `<small class="ver">버전 ${VERSION}</small>`;
const CATS = ['금융', '포털·메일', '쇼핑', '구독', '통신', '집', '기타'];
const METHODS = ['비밀번호', '공동인증서', '간편인증', 'OTP', '패스키'];
const $app = document.getElementById('app'), $toast = document.getElementById('toast');
// 가져온 CSV 등 외부 값이 화면에 들어가므로 모든 출력은 esc()를 거친다.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ponytail: 저장은 localStorage 한 칸(약 5MB). 문서·사진 첨부를 넣게 되면 IndexedDB로 옮긴다.
let blob = (() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })();
let S = null; // 열린 금고. 잠그면 null.
// 이 기기에서만 쓰는 빠른 열기(간편 암호·생체 인증) 포장. 금고 백업(blob)과 따로 둔다.
const QKEY = 'family-vault-quick';
let quick = (() => { try { return JSON.parse(localStorage.getItem(QKEY)) || {}; } catch { return {}; } })();
const saveQuick = () => localStorage.setItem(QKEY, JSON.stringify(quick));
const clearQuick = () => { quick = {}; localStorage.removeItem(QKEY); };
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const firstMode = () => (quick.pin ? 'pin' : blob?.pw ? 'pw' : 'rk');
const ui = { view: 'home', id: null, q: '', show: false, lockMode: firstMode(), pin: '', newRk: null, bundle: null, out: null };

// 꺼낼 수 없는 기기 열쇠는 CryptoKey 그대로 IndexedDB에 둔다 (localStorage에는 못 넣는다).
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('family-vault', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('k');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function deviceKey(create = false) {
  const db = await idb();
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  let k = await done(db.transaction('k').objectStore('k').get('device'));
  if (!k && create) { k = await V.newDeviceKey(); await done(db.transaction('k', 'readwrite').objectStore('k').put(k, 'device')); }
  return k;
}
const bioOk = () => !!window.PublicKeyCredential && !!navigator.credentials;
async function prfGet() {
  const c = await navigator.credentials.get({ publicKey: {
    challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(quick.bio.id) }], userVerification: 'required',
    extensions: { prf: { eval: { first: unb64(quick.bio.salt) } } },
  } });
  const r = c.getClientExtensionResults().prf?.results?.first;
  if (!r) throw new Error('no prf');
  return new Uint8Array(r);
}
function paintDots() { document.querySelectorAll('.dots6 span').forEach((el, i) => el.classList.toggle('on', i < ui.pin.length)); }
async function pinUnlock(pin) {
  // 시도 횟수는 계산 전에 먼저 기록한다. 도중에 탭을 닫아도 횟수가 되돌아가지 않는다.
  quick.pin.tries = (quick.pin.tries || 0) + 1; saveQuick();
  try { S = await V.openWith(blob, await V.pinUnwrap(quick.pin.box, pin, await deviceKey())); } catch {
    if (quick.pin.tries >= 5) {
      delete quick.pin; saveQuick();
      ui.lockMode = firstMode();
      toast(`5번 틀려서 간편 암호를 지웠습니다. ${blob.pw ? '마스터 비밀번호나 ' : ''}복구 키로 열어 주세요`); return render();
    }
    toast(`맞지 않습니다 (${5 - quick.pin.tries}번 남음)`); return paintDots();
  }
  quick.pin.tries = 0; saveQuick(); go('home');
}

let toastT;
function toast(m) {
  $toast.textContent = m; $toast.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $toast.hidden = true; }, 2600);
}
async function save() { blob = await V.toBlob(S); localStorage.setItem(KEY, JSON.stringify(blob)); }
function lock() {
  S = null;
  Object.assign(ui, { view: 'home', id: null, q: '', show: false, out: null, lockMode: firstMode(), pin: '', newRk: null });
  render();
}
let idleT;
// 복구 키를 보여 주는 동안에는 잠그지 않는다. 그 화면은 한 번뿐이라 놓치면 되찾을 수 없다.
function idle() { clearTimeout(idleT); if (S) idleT = setTimeout(() => (ui.newRk ? idle() : lock()), 5 * 60e3); }
function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했어요. 30초 뒤 지워집니다');
    setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30e3);
  } catch { toast('복사하지 못했어요'); }
}
const item = () => S.data.items.find((i) => i.id === ui.id);
const go = (view, id = null) => { Object.assign(ui, { view, id, show: false, pin: '', pinFirst: '' }); render(); };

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
  if (d !== null && d <= 30) return `<span class="tag warn">${d < 0 ? '인증서 만료' : `만료 ${d}일 전`}</span>`;
  return i.shared ? '<span class="tag">가족 공유</span>' : '';
}
const row = (i) => `<button class="row" data-a="open" data-id="${i.id}">
<span class="av" aria-hidden="true">${esc([...i.name][0] || '?')}</span>
<span class="grow"><b>${esc(i.name)}</b><small>${esc(i.cat)}${i.user ? ' · ' + esc(i.user) : ''}</small></span>${badge(i)}</button>`;
function listHtml() {
  const q = ui.q.trim().toLowerCase();
  const items = S.data.items.filter((i) => !q || [i.name, i.user, i.url, i.cat].some((x) => x.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (!items.length) return `<p class="empty">${q ? '찾는 항목이 없어요.' : '아직 담은 계정이 없어요. 아래 버튼으로 첫 항목을 적어 보세요.'}</p>`;
  return `<div class="card list">${items.map(row).join('')}</div>`;
}

// ── 금고를 열기 전 화면 ──────────────────────────────────────────
const vWelcome = () => `<main class="hero">
<svg role="img" aria-label="가족 금고" width="64" height="64" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="16" fill="#fff"/><circle cx="32" cy="27" r="8" fill="#0B2E2C"/><path d="M28 30h8l3 16H25z" fill="#0B2E2C"/></svg>
<h1>내가 없을 때도<br>가족이 곤란하지 않게</h1>
<p>계정과 비밀번호를 이 기기에 잠가 두고, 필요한 가족에게만 꾸러미로 넘겨줍니다. 서버로 보내는 것은 없습니다.</p>
<button class="white" data-a="start">시작하기</button>
<button class="link" data-a="go" data-id="openBundle">가족에게 꾸러미를 받았어요</button>
<label class="link filelabel">백업 파일에서 되살리기<input type="file" accept=".json,application/json" data-imp="backup"></label>
${VER}</main>`;

const vRk = () => `<main>
<h1>복구 키를<br>안전한 곳에 두세요</h1>
<p class="sub">간편 암호를 5번 틀리거나 폰을 바꾸면 이 키가 있어야 금고를 엽니다. 이 화면은 다시 나오지 않습니다.</p>
<div class="panel"><small>내 복구 키</small><div class="code">${ui.newRk.split('-').map((g) => `<span>${g}</span>`).join('')}</div>
<button class="ghost" data-a="copyRk">복사</button></div>
<p class="note warn">이 키를 잃은 채로 간편 암호까지 막히면 누구도 금고를 열 수 없습니다. 종이에 적어 따로 보관하세요.</p>
<label class="check"><input type="checkbox" id="rkok">복구 키를 보관했어요</label>
<button class="primary" data-a="rkDone" id="rkbtn" disabled>다음</button>
</main>`;

const LOGO = '<svg role="img" aria-label="가족 금고" width="64" height="64" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="16" fill="#fff"/><circle cx="32" cy="27" r="8" fill="#0B2E2C"/><path d="M28 30h8l3 16H25z" fill="#0B2E2C"/></svg>';
// 아이폰 잠금 화면처럼 앱이 직접 그리는 숫자판. 기기 키보드에 기대지 않으므로 어디서나 같은 모양이다.
const pinpad = (title, sub, links) => `<main class="hero pinpad">${LOGO}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}
<div class="dots6" role="img" aria-label="숫자 6자리 입력">${'<span></span>'.repeat(6)}</div>
<div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-a="key" data-id="${n}">${n}</button>`).join('')}
<span></span><button data-a="key" data-id="0">0</button><button data-a="key" data-id="del" aria-label="지우기">←</button></div>${links}</main>`;
const vPinSetup = () => pinpad(ui.pinFirst ? '한 번 더 눌러 주세요' : '간편 암호 정하기',
  ui.pinFirst ? '' : '숫자 6자리로 금고를 엽니다. 이 기기에서만 통하고, 5번 틀리면 복구 키가 필요합니다.',
  // 마스터 비밀번호가 없으면 간편 암호가 평소 유일한 열쇠라서 건너뛸 수 없다.
  blob && S.pw ? '<button class="link" data-a="pinLater">나중에 하기</button>' : (blob ? '' : '<button class="link" data-a="cancelStart">취소</button>'));
async function pinSetupDone(pin) {
  if (!ui.pinFirst) {
    if (/^(.)\1{5}$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin)) return toast('너무 쉬운 번호입니다. 다른 번호로 정해 주세요'), paintDots();
    ui.pinFirst = pin; return render();
  }
  if (pin !== ui.pinFirst) { ui.pinFirst = ''; toast('두 번호가 서로 다릅니다. 처음부터 다시 정해 주세요'); return render(); }
  quick.pin = { box: await V.pinWrap(S.dekRaw, pin, await deviceKey(true)), tries: 0 };
  saveQuick(); if (!blob) await save();
  toast('간편 암호를 켰습니다'); go('home');
}
const vLock = () => {
  const m = ui.lockMode;
  const links = `${quick.bio ? '<button class="white" data-a="bioUnlock">Face ID·지문으로 열기</button>' : ''}
${m !== 'pin' && quick.pin ? '<button class="link" data-a="lockTo" data-id="pin">간편 암호로 열기</button>' : ''}
${m !== 'pw' && blob.pw ? '<button class="link" data-a="lockTo" data-id="pw">마스터 비밀번호로 열기</button>' : ''}
${m !== 'rk' ? '<button class="link" data-a="lockTo" data-id="rk">암호를 잊었어요 (복구 키로 열기)</button>' : ''}
<button class="link" data-a="go" data-id="openBundle">가족에게 꾸러미를 받았어요</button>${VER}`;
  if (m === 'pin') return pinpad('간편 암호 입력', '', links);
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
    return `<header class="bar"><div class="grow"><small>이 기기의 금고</small><h1>내 금고</h1></div>
<button class="pill" data-a="easyOn">쉬운 모드</button></header>
<section class="panel"><small>안부 확인</small>
<div class="big">${left > 0 ? `${left}일` : '기간 지남'}<span>${left > 0 ? '뒤에 다시 확인해요' : '확인 버튼을 눌러 주세요'}</span></div>
<p>${st.days}일마다 확인하면서, 가족에게 준 꾸러미가 지금 내용과 맞는지 살펴보세요.</p>
<div class="two"><button class="white" data-a="checkin">지금 확인하기</button><button class="outline" data-a="go" data-id="handover">전달 설정</button></div></section>
<div class="stats"><div><small>계정</small><b>${items.length}</b></div><div><small>가족 공유</small><b>${items.filter((i) => i.shared).length}</b></div><div><small>받는 사람</small><b>${recipients.length}</b></div></div>
${items.length ? '' : '<button class="note action" data-a="go" data-id="settings"><b>쓰던 비밀번호를 가져올 수 있어요</b><br>크롬 등에서 내보낸 CSV 파일을 설정에서 불러옵니다</button>'}
${al.length ? `<h2>챙겨야 할 항목 ${al.length}개</h2><div class="card list">${al.slice(0, 6).map((a) => `<button class="row" data-a="open" data-id="${a.id}">
<span class="grow"><b>${esc(a.name)}</b></span><span class="tag ${a.warn ? 'warn' : ''}">${a.text}</span></button>`).join('')}</div>` : ''}`;
  },
  vault() {
    const easy = S.data.settings.easy;
    return `<h1>${easy ? '어떤 비밀번호가<br>필요하세요?' : '금고'}</h1>
<label class="search">${easy ? '이름으로 찾기' : '<span class="sr">찾기</span>'}<input id="q" type="search" placeholder="예: 은행, 와이파이" value="${esc(ui.q)}"></label>
<div id="list">${listHtml()}</div>
<button class="primary" data-a="edit">${easy ? '새 비밀번호 적어 두기' : '새 항목 추가'}</button>`;
  },
  item() {
    const i = item(); if (!i) return views.vault();
    const d = V.certDays(i), names = S.data.recipients.filter((r) => i.recipientIds.includes(r.id)).map((r) => r.name);
    const f = (label, value, k) => value ? `<div class="field"><div class="grow"><small>${label}</small><span>${value}</span></div>${k ? `<button class="text" data-a="copy" data-k="${k}">복사</button>` : ''}</div>` : '';
    return `<header class="bar">${back('vault', '목록으로')}<span class="av" aria-hidden="true">${esc([...i.name][0] || '?')}</span>
<div class="grow"><h1 class="small">${esc(i.name)}</h1><small>${esc(i.cat)} · ${new Date(i.updated).toLocaleDateString('ko-KR')} 수정</small></div></header>
${d !== null && d <= 30 ? `<p class="note warn"><b>공동인증서가 ${d < 0 ? '만료되었습니다' : `${d}일 뒤 만료됩니다`}.</b> 갱신한 뒤 날짜를 바꿔 주세요.</p>` : ''}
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
<label>분류<select name="cat">${CATS.map((c) => `<option ${c === i.cat ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
<label>아이디<input name="user" value="${esc(i.user)}" autocomplete="off" autocapitalize="off"></label>
<label>비밀번호<span class="inline"><input name="pass" type="text" value="${esc(i.pass)}" autocomplete="off" autocapitalize="off"><button type="button" class="ghost" data-a="gen">새로 만들기</button></span></label>
<label>주소 (선택)<input name="url" type="url" value="${esc(i.url)}" placeholder="https://"></label>
<fieldset><legend>로그인 방법</legend>${METHODS.map((m) => chk('methods', m, i.methods.includes(m), m)).join('')}</fieldset>
<label>공동인증서 만료일 (선택)<input name="certExpiry" type="date" value="${esc(i.certExpiry)}"></label>
<fieldset><legend>내가 없을 때 받는 사람</legend>${S.data.recipients.map((r) => chk('rcp', r.id, i.recipientIds.includes(r.id), r.name)).join('') || '<p class="muted">전달 탭에서 받는 사람을 먼저 추가하세요.</p>'}</fieldset>
${chk('shared', '1', i.shared, '가족 공유함에 표시')}
<label>받는 사람에게 남기는 말 (선택)<textarea name="note" rows="3" placeholder="예: 해지 전에 잔액부터 확인">${esc(i.note)}</textarea></label>
<button class="primary">저장</button></form>`;
  },
  family() {
    const shared = S.data.items.filter((i) => i.shared);
    return `<h1>가족 공유함</h1><p class="sub">와이파이·도어락·구독처럼 같이 쓰는 것만 모아 둡니다. 항목 수정에서 “가족 공유함에 표시”를 켜면 여기에 나옵니다.</p>
${shared.length ? `<div class="card list">${shared.map((i) => `<div class="row"><button class="grow plain" data-a="open" data-id="${i.id}"><b>${esc(i.name)}</b><small>${esc(i.cat)}</small></button>
<button class="text" data-a="copyOf" data-id="${i.id}">복사</button></div>`).join('')}</div>
<button class="primary" data-a="sharedBundle">공유 꾸러미 만들기</button>
<p class="muted">기기 사이 자동 동기화는 없습니다. 내용이 바뀌면 꾸러미를 새로 만들어 가족에게 보내세요.</p>` : '<p class="empty">아직 공유한 항목이 없어요.</p>'}
${outPanel()}`;
  },
  handover() {
    const { settings: st, recipients, items } = S.data;
    return `<h1>전달 설정</h1><p class="sub">받는 사람마다 꾸러미 파일과 코드를 만들어 미리 전해 둡니다.</p>
<section class="card pad"><h2>안부 확인 주기</h2><div class="four">${[30, 60, 90, 180].map((d) =>
  `<button class="${st.days === d ? 'on' : ''}" aria-pressed="${st.days === d}" data-a="days" data-id="${d}">${d}일</button>`).join('')}</div></section>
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
    return `<h1>설정</h1>
<div class="card list"><button class="row" data-a="easyOn"><span class="grow"><b>쉬운 모드</b><small>큰 글씨와 단순한 화면</small></span></button>
<button class="row" data-a="lock"><span class="grow"><b>지금 잠그기</b><small>5분 동안 쓰지 않으면 자동으로 잠깁니다</small></span></button></div>
<h2>이 기기에서 빠르게 열기</h2>
${bioOk() ? `<div class="card list"><button class="row" data-a="${quick.bio ? 'bioOff' : 'bioOn'}"><span class="grow"><b>Face ID·지문으로 열기</b><small>${quick.bio ? '누르면 끕니다' : '가장 안전하고 편한 방법입니다'}</small></span><span class="tag">${quick.bio ? '켜짐' : '꺼짐'}</span></button></div>` : ''}
${quick.pin ? '<div class="card list"><button class="row" data-a="pinOff"><span class="grow"><b>간편 암호 (숫자 6자리)</b><small>누르면 끕니다</small></span><span class="tag">켜짐</span></button></div>'
    : '<div class="card list"><button class="row" data-a="go" data-id="pinSetup"><span class="grow"><b>간편 암호 (숫자 6자리)</b><small>아이폰처럼 숫자판으로 엽니다</small></span><span class="tag">꺼짐</span></button></div>'}
<h2>가져오기·내보내기</h2>
<div class="card list"><label class="row filelabel"><span class="grow"><b>CSV에서 가져오기</b><small>크롬·엣지 등에서 내보낸 비밀번호 파일</small></span><input type="file" accept=".csv,text/csv" data-imp="csv"></label>
<button class="row" data-a="backup"><span class="grow"><b>백업 파일 내보내기</b><small>잠긴 채로 저장됩니다. 복구 키나 마스터 비밀번호로만 열립니다</small></span></button>
<label class="row filelabel"><span class="grow"><b>백업 파일 불러오기</b><small>지금 금고를 백업 내용으로 바꿉니다</small></span><input type="file" accept=".json,application/json" data-imp="backup"></label></div>
<form data-f="password" class="card pad stack"><h2>마스터 비밀번호 ${S.pw ? '바꾸기' : '추가 (선택)'}</h2>
<p class="muted">정해 두면 새 폰이나 백업 파일을 복구 키 대신 비밀번호로도 열 수 있습니다.</p>
<label>새 비밀번호 (10자 이상)<input name="pw" type="password" minlength="10" required autocomplete="new-password"></label>
<label>한 번 더<input name="pw2" type="password" minlength="10" required autocomplete="new-password"></label>
<button class="ghost">저장</button></form>
<button class="ghost danger" data-a="wipe">이 기기에서 금고 삭제</button>${VER}`;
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
  else if (ui.newRk) h = vRk();
  else if (!blob) h = vWelcome();
  else if (!S) h = vLock();
  else {
    if (!views[ui.view] || (easy && !['vault', 'item', 'edit'].includes(ui.view))) ui.view = easy ? 'vault' : 'home';
    h = `<main>${views[ui.view]()}</main>${easy ? '<footer><button class="link" data-a="easyOff">일반 화면으로 돌아가기</button></footer>' : nav()}`;
  }
  $app.innerHTML = h;
  window.scrollTo(0, 0);
  idle();
}

async function bundleFor(items, to) {
  const { code, file } = await V.makeBundle(items, { to, from: '', message: S.data.settings.message });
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
  rkDone: () => { ui.newRk = null; go('home'); },
  // 금고는 간편 암호를 다 정한 뒤에야 저장한다. 그 전에 그만두면 아무것도 남지 않는다.
  async start() { const r = await V.createVault(); S = r.session; ui.newRk = r.recoveryKey; go('pinSetup'); },
  cancelStart: () => lock(),
  pinLater: () => { quick.asked = true; saveQuick(); go('home'); },
  lockTo: (id) => { ui.lockMode = id; ui.pin = ''; render(); },
  async key(id) {
    if (ui.pinBusy) return;
    if (id === 'del') ui.pin = ui.pin.slice(0, -1); else if (ui.pin.length < 6) ui.pin += id;
    paintDots();
    if (ui.pin.length < 6) return;
    const pin = ui.pin; ui.pin = ''; ui.pinBusy = true;
    try { await (S ? pinSetupDone(pin) : pinUnlock(pin)); } finally { ui.pinBusy = false; }
  },
  async bioUnlock() {
    try { S = await V.openWith(blob, await V.keyUnwrap(quick.bio.box, await prfGet())); go('home'); }
    catch { toast('생체 인증으로 열지 못했어요. 다른 방법으로 열어 주세요'); }
  },
  async bioOn() {
    const salt = rand(32);
    try {
      const c = await navigator.credentials.create({ publicKey: {
        challenge: rand(32), rp: { name: '가족 금고' }, user: { id: rand(16), name: '가족 금고', displayName: '가족 금고' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        extensions: { prf: { eval: { first: salt } } },
      } });
      const ext = c.getClientExtensionResults().prf;
      if (!ext?.enabled && !ext?.results?.first) return toast('이 기기·브라우저는 생체 인증으로 열기를 지원하지 않습니다');
      quick.bio = { id: b64(c.rawId), salt: b64(salt) };
      // 등록할 때 열쇠를 바로 주지 않는 기기는 한 번 더 인증해서 받는다.
      const secret = ext.results?.first ? new Uint8Array(ext.results.first) : await prfGet();
      quick.bio.box = await V.keyWrap(S.dekRaw, secret);
      saveQuick(); toast('이제 Face ID·지문으로 열 수 있습니다');
    } catch (e) { console.warn(e); delete quick.bio; toast('생체 인증을 켜지 못했어요'); }
    render();
  },
  bioOff() {
    if (!S.pw && !quick.pin) return toast('Face ID를 끄려면 먼저 간편 암호나 마스터 비밀번호를 설정해 주세요');
    delete quick.bio; saveQuick(); render();
  },
  pinOff() {
    if (!S.pw && !quick.bio) return toast('간편 암호를 끄려면 먼저 Face ID나 마스터 비밀번호를 설정해 주세요');
    delete quick.pin; saveQuick(); render();
  },
  lock,
  gen: () => { document.querySelector('[name=pass]').value = V.genPassword(); },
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
  backup: () => download(`가족금고-백업-${new Date().toISOString().slice(0, 10)}.json`, blob),
  wipe() {
    if (!confirm('이 기기의 금고를 완전히 삭제합니다. 백업이 없으면 되찾을 수 없습니다. 계속할까요?')) return;
    localStorage.removeItem(KEY); blob = null; clearQuick(); lock();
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
    if (ui.lockMode === 'rk') toast('복구 키로 열었습니다. 새 간편 암호를 정해 주세요');
    go(quick.pin || (S.pw && quick.asked) ? 'home' : 'pinSetup');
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
  async recipient(fd) {
    S.data.recipients.push({ id: crypto.randomUUID(), name: fd.get('name').trim(), contact: fd.get('contact').trim() });
    await save(); render();
  },
  async password(fd) {
    const pw = samePw(fd); if (!pw) return;
    await V.changePassword(S, pw); await save(); toast('마스터 비밀번호를 저장했습니다'); render();
  },
};

async function importFile(kind, file) {
  try {
    if (kind === 'csv') {
      const items = V.csvToItems(await file.text());
      S.data.items.push(...items); await save(); toast(`${items.length}개를 가져왔어요`); return go('vault');
    }
    const b = JSON.parse(await file.text());
    if (b?.v !== 1 || !b.rk || !b.data) throw new Error('백업 파일이 아닙니다');
    if (blob && !confirm('지금 금고를 이 백업으로 바꿉니다. 계속할까요?')) return;
    localStorage.setItem(KEY, JSON.stringify(b)); blob = b; clearQuick(); lock();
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
});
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
