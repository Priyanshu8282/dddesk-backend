// Part: Study Tools (student app). Notes, habits, focus sessions and exam dates are the student's own private data:
// saved to the database, isolated between students, and never reachable by the owner or staff.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./lib');
const { api, P, U } = L;

module.exports = (H) => {
  const { ctx, ok, expectStatus, data, msg, T, stu } = H;
  const MOBILES = ['9811106161', '9811106162'];
  const tok = {};
  const call = (who, method, path, body) => api(method, P('/study-tools' + path), { token: who in tok ? tok[who] : T(who), body });
  const istKey = (ms = Date.now()) => new Date(ms + 330 * 60 * 1000).toISOString().slice(0, 10);
  const dayOffset = (n) => istKey(Date.now() + n * 86_400_000);

  test('160 study tools: two students of library 1 sign in', async () => {
    for (const [i, mobile] of MOBILES.entries()) {
      const c = await api('POST', P('/students/create-student'), { token: T('owner'), body: stu({ name: `Study Kid ${i + 1}`, mobile, planId: ctx.ids.plan, branchId: ctx.ids.branchA }) });
      ok(c, 'create student ' + mobile);
      const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: mobile, password: 'Stud#12345', libraryId: ctx.ids.library } });
      ok(l, 'login ' + mobile);
      tok[`s${i + 1}`] = l.body.token;
      assert.ok(tok[`s${i + 1}`], msg(l));
    }
  });

  test('161 study tools: habits persist (create, rename via PUT, tick, untick, delete)', async () => {
    const c = await call('s1', 'POST', '/habits', { name: 'Read 30 min', icon: '📚' });
    expectStatus(c, 201, 'create habit');
    const hid = data(c)._id;
    expectStatus(await call('s1', 'POST', '/habits', { name: '   ' }), 400, 'blank name');
    ok(await call('s1', 'PUT', `/habits/${hid}`, { name: 'Read 45 min', icon: '📖' }), 'rename');
    ok(await call('s1', 'POST', `/habits/${hid}/today`, { done: true }), 'tick');
    let list = data(await call('s1', 'GET', '/habits'));
    const h = list.find((x) => String(x._id) === String(hid));
    assert.equal(h.name, 'Read 45 min');
    assert.equal(h.icon, '📖');
    assert.equal(h.doneToday, true);
    assert.equal(h.streak, 1);
    assert.equal(h.last7.length, 7);
    assert.equal(h.last7[6].done, true, 'today is the last of the 7 dots');
    ok(await call('s1', 'POST', `/habits/${hid}/today`, { done: false }), 'untick');
    list = data(await call('s1', 'GET', '/habits'));
    assert.equal(list.find((x) => String(x._id) === String(hid)).doneToday, false);

    // another student cannot see, rename, tick or delete it
    assert.equal(data(await call('s2', 'GET', '/habits')).length, 0, 'student 2 sees no habits');
    expectStatus(await call('s2', 'PUT', `/habits/${hid}`, { name: 'hacked' }), 404, 'rename other');
    expectStatus(await call('s2', 'POST', `/habits/${hid}/today`, { done: true }), 404, 'tick other');
    expectStatus(await call('s2', 'DELETE', `/habits/${hid}`), 404, 'delete other');

    ok(await call('s1', 'DELETE', `/habits/${hid}`), 'delete');
    assert.equal(data(await call('s1', 'GET', '/habits')).length, 0, 'deleted habit is gone');
  });

  test('162 study tools: focus sessions are saved, summed per IST day and idempotent on clientId', async () => {
    const empty = data(await call('s1', 'GET', '/focus'));
    assert.deepEqual(empty.today, { date: istKey(), minutes: 0, sessions: 0 });
    assert.equal(empty.days.length, 14);
    assert.equal(empty.streak, 0);

    const a = await call('s1', 'POST', '/focus/sessions', { minutes: 25, clientId: 'fs-1', endedAt: new Date().toISOString() });
    expectStatus(a, 201, 'log 1');
    assert.equal(data(a).day, istKey());
    const again = await call('s1', 'POST', '/focus/sessions', { minutes: 25, clientId: 'fs-1' });
    ok(again, 'retry');
    assert.equal(String(data(again)._id), String(data(a)._id), 'same clientId returns the same session, no duplicate');
    ok(await call('s1', 'POST', '/focus/sessions', { minutes: 50, clientId: 'fs-2' }), 'log 2');

    expectStatus(await call('s1', 'POST', '/focus/sessions', { minutes: 0 }), 400, 'zero minutes');
    expectStatus(await call('s1', 'POST', '/focus/sessions', { minutes: 601 }), 400, 'too long');
    expectStatus(await call('s1', 'POST', '/focus/sessions', { minutes: 25, endedAt: new Date(Date.now() + 3_600_000).toISOString() }), 400, 'future');
    expectStatus(await call('s1', 'POST', '/focus/sessions', { minutes: 25, endedAt: new Date(Date.now() - 90 * 86_400_000).toISOString() }), 400, 'too old');

    // the one-time upload of the old on-device log: idempotent per day, future days skipped
    const imp = { days: [{ date: dayOffset(-1), minutes: 40, sessions: 2 }, { date: dayOffset(-2), minutes: 25, sessions: 1 }, { date: dayOffset(3), minutes: 10, sessions: 1 }] };
    const i1 = await call('s1', 'POST', '/focus/import', imp);
    ok(i1, 'import');
    assert.deepEqual(data(i1), { imported: 2, skipped: 1 });
    ok(await call('s1', 'POST', '/focus/import', imp), 'import again');
    expectStatus(await call('s1', 'POST', '/focus/import', { days: [{ date: '2026-02-30', minutes: 5, sessions: 1 }] }), 400, 'impossible date');

    const st = data(await call('s1', 'GET', '/focus?days=7'));
    assert.deepEqual(st.today, { date: istKey(), minutes: 75, sessions: 2 }, msg({ status: 0, text: JSON.stringify(st) }));
    assert.equal(st.days.length, 7);
    assert.equal(st.days[6].date, istKey(), 'today last');
    assert.deepEqual(st.days[5], { date: dayOffset(-1), minutes: 40, sessions: 2 }, 'import not doubled');
    assert.deepEqual(st.week, { minutes: 140, sessions: 5 });
    assert.equal(st.streak, 3);
    expectStatus(await call('s1', 'GET', '/focus?days=500'), 400, 'days capped');

    const list = data(await call('s1', 'GET', '/focus/sessions?limit=10'));
    assert.equal(list.length, 4);
    assert.ok(!('clientId' in list[0]) && !('studentId' in list[0]), 'no internal fields');

    // isolation
    const other = data(await call('s2', 'GET', '/focus'));
    assert.equal(other.today.minutes, 0, 'student 2 sees none of student 1\'s focus time');
    assert.equal(data(await call('s2', 'GET', '/focus/sessions')).length, 0);
    expectStatus(await call('s2', 'DELETE', `/focus/sessions/${data(a)._id}`), 404, 'delete other');
    // the same clientId from another student is a separate session (keys are per student)
    expectStatus(await call('s2', 'POST', '/focus/sessions', { minutes: 25, clientId: 'fs-1' }), 201, 'own fs-1');
    assert.equal(data(await call('s1', 'GET', '/focus')).today.minutes, 75, 'student 1 unaffected');

    ok(await call('s1', 'DELETE', `/focus/sessions/${data(a)._id}`), 'delete own');
    assert.equal(data(await call('s1', 'GET', '/focus')).today.minutes, 50);
  });

  test('163 study tools: exams CRUD, import is idempotent, ownership enforced', async () => {
    const c = await call('s1', 'POST', '/exams', { name: 'Maths final', date: dayOffset(12), subject: 'Maths', clientId: 'ex-1' });
    expectStatus(c, 201, 'create exam');
    const e = data(c);
    assert.equal(e.name, 'Maths final');
    assert.equal(e.date, dayOffset(12));
    const dup = await call('s1', 'POST', '/exams', { name: 'Maths final', date: dayOffset(12), clientId: 'ex-1' });
    assert.equal(String(data(dup)._id), String(e._id), 'retry with the same clientId does not duplicate');
    expectStatus(await call('s1', 'POST', '/exams', { name: '', date: dayOffset(3) }), 400, 'blank name');
    expectStatus(await call('s1', 'POST', '/exams', { name: 'X', date: '2027-02-30' }), 400, 'impossible date');
    expectStatus(await call('s1', 'POST', '/exams', { name: 'X', date: '25/03/2027' }), 400, 'wrong format');

    const u = await call('s1', 'PUT', `/exams/${e._id}`, { name: 'Maths paper 1', date: dayOffset(10), notes: 'Chapters 1-6' });
    ok(u, 'update');
    assert.equal(data(u).name, 'Maths paper 1');
    assert.equal(data(u).notes, 'Chapters 1-6');

    const imp = { exams: [{ clientId: 'local-a', name: 'Physics', date: dayOffset(20) }, { clientId: 'local-b', name: 'English', date: dayOffset(-3) }] };
    assert.deepEqual(data(await call('s1', 'POST', '/exams/import', imp)), { imported: 2, skipped: 0 });
    assert.deepEqual(data(await call('s1', 'POST', '/exams/import', imp)), { imported: 0, skipped: 2 }, 'second upload is a no-op');

    const list = data(await call('s1', 'GET', '/exams'));
    assert.deepEqual(list.map((x) => x.name), ['English', 'Maths paper 1', 'Physics'], 'sorted by date');
    assert.ok(!('clientId' in list[0]) && !('studentId' in list[0]), 'no internal fields');

    assert.equal(data(await call('s2', 'GET', '/exams')).length, 0, 'student 2 sees none');
    expectStatus(await call('s2', 'PUT', `/exams/${e._id}`, { name: 'hacked' }), 404, 'update other');
    expectStatus(await call('s2', 'DELETE', `/exams/${e._id}`), 404, 'delete other');
    expectStatus(await call('s2', 'POST', '/exams', { name: 'Own', date: dayOffset(5), clientId: 'ex-1' }), 201, 'clientIds are per student');

    ok(await call('s1', 'DELETE', `/exams/${e._id}`), 'delete');
    expectStatus(await call('s1', 'DELETE', `/exams/${e._id}`), 404, 'delete twice');
    assert.equal(data(await call('s1', 'GET', '/exams')).length, 2);
  });

  test('164 study tools: owner and staff cannot reach any student study data', async () => {
    for (const who of ['owner', 'recA', 'mgr']) {
      for (const path of ['/notes', '/habits', '/focus', '/focus/sessions', '/exams']) {
        const r = await call(who, 'GET', path);
        assert.ok([401, 403].includes(r.status), `${who} GET ${path} must be refused: ${msg(r)}`);
      }
      const w = await call(who, 'POST', '/exams', { name: 'X', date: dayOffset(5) });
      assert.ok([401, 403].includes(w.status), `${who} cannot create: ${msg(w)}`);
      const f = await call(who, 'POST', '/focus/sessions', { minutes: 25 });
      assert.ok([401, 403].includes(f.status), `${who} cannot log focus: ${msg(f)}`);
    }
    const anon = await api('GET', P('/study-tools/exams'));
    assert.ok([401, 403].includes(anon.status), 'no token: ' + msg(anon));
  });
};
