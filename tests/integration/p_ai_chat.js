// Part: assistant chat history (owner/staff business assistant and student help assistant). Threads are saved with
// every chat call and are strictly per user and per library. GEMINI_API_KEY is empty here (lib.js), so the owner
// assistant answers with its rules and the student assistant with its fallback text — no network, no LLM.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./lib');
const { api, P, U } = L;

module.exports = (H) => {
  const { ctx, ok, expectStatus, data, msg } = H;
  const T = (k) => ctx.tokens[k];

  // the second library's owner (from p_security) does the bulk of the asking: the assistant allows 20 questions a minute
  // per user, and the first owner already asked several in the voice-assistant test
  test('170 owner assistant: chat calls are saved as threads; list, reopen, rename, delete, search', async () => {
    const owner = T('owner2') || T('owner');
    const ask = (prompt, conversationId) => api('POST', P('/ai/query'), { token: owner, body: { prompt, ...(conversationId ? { conversationId } : {}) } });

    const a1 = await ask('How many seats are free today?');
    ok(a1, 'first question');
    const first = data(a1);
    assert.match(first.conversationId, /^[a-f\d]{24}$/, 'a new thread is started');
    assert.equal(first.conversation.title, 'How many seats are free today?', 'titled from the question as typed');
    assert.equal(first.conversation.messageCount, 1);

    const a2 = data(await ask('Which students have pending fees?', first.conversationId));
    assert.equal(a2.conversationId, first.conversationId, 'the same thread continues');
    assert.equal(a2.conversation.messageCount, 2);
    assert.equal(a2.conversation.title, 'How many seats are free today?', 'the title stays the first question');

    const other = data(await ask('Give me today\'s business insights and action plan'));
    assert.notEqual(other.conversationId, first.conversationId, 'no id = a new thread');

    // a long first question is cut to a short one-line title
    const long = data(await ask(`Please   tell me\n${'about my library '.repeat(10)}`));
    assert.ok(long.conversation.title.length <= 60, long.conversation.title);
    assert.ok(!/\n|\s{2}/.test(long.conversation.title), 'one tidy line');

    const list = await api('GET', P('/ai/conversations'), { token: owner });
    ok(list, 'list');
    const ids = data(list).map((c) => c.id);
    assert.ok(ids.includes(first.conversationId) && ids.includes(other.conversationId));
    assert.equal(ids[0], long.conversationId, 'newest activity first');
    const row = data(list).find((c) => c.id === first.conversationId);
    assert.equal(row.messageCount, 2);
    assert.ok(row.lastMessageAt);

    const opened = await api('GET', P(`/ai/conversations/${first.conversationId}`), { token: owner });
    ok(opened, 'reopen');
    const msgs = data(opened).messages;
    assert.deepEqual(msgs.map((m) => m.prompt), ['How many seats are free today?', 'Which students have pending fees?'], 'oldest first');
    assert.ok(msgs.every((m) => typeof m.reply === 'string' && m.reply.length > 0 && m.createdAt));
    assert.ok(!/tokenHash/.test(opened.text), 'no confirmation secrets in history');

    const searched = data(await api('GET', P('/ai/conversations?search=insights'), { token: owner }));
    assert.ok(searched.some((c) => c.id === other.conversationId), 'found by title');
    assert.ok(searched.every((c) => /insights/i.test(c.title)), 'only matching titles');
    expectStatus(await api('GET', P('/ai/conversations?search=' + encodeURIComponent('.*')), { token: owner }), 200, 'regex characters are plain text');

    const renamed = await api('PATCH', P(`/ai/conversations/${first.conversationId}`), { token: owner, body: { title: 'Seats and fees' } });
    ok(renamed, 'rename');
    assert.equal(data(renamed).title, 'Seats and fees');
    expectStatus(await api('PATCH', P(`/ai/conversations/${first.conversationId}`), { token: owner, body: { title: '   ' } }), 400, 'empty name');
    const a3 = data(await ask('Whose membership expires this week?', first.conversationId));
    assert.equal(a3.conversation.title, 'Seats and fees', 'a name the user typed is kept');

    // the empty "new chat" stays out of the list until something is asked
    const fresh = await api('POST', P('/ai/conversations'), { token: owner, body: {} });
    expectStatus(fresh, 201, 'start a new chat');
    assert.ok(!data(await api('GET', P('/ai/conversations'), { token: owner })).some((c) => c.id === data(fresh).id), 'empty thread not listed');
    const intoFresh = data(await ask('Aaj kitne students aaye?', data(fresh).id));
    assert.equal(intoFresh.conversationId, data(fresh).id);
    assert.equal(intoFresh.conversation.title, 'Aaj kitne students aaye?');

    const del = await api('DELETE', P(`/ai/conversations/${other.conversationId}`), { token: owner });
    ok(del, 'delete');
    expectStatus(await api('GET', P(`/ai/conversations/${other.conversationId}`), { token: owner }), 404, 'deleted thread is gone');
    assert.ok(!data(await api('GET', P('/ai/conversations'), { token: owner })).some((c) => c.id === other.conversationId));
    expectStatus(await ask('Continue?', other.conversationId), 404, 'a deleted thread cannot be continued');
    expectStatus(await api('GET', P('/ai/conversations/not-an-id'), { token: owner }), 400, 'bad id');
  });

  test('171 assistant threads are private: other owners, staff and students cannot see or touch them', async () => {
    const owner = T('owner');
    const mine = data(await api('POST', P('/ai/query'), { token: owner, body: { prompt: 'Private owner question about dues' } }));
    const path = P(`/ai/conversations/${mine.conversationId}`);

    // another library's owner
    if (T('owner2')) {
      expectStatus(await api('GET', path, { token: T('owner2') }), 404, 'other library: read');
      expectStatus(await api('PATCH', path, { token: T('owner2'), body: { title: 'x' } }), 404, 'other library: rename');
      expectStatus(await api('DELETE', path, { token: T('owner2') }), 404, 'other library: delete');
      expectStatus(await api('POST', P('/ai/query'), { token: T('owner2'), body: { prompt: 'hi', conversationId: mine.conversationId } }), 404, 'other library: continue');
      const list2 = data(await api('GET', P('/ai/conversations'), { token: T('owner2') }));
      assert.ok(!list2.some((c) => c.id === mine.conversationId), 'not in the other owner\'s list');
    }

    // staff of the same library: their own threads only
    const staffRes = await api('GET', P('/ai/conversations'), { token: T('mgr') });
    if (staffRes.status === 200) {
      assert.ok(!data(staffRes).some((c) => c.id === mine.conversationId), 'the owner\'s threads are not in a staff list');
      expectStatus(await api('GET', path, { token: T('mgr') }), 404, 'staff cannot open the owner\'s thread');
      const st = data(await api('POST', P('/ai/query'), { token: T('mgr'), body: { prompt: 'Staff question about seats' } }));
      assert.ok(st.conversationId);
      assert.ok(!data(await api('GET', P('/ai/conversations'), { token: owner })).some((c) => c.id === st.conversationId), 'and the owner does not see the staff thread');
    }

    // students never reach the owner assistant
    const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: '9811100031', password: 'Stud#12345', libraryId: ctx.ids.library } });
    ok(l, 'student login');
    expectStatus(await api('GET', P('/ai/conversations'), { token: l.body.token }), 403, 'student: owner threads');
    expectStatus(await api('GET', path, { token: l.body.token }), 403, 'student: owner thread');
    // ...and an owner thread id means nothing to the student assistant
    expectStatus(await api('GET', P(`/student-help/conversations/${mine.conversationId}`), { token: l.body.token }), 404, 'owner thread through the student route');
    expectStatus(await api('GET', P('/student-help/conversations'), { token: owner }), 403, 'owner on the student route');
    expectStatus(await api('GET', P('/ai/conversations'), {}), 401, 'anonymous');
  });

  test('172 student help: chats are saved per student; CRUD and isolation between students', async () => {
    const owner = T('owner');
    const login = async (mobile) => {
      const r = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: mobile, password: 'Stud#12345', libraryId: ctx.ids.library } });
      ok(r, 'student login ' + mobile);
      return r.body.token;
    };
    const s1 = await login('9811100031');
    const c = await api('POST', P('/students/create-student'), { token: owner, body: { name: 'Chatty Chandra', mobile: '9811100881', password: 'Stud#12345', consentGiven: true, branchId: ctx.ids.branchA } });
    ok(c, 'second student');
    const s2 = await login('9811100881');
    const chat = (token, message, conversationId) => api('POST', P('/student-help/chat'), { token, body: { message, ...(conversationId ? { conversationId } : {}) } });

    const r1 = await chat(s1, 'How do I scan the QR code?');
    ok(r1, 'first message');
    const t1 = data(r1);
    assert.ok(t1.reply && t1.conversationId, msg(r1));
    assert.equal(t1.conversation.title, 'How do I scan the QR code?');
    const r2 = data(await chat(s1, 'And how do I check out?', t1.conversationId));
    assert.equal(r2.conversationId, t1.conversationId);
    assert.equal(r2.conversation.messageCount, 2);

    const list = data(await api('GET', P('/student-help/conversations'), { token: s1 }));
    assert.ok(list.some((x) => x.id === t1.conversationId));
    const opened = data(await api('GET', P(`/student-help/conversations/${t1.conversationId}`), { token: s1 }));
    assert.deepEqual(opened.messages.map((m) => m.prompt), ['How do I scan the QR code?', 'And how do I check out?']);

    // the other student sees nothing of it and cannot touch it
    assert.ok(!data(await api('GET', P('/student-help/conversations'), { token: s2 })).some((x) => x.id === t1.conversationId));
    expectStatus(await api('GET', P(`/student-help/conversations/${t1.conversationId}`), { token: s2 }), 404, 'other student: read');
    expectStatus(await api('PATCH', P(`/student-help/conversations/${t1.conversationId}`), { token: s2, body: { title: 'mine now' } }), 404, 'other student: rename');
    expectStatus(await api('DELETE', P(`/student-help/conversations/${t1.conversationId}`), { token: s2 }), 404, 'other student: delete');
    expectStatus(await chat(s2, 'hi', t1.conversationId), 404, 'other student: continue');
    // nor does the owner assistant know the student's thread
    expectStatus(await api('GET', P(`/ai/conversations/${t1.conversationId}`), { token: owner }), 404, 'owner cannot open a student thread');

    ok(await api('PATCH', P(`/student-help/conversations/${t1.conversationId}`), { token: s1, body: { title: 'Attendance help' } }), 'rename');
    assert.equal(data(await api('GET', P('/student-help/conversations?search=attendance'), { token: s1 }))[0].title, 'Attendance help');
    expectStatus(await api('POST', P('/student-help/conversations'), { token: s1, body: {} }), 201, 'new chat');
    ok(await api('DELETE', P(`/student-help/conversations/${t1.conversationId}`), { token: s1 }), 'delete');
    expectStatus(await api('GET', P(`/student-help/conversations/${t1.conversationId}`), { token: s1 }), 404, 'gone');
    expectStatus(await api('POST', P('/student-help/chat'), { token: s1, body: { message: 'x', conversationId: 'zzz' } }), 400, 'bad id');
  });

  test('173 retention: a user keeps at most 50 threads, the oldest go first', async () => {
    const db = L.state.mongoose.connection.db;
    const Oid = (v) => new (L.state.mongoose.Types.ObjectId)(v);
    const seed = data(await api('POST', P('/ai/query'), { token: (T('owner2') || T('owner')), body: { prompt: 'Who am I in the thread store?' } }));
    const userId = (await db.collection('aiconversations').findOne({ _id: Oid(seed.conversationId) })).userId;
    const base = { libraryId: Oid(ctx.ids.library2 || ctx.ids.library), userId, kind: 'owner', titleEdited: false, messageCount: 1, isDeleted: false };
    const old = Array.from({ length: 55 }, (_, i) => ({ ...base, title: `old ${i}`, lastMessageAt: new Date(Date.UTC(2020, 0, 1 + i)), createdAt: new Date(), updatedAt: new Date() }));
    await db.collection('aiconversations').insertMany(old);
    const a = data(await api('POST', P('/ai/query'), { token: (T('owner2') || T('owner')), body: { prompt: 'Retention check question' } }));
    const live = await db.collection('aiconversations').countDocuments({ libraryId: base.libraryId, userId, kind: 'owner', isDeleted: false });
    assert.equal(live, 50, 'pruned to 50');
    assert.ok(await db.collection('aiconversations').findOne({ _id: Oid(a.conversationId), isDeleted: false }), 'the new one is kept');
    assert.equal(await db.collection('aiconversations').countDocuments({ userId, title: 'old 0', isDeleted: false }), 0, 'the oldest is gone');
    const list = data(await api('GET', P('/ai/conversations'), { token: (T('owner2') || T('owner')) }));
    assert.ok(list.length <= 50);
  });
};
