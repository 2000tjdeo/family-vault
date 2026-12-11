// 실행: node vault.test.mjs
import assert from 'node:assert/strict';
import * as V from './vault.js';

const { session } = await V.createVault('correct horse battery');
const recoveryKey = await V.addRecovery(session);
session.data.items.push(V.newItem({ name: '은행', pass: 'p@ss', recipientIds: ['r1'] }));
const blob = JSON.parse(JSON.stringify(await V.toBlob(session)));
assert.ok(!JSON.stringify(blob).includes('p@ss'), '저장본에 평문이 없어야 한다');

assert.equal((await V.unlock(blob, 'correct horse battery')).data.items[0].pass, 'p@ss');
await assert.rejects(V.unlock(blob, 'wrong password'), '틀린 비밀번호는 거부');
assert.equal((await V.unlock(blob, recoveryKey.toLowerCase().replaceAll('-', ' '), true)).data.items[0].name, '은행');
await assert.rejects(V.unlock(blob, V.newCode(), true), '틀린 복구 키는 거부');

await V.changePassword(session, 'new password 123');
const blob2 = await V.toBlob(session);
await assert.rejects(V.unlock(blob2, 'correct horse battery'), '바꾼 뒤 옛 비밀번호는 거부');
assert.equal((await V.unlock(blob2, 'new password 123')).data.items.length, 1);
assert.equal((await V.unlock(blob2, recoveryKey, true)).data.items.length, 1, '복구 키는 그대로 유효');

const bare = await V.createVault();
const bareBlob = await V.toBlob(bare.session);
await assert.rejects(V.unlock(bareBlob, ''), '비밀번호 없는 금고는 비밀번호로 못 연다');
await assert.rejects(V.unlock(bareBlob, V.newCode(), true), '복구 키를 안 만든 금고는 복구 키로 못 연다');
bare.session.bio = { id: 'x', salt: 'y', box: await V.keyWrap(bare.session.dekRaw, new Uint8Array(32)) };
const bareBlob2 = JSON.parse(JSON.stringify(await V.toBlob(bare.session)));
assert.equal((await V.openWith(bareBlob2, await V.keyUnwrap(bareBlob2.bio.box, new Uint8Array(32)))).bio.id, 'x', '생체 포장은 백업에 함께 들어간다');

const dev = await V.newDeviceKey(), pinBox = await V.pinWrap(session.dekRaw, '482915', dev);
assert.equal((await V.openWith(blob2, await V.pinUnwrap(pinBox, '482915', dev))).data.items.length, 1, 'PIN으로 열림');
await assert.rejects(V.pinUnwrap(pinBox, '482916', dev), '틀린 PIN은 거부');
await assert.rejects(V.pinUnwrap(pinBox, '482915', await V.newDeviceKey()), '다른 기기 열쇠로는 PIN이 맞아도 거부');
const prf = crypto.getRandomValues(new Uint8Array(32)), bioBox = await V.keyWrap(session.dekRaw, prf);
assert.equal((await V.openWith(blob2, await V.keyUnwrap(bioBox, prf))).data.items.length, 1, '생체 비밀로 열림');
await assert.rejects(V.keyUnwrap(bioBox, crypto.getRandomValues(new Uint8Array(32))), '다른 생체 비밀은 거부');

const { code, file } = await V.makeBundle(session.data.items, { to: '배우자', message: '안녕' });
assert.equal((await V.openBundle(file, code)).items[0].pass, 'p@ss');
await assert.rejects(V.openBundle(file, V.newCode()), '틀린 코드는 거부');
await assert.rejects(V.openBundle(blob2, code), '금고 백업은 꾸러미가 아님');

const now = Date.parse('2026-12-11');
assert.equal(V.daysLeft({ days: 90, lastCheckin: now - 67 * 864e5 }, now), 23);
assert.equal(V.certDays({ certExpiry: '2026-12-23' }, now), 12);
const al = V.alerts({ items: [
  V.newItem({ name: 'a' }), V.newItem({ name: 'b', certExpiry: '2026-12-23', recipientIds: ['r1'] }),
  V.newItem({ name: 'c', recipientIds: ['r1'] }),
] }, now);
assert.deepEqual(al.map((x) => [x.name, x.text]), [['b', '인증서 만료 12일 전'], ['a', '받는 사람 없음']]);

const items = V.csvToItems('﻿name,url,username,password,note\r\n"A, Inc",https://a.com,me,"p""q,1","line1\nline2"\n,https://b.com,you,pw2,\n');
assert.equal(items.length, 2);
assert.deepEqual([items[0].name, items[0].pass, items[0].note], ['A, Inc', 'p"q,1', 'line1\nline2']);
assert.equal(items[1].name, 'https://b.com');
assert.throws(() => V.csvToItems('a,b\n1,2'), /password/);
const ko = V.csvToItems('이름,계정,비밀번호,메모,태그,생성됨,확인필요,다른후보\n은행,me,pw1,메모1,금융,2024-01-01,,\n쇼핑,you,pw2,,,2024-02-02,예,pw-old\n');
assert.deepEqual([ko[0].name, ko[0].user, ko[0].pass, ko[0].cat, ko[0].note], ['은행', 'me', 'pw1', '금융', '메모1\n생성됨: 2024-01-01']);
assert.equal(ko[1].cat, '기타');
assert.equal(ko[1].note, '생성됨: 2024-02-02\n확인필요: 예\n다른후보: pw-old');

const cd = V.cleanData({ items: [{ id: 'a', name: 7, methods: 'x', recipientIds: ['r', 1], shared: 1 }], recipients: [{ id: 'r', name: '배우자' }], settings: { days: '60' } });
assert.deepEqual([cd.items[0].name, cd.items[0].methods, cd.items[0].recipientIds, cd.items[0].shared, cd.settings.days], ['7', [], ['r', '1'], true, 60]);
assert.throws(() => V.cleanData({ items: 'no' }), /금고 내용/);
assert.throws(() => V.cleanData(null), /금고 내용/);

const old = { items: [V.newItem({ name: 'x', note: '메모\n태그: 여행\n생성됨: 2024' }), V.newItem({ name: 'y', note: '태그: 금융' }), V.newItem({ name: 'z' })], settings: V.DEFAULTS() };
assert.equal(V.tagsToCats(old), 2);
assert.deepEqual(old.items.map((i) => [i.cat, i.note]), [['여행', '메모\n생성됨: 2024'], ['금융', ''], ['기타', '']]);
assert.ok(old.settings.cats.includes('여행') && old.settings.cats.filter((c) => c === '금융').length === 1, '새 분류만 목록에 더한다');
assert.equal((await V.openWith({ ...blob2, data: (await V.toBlob({ ...session, data: { items: [], recipients: [], settings: { days: 60 } } })).data }, session.dekRaw)).data.settings.lockMin, 5, '예전 금고는 기본값으로 채운다');
assert.doesNotMatch(V.genPassword(200, false), /[^a-zA-Z0-9]/);
assert.equal(V.alerts({ items: [V.newItem({ name: 'b', certExpiry: '2026-12-23', recipientIds: ['r'] })], settings: { certDays: 7 } }, now).length, 0, '알림 기준일을 따른다');

const pw = V.genPassword(24);
assert.equal(pw.length, 24);
assert.notEqual(pw, V.genPassword(24));
assert.match(V.newCode(), /^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/);
console.log('ok');
