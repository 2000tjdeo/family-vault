// 금고의 암호화와 데이터 로직. 화면 코드 없이 Node에서도 그대로 돈다 (vault.test.mjs).
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const DAY = 864e5;

// ponytail: PBKDF2-SHA256 60만 회(OWASP 권고치). 브라우저 내장이라 의존성이 없다.
// GPU 공격 내성이 더 필요해지면 Argon2id(WASM)로 바꾸고 blob.v를 올린다.
export const ITER = 600000;

async function kek(secret, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, bytes) {
  const iv = rand(12);
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)) };
}
async function open(key, box) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
}
async function wrap(secret, raw) {
  const salt = rand(16);
  return { salt: b64(salt), ...(await seal(await kek(secret, salt), raw)) };
}
const unwrap = async (secret, w) => open(await kek(secret, unb64(w.salt)), w);
const importDek = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

// 헷갈리는 글자(0/O, 1/I)를 뺀 32자. 24자 = 120비트.
const A32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => [...rand(24)].map((b) => A32[b & 31]).join('').match(/.{4}/g).join('-');
const norm = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');

// 사용자가 설정에서 바꿀 수 있는 값의 기본값. 예전 금고에 없는 항목은 열 때 이 값으로 채운다.
export const DEFAULTS = () => ({
  days: 90, lastCheckin: Date.now(), easy: false, message: '', ownerName: '',
  cats: ['금융', '포털·메일', '쇼핑', '구독', '통신', '집', '기타'],
  methods: ['비밀번호', '공동인증서', '간편인증', 'OTP', '패스키'],
  lockMin: 5, certDays: 30, genLen: 20, genSym: true,
});
export const emptyData = () => ({ items: [], recipients: [], family: [], settings: DEFAULTS() });
// 항목이 쓰는 분류가 목록에 없으면 목록에 더한다 (가져오기·옮기기 뒤에 부른다).
export function syncCats(data) {
  for (const it of data.items) if (it.cat && !data.settings.cats.includes(it.cat)) data.settings.cats.push(it.cat);
}
// 예전 가져오기는 CSV의 태그를 메모에 "태그: 값"으로 넣었다. 그 줄을 분류로 옮긴다. 옮긴 개수를 돌려준다.
export function tagsToCats(data) {
  let n = 0;
  for (const it of data.items) {
    const m = it.note.match(/^태그: (.+)$/m);
    if (!m) continue;
    it.cat = m[1].trim(); it.note = it.note.replace(/^태그: .+\n?/m, '').trimEnd(); n++;
  }
  syncCats(data);
  return n;
}
// 밖에서 들어온 금고 내용(옮겨 붙여넣기)을 앱이 기대하는 모양으로 맞춘다. 모양이 아니면 예외.
export function cleanData(d) {
  if (!d || !Array.isArray(d.items)) throw new Error('금고 내용이 아닙니다');
  const str = (v) => (v == null ? '' : String(v)), list = (v) => (Array.isArray(v) ? v.map(str) : []);
  const base = emptyData();
  return {
    items: d.items.map((i) => newItem({
      id: str(i.id) || crypto.randomUUID(), name: str(i.name) || '이름 없음', cat: str(i.cat) || '기타', url: str(i.url), user: str(i.user),
      pass: str(i.pass), methods: list(i.methods), certExpiry: str(i.certExpiry), recipientIds: list(i.recipientIds),
      shared: !!i.shared, note: str(i.note), updated: Number(i.updated) || Date.now(),
    })),
    recipients: (Array.isArray(d.recipients) ? d.recipients : []).map((r) => ({ id: str(r.id), name: str(r.name), contact: str(r.contact) })),
    family: (Array.isArray(d.family) ? d.family : []).map((f) => ({ id: str(f.id), name: str(f.name), pub: str(f.pub) })).filter((f) => f.pub),
    ...(d.identity?.pub && d.identity?.priv ? { identity: { pub: str(d.identity.pub), priv: d.identity.priv } } : {}),
    settings: {
      ...base.settings, days: Number(d.settings?.days) || 90, message: str(d.settings?.message), ownerName: str(d.settings?.ownerName),
      cats: list(d.settings?.cats).filter(Boolean).length ? list(d.settings.cats).filter(Boolean) : base.settings.cats,
      methods: list(d.settings?.methods).filter(Boolean).length ? list(d.settings.methods).filter(Boolean) : base.settings.methods,
    },
  };
}
export const newItem = (f = {}) => ({
  id: crypto.randomUUID(), name: '', cat: '기타', url: '', user: '', pass: '', methods: [],
  certExpiry: '', recipientIds: [], shared: false, note: '', updated: Date.now(), ...f,
});

// 데이터 키(DEK) 하나를 여러 열쇠로 각각 감싼다: 기기 전용 간편 암호, 생체 인증(bio),
// 그리고 원할 때만 만드는 마스터 비밀번호(pw)와 복구 키(rk).
export async function createVault(password = '') {
  const dekRaw = rand(32);
  const session = {
    dekRaw, dek: await importDek(dekRaw),
    pw: password ? await wrap(password, dekRaw) : null, rk: null, bio: null, data: emptyData(),
  };
  return { session };
}
export async function addRecovery(s) {
  const code = newCode();
  s.rk = await wrap(norm(code), s.dekRaw);
  return code;
}
export async function toBlob(s) {
  return { v: 1, pw: s.pw, rk: s.rk, bio: s.bio, data: await seal(s.dek, enc.encode(JSON.stringify(s.data))) };
}
// 비밀번호나 복구 키가 틀리면 예외를 던진다 (AES-GCM 인증 실패).
export async function unlock(blob, secret, useRecovery = false) {
  const w = useRecovery ? blob.rk : blob.pw;
  if (!w) throw new Error('이 금고에는 그 열쇠가 없습니다');
  return openWith(blob, await unwrap(useRecovery ? norm(secret) : secret, w));
}
export async function openWith(blob, dekRaw) {
  const dek = await importDek(dekRaw);
  const data = JSON.parse(dec.decode(await open(dek, blob.data)));
  data.settings = { ...DEFAULTS(), ...data.settings };
  data.family ??= [];
  return { dekRaw, dek, pw: blob.pw, rk: blob.rk, bio: blob.bio || null, data };
}

// ── 이 기기에서만 쓰는 빠른 열기 ──────────────────────────────────
// 6자리 숫자는 100만 가지뿐이라 그것만으로 잠그면 금방 뚫린다. 그래서 꺼낼 수 없는(non-extractable)
// 기기 열쇠로 한 번 더 감싼다. 이 포장은 금고 백업에 넣지 않으므로, 백업 파일이 새도 PIN 대입은 불가능하다.
// ponytail: 기기 자체를 통째로 가져간 공격자까지는 못 막는다. 그 수준이 필요하면 PIN 대신 생체 인증만 쓴다.
export const newDeviceKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export async function pinWrap(dekRaw, pin, deviceKey) {
  return seal(deviceKey, enc.encode(JSON.stringify(await wrap(pin, dekRaw))));
}
export async function pinUnwrap(box, pin, deviceKey) {
  return unwrap(pin, JSON.parse(dec.decode(await open(deviceKey, box))));
}
// 생체 인증(패스키 PRF)이 내주는 32바이트 비밀로 감싼다.
export const keyWrap = async (dekRaw, secret32) => seal(await importDek(secret32), dekRaw);
export const keyUnwrap = async (box, secret32) => open(await importDek(secret32), box);
export async function changePassword(s, password) { s.pw = await wrap(password, s.dekRaw); }

// 전달 꾸러미: 고른 항목만 일회용 코드로 잠근 파일. 받는 사람은 파일과 코드가 모두 있어야 연다.
export async function makeBundle(items, meta) {
  const code = newCode(), salt = rand(16);
  const body = enc.encode(JSON.stringify({ ...meta, made: Date.now(), items }));
  return { code, file: { v: 1, kind: 'bundle', salt: b64(salt), ...(await seal(await kek(norm(code), salt), body)) } };
}
export async function openBundle(file, code) {
  if (file?.kind !== 'bundle') throw new Error('꾸러미 파일이 아닙니다');
  return JSON.parse(dec.decode(await open(await kek(norm(code), unb64(file.salt)), file)));
}

export const daysLeft = (st, now = Date.now()) => st.days - Math.floor((now - st.lastCheckin) / DAY);
export const certDays = (it, now = Date.now()) =>
  it.certExpiry ? Math.ceil((Date.parse(it.certExpiry) - now) / DAY) : null;
export function alerts(data, now = Date.now()) {
  const out = [], limit = data.settings?.certDays ?? 30;
  for (const it of data.items) {
    const d = certDays(it, now);
    if (d !== null && d <= limit) out.push({ id: it.id, name: it.name, warn: true, text: d < 0 ? '인증서 만료됨' : `인증서 만료 ${d}일 전` });
    else if (!it.recipientIds.length) out.push({ id: it.id, name: it.name, warn: false, text: '받는 사람 없음' });
  }
  return out.sort((a, b) => b.warn - a.warn);
}

export function genPassword(n = 20, symbols = true) {
  const A = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' + (symbols ? '!@#$%^&*-_' : '');
  const limit = 256 - (256 % A.length); // 나머지 편향을 없애려고 limit 이상은 버린다
  let out = '';
  while (out.length < n) for (const b of rand(n * 2)) if (b < limit && out.length < n) out += A[b % A.length];
  return out;
}

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else q = false;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}
// 크롬·엣지·대부분의 관리자가 내보내는 name,url,username,password,note 형식과 한글 머리글을 받는다.
// 모르는 열(태그, 확인필요 등)은 버리지 않고 "열 이름: 값"으로 메모 끝에 붙인다.
const COLS = {
  name: ['name', 'title', '이름', '사이트'], url: ['url', 'website', '주소'],
  user: ['username', 'login', 'account', '계정', '아이디'], pass: ['password', '비밀번호', '암호'], note: ['note', 'notes', '메모'],
  cat: ['category', 'folder', 'tag', 'tags', '분류', '태그'],
};
export function csvToItems(text) {
  const [head = [], ...rows] = parseCsv(text);
  const keys = head.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, keys.findIndex((h) => names.includes(h))]));
  if (at.pass < 0) throw new Error('비밀번호(password) 열이 없습니다');
  const known = new Set(Object.values(at));
  return rows.map((r) => {
    const extra = head.map((h, i) => (!known.has(i) && r[i]?.trim() ? `${h.trim()}: ${r[i].trim()}` : '')).filter(Boolean);
    return newItem({
      name: r[at.name] || r[at.url] || '이름 없음', cat: r[at.cat]?.trim() || '기타', url: r[at.url] || '', user: r[at.user] || '', pass: r[at.pass] || '',
      note: [r[at.note] || '', ...extra].filter(Boolean).join('\n'), methods: ['비밀번호'],
    });
  });
}

// ── 가족끼리 주고받는 내용 ─────────────────────────────────────────
// 서버 없이, 메신저로 보내는 링크 안에 잠긴 내용을 담는다. 금고마다 열쇠 쌍(ECDH P-256)이 하나 있고,
// 보내는 사람의 개인 열쇠와 받는 사람의 공개 열쇠로 만든 열쇠로 잠근다. 그래서 받는 사람만 열 수 있고,
// 연결된 가족이 보낸 것인지도 함께 확인된다. 메신저 회사는 링크를 봐도 내용을 알 수 없다.
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const b64url = (t) => b64(enc.encode(t)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (t) => dec.decode(unb64(String(t).replace(/-/g, '+').replace(/_/g, '/')));

export async function ensureIdentity(data) {
  data.family ??= [];
  if (data.identity) return;
  const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  data.identity = { pub: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), priv: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}
async function sharedKey(data, theirPub, salt) {
  const mine = await crypto.subtle.importKey('jwk', data.identity.priv, EC, false, ['deriveBits']);
  const theirs = await crypto.subtle.importKey('raw', unb64(theirPub), EC, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256);
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('family-vault-msg-1') }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// 초대는 잠그지 않는다: 이름과 공개 열쇠뿐이다. reply는 "초대에 대한 답"이라는 표시.
export const inviteMsg = (data, name, reply = false) => b64url(JSON.stringify({ v: 1, t: 'invite', name, pub: data.identity.pub, reply }));
// type: 'req'(비밀번호 물어보기) | 'pw'(비밀번호 보내기)
export async function sealMsg(data, toPub, type, body) {
  const salt = rand(16);
  const box = await seal(await sharedKey(data, toPub, salt), enc.encode(JSON.stringify({ ...body, type, at: Date.now() })));
  return b64url(JSON.stringify({ v: 1, t: 'x', from: data.identity.pub, salt: b64(salt), ...box }));
}
export async function openMsg(data, text) {
  let m;
  try { m = JSON.parse(unb64url(text)); } catch { throw new Error('알 수 없는 내용입니다'); }
  if (m?.t === 'invite') {
    await crypto.subtle.importKey('raw', unb64(m.pub), EC, false, []); // 올바른 공개 열쇠가 아니면 여기서 실패한다
    return { type: 'invite', name: String(m.name || '가족').slice(0, 30), pub: String(m.pub), reply: !!m.reply };
  }
  const member = data.family.find((f) => f.pub === m?.from);
  if (!member) throw new Error('연결되지 않은 사람이 보낸 내용입니다');
  let body;
  try { body = JSON.parse(dec.decode(await open(await sharedKey(data, m.from, unb64(m.salt)), m))); }
  catch { throw new Error('내게 온 내용이 아니거나 내용이 손상되었습니다'); }
  return { ...body, member };
}
// 서로의 화면에 같은 숫자가 보이면, 중간에서 누가 링크를 바꿔치기하지 않은 것이다.
export async function pairCode(pubA, pubB) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode([pubA, pubB].sort().join('|'))));
  return String(((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000).padStart(6, '0');
}
