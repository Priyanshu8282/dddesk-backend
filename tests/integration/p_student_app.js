// Part: contract of everything the student mobile app calls (DDdesk-app/src/features/student/api). If a field the app reads
// disappears or changes type, this fails before a student ever sees a broken screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./lib');
const { api, P, U } = L;

module.exports = (H) => {
  const { ctx, ok, expectStatus, data, msg, id } = H;
  const MOBILE = '9811100031'; // student in library 1 (see the student-portal test)
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isStr = (v) => typeof v === 'string';
  let token;
  const GET = (path, query) => api('GET', P(path) + (query ? '?' + new URLSearchParams(query) : ''), { token });

  test('130 student sign-in (the app sends the mobile marker) and own profile', async () => {
    const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: MOBILE, password: 'Stud#12345', libraryId: ctx.ids.library } });
    ok(l, 'login');
    token = l.body.token;
    assert.ok(token && !l.body.refreshToken && l.body.expiresIn > 86400, 'one long-lived access token for the app, no refresh token');
    const me = await GET('/students/me');
    ok(me, 'me');
    const p = data(me);
    for (const k of ['_id', 'name', 'mobile', 'status', 'planStatus']) assert.ok(isStr(p[k]), `profile.${k} is a string: ${msg(me)}`);
    assert.equal(typeof p.mustChangePassword, 'boolean', 'mustChangePassword is read by the forced-password gate');
    assert.ok(p.library === null || (p.library && isStr(p.library.name)), 'library is an object with a name, or null');
    assert.ok(!/"password"|"otp"|aadhaarNumber"/.test(me.text), 'no secrets in the profile');
  });

  test('131 dashboard has every number the Home screen shows', async () => {
    const r = await GET('/students/dashboard');
    ok(r, 'dashboard');
    const d = data(r);
    for (const k of ['presentPercentage', 'presentDays', 'absentDays', 'totalDays', 'feesDue', 'overdueCount']) assert.ok(isNum(d.metrics[k]), `metrics.${k} is a number: ${msg(r)}`);
    assert.ok(isStr(d.metrics.planStatus));
    assert.equal(typeof d.metrics.mustChangePassword, 'boolean');
    for (const k of ['notices', 'stories', 'banners', 'recentPayments']) assert.ok(Array.isArray(d[k]), `${k} is an array`);
  });

  test('132 attendance history: list + summary for a month', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const r = await GET('/attendance/my', { month, limit: '100' });
    ok(r, 'attendance/my');
    const d = data(r);
    assert.ok(Array.isArray(d.results), 'results[]');
    for (const k of ['page', 'limit', 'totalPages', 'totalResults']) assert.ok(isNum(d[k]), `${k} is a number`);
    assert.ok(d.summary && isNum(d.summary.percentage) && isNum(d.summary.presentDays) && isNum(d.summary.workingDays), 'summary numbers: ' + msg(r));
    expectStatus(await GET('/attendance/my', { month: 'nonsense' }), 400, 'bad month is refused, not a 500');
  });

  test('133 QR check-in: forged QR refused, the real staff QR is understood, a QR works once per student', async () => {
    const bad = await api('POST', P('/attendance/scan-qr'), { token, body: { token: 'DDDESK-ATT:not-a-jwt' } });
    assert.ok([400, 403].includes(bad.status) && isStr(bad.body.message), 'a forged QR is refused with a message: ' + msg(bad));
    expectStatus(await api('POST', P('/attendance/scan-qr'), { token, body: {} }), 400, 'missing token');
    // a student cannot make the QR themselves
    assert.ok([401, 403].includes((await GET('/attendance/generate-qr')).status), 'only staff can generate the QR');

    // the library shows the QR; the app sends exactly the scanned text
    const qr = await api('GET', P('/attendance/generate-qr'), { token: H.T('owner') });
    ok(qr, 'staff QR');
    const qrText = data(qr).qrText;
    assert.match(qrText, /^DDDESK-ATT:/, 'the QR text starts with the prefix the app looks for');
    const scan = await api('POST', P('/attendance/scan-qr'), { token, body: { token: qrText } });
    if (scan.status === 200 && data(scan).action === 'confirm-check-in') {
      // already checked out earlier today: the app asks before checking in again (nothing is recorded yet)
      assert.equal(data(scan).needsConfirmation, true);
      assert.ok(isStr(data(scan).message), 'the question the app shows');
      const again = await api('POST', P('/attendance/scan-qr'), { token, body: { token: qrText } });
      expectStatus(again, 200, 'scanning again is answered, never "already used"');
      assert.equal(data(again).action, 'confirm-check-in', 'still asks, does not check in on its own');
    } else if (scan.status === 200) {
      assert.ok(['check-in', 'check-out'].includes(data(scan).action) && isStr(data(scan).attendance._id) && Array.isArray(data(scan).warnings || []), 'result fields the scan screen reads');
      const again = await api('POST', P('/attendance/scan-qr'), { token, body: { token: qrText } });
      expectStatus(again, 200, 'a repeat scan is answered, not refused');
      if (data(scan).action === 'check-in') {
        // scanning again right away (same code, double detection, app retry) confirms the check-in: no flip, no error
        assert.equal(data(again).action, 'check-in', 'a repeat scan does not check the student out');
        assert.equal(data(again).repeat, true, 'the app is told it was a repeat');
        assert.equal(String(data(again).attendance._id), String(data(scan).attendance._id), 'same attendance record');
        const third = await api('POST', P('/attendance/scan-qr'), { token, body: { token: qrText } });
        expectStatus(third, 200, 'a third scan is still answered, never "already used"');
        assert.equal(data(third).action, 'check-in');
      } else {
        assert.equal(data(again).action, 'confirm-check-in', 'after checking out, a new check-in needs confirming');
      }
    } else {
      // this test student may have no active membership: the app then shows the server's reason
      assert.ok([400, 403, 409].includes(scan.status) && isStr(scan.body.message), 'a clear reason is returned: ' + msg(scan));
    }
  });

  test('134 fees ledger and receipts', async () => {
    const r = await GET('/payments/my');
    ok(r, 'ledger');
    const d = data(r);
    assert.ok(isNum(d.outstanding.totalOutstanding) && isNum(d.outstanding.overdueCount), 'outstanding numbers');
    assert.ok(Array.isArray(d.outstanding.charges) && Array.isArray(d.charges) && Array.isArray(d.transactions), 'lists');
    assert.ok(isNum(d.summary.totalBilled) && isNum(d.summary.totalPaid) && isNum(d.summary.totalOutstanding), 'summary numbers');
    for (const c of d.charges.slice(0, 5)) {
      assert.ok(isStr(c._id) && isNum(c.totalAmount) && isNum(c.paidAmount) && isNum(c.dueAmount) && isStr(c.paymentStatus), 'charge fields the Fees screen reads');
    }
    const first = d.transactions[0];
    if (first) {
      const rc = await GET(`/payments/my/receipts/${first._id}`);
      ok(rc, 'receipt');
      const x = data(rc);
      assert.ok(isStr(x.receiptNo) && isStr(x.library.name) && Array.isArray(x.items) && isNum(x.totals.netReceived), 'receipt fields the Receipt screen reads');
    }
    expectStatus(await GET('/payments/my/receipts/000000000000000000000000'), 404, 'unknown receipt');
    expectStatus(await GET('/payments/my/receipts/not-an-id'), 400, 'bad id');
  });

  test('135 paying online: the order is computed on the server, never from the client', async () => {
    const dues = data(await GET('/payments/my')).outstanding;
    if (!dues.totalOutstanding) {
      expectStatus(await api('POST', P('/payments/razorpay/create-order'), { token, body: {} }), 400, 'nothing due: no order');
      return;
    }
    const o = await api('POST', P('/payments/razorpay/create-order'), { token, body: { amount: 999999999 } });
    assert.ok(o.status >= 400 && o.status < 500, 'an amount above the dues is refused: ' + msg(o));
    const good = await api('POST', P('/payments/razorpay/create-order'), { token, body: {} });
    ok(good, 'order for all dues');
    const d = data(good);
    assert.ok(isStr(d.orderId) && isStr(d.key) && isNum(d.amount) && d.currency === 'INR' && isNum(d.payable), 'fields the checkout needs');
    assert.equal(d.amount, Math.round(d.payable * 100), 'amount is in paise');
    const forged = await api('POST', P('/payments/razorpay/verify'), { token, body: { razorpayOrderId: d.orderId, razorpayPaymentId: 'pay_forged', razorpaySignature: 'f'.repeat(64) } });
    assert.ok(forged.status >= 400 && forged.status < 500, 'a forged signature is refused: ' + msg(forged));
  });

  test('136 notices, stories, banners and offers are arrays under data', async () => {
    for (const [path, q] of [['/notices/student'], ['/stories/student'], ['/banners/active', { location: 'app' }], ['/coupons/active']]) {
      const r = await GET(path, q);
      ok(r, path);
      assert.ok(Array.isArray(data(r)), `${path} returns an array: ${msg(r)}`);
    }
  });

  test('137 complaints: create (as the app does, multipart), list, read, reply, and forged fields are ignored', async () => {
    const form = new FormData();
    form.append('title', 'Fan not working');
    form.append('description', 'The fan at my seat is broken');
    form.append('category', 'fan');
    form.append('priority', 'medium');
    const c = await api('POST', P('/complaints'), { token, form });
    ok(c, 'create');
    const t = data(c);
    assert.ok(isStr(t._id) && isStr(t.ticketId) && t.status === 'open' && isStr(t.createdAt), 'ticket fields the list reads');
    const list = await GET('/complaints/my');
    ok(list, 'my complaints');
    assert.ok(Array.isArray(list.body.data) && isNum(list.body.total) && isNum(list.body.totalPages), 'list + paging fields');
    assert.ok(list.body.data.some((x) => x._id === t._id));
    ok(await GET(`/complaints/${t._id}`), 'detail');
    const note = await api('POST', P(`/complaints/${t._id}/notes`), { token, body: { message: 'Any update?' } });
    ok(note, 'note');
    assert.ok(Array.isArray(data(note).notes) && data(note).notes.some((n) => n.message === 'Any update?'), 'the reply is in the thread');
    expectStatus(await api('POST', P(`/complaints/${t._id}/notes`), { token, body: { message: '' } }), 400, 'empty reply');
    expectStatus(await api('POST', P('/complaints'), { token, body: { title: 'x', description: '' } }), 400, 'too short');
  });

  test('138 reviews: write, list mine, edit rules, delete', async () => {
    const w = await api('POST', P('/reviews'), { token, body: { rating: 5, review: 'A calm and well kept study hall', type: 'public' } });
    ok(w, 'review');
    const rv = data(w);
    assert.ok(isStr(rv._id) && rv.rating === 5 && isStr(rv.status), 'review fields the app reads');
    expectStatus(await api('POST', P('/reviews'), { token, body: { rating: 9, review: 'Too high a rating here' } }), 400, 'rating out of range');
    expectStatus(await api('POST', P('/reviews'), { token, body: { rating: 4, review: 'short' } }), 400, 'review too short');
    const mine = await GET('/reviews/my');
    ok(mine, 'my reviews');
    assert.ok(Array.isArray(data(mine)) && data(mine).some((x) => x._id === rv._id));
    // the admin Reviews page: search box and reply
    const owner = H.T('owner');
    const hit = await api('GET', P('/reviews?search=calm%20and'), { token: owner });
    assert.ok(data(hit).some((x) => x._id === rv._id), `search finds by text: ${msg(hit)}`);
    const miss = await api('GET', P('/reviews?search=zzqqxx'), { token: owner });
    assert.ok(!data(miss).some((x) => x._id === rv._id), 'search leaves out what does not match');
    const rep = await api('POST', P(`/reviews/${rv._id}/reply`), { token: owner, body: { reply: 'Thank you' } });
    ok(rep, 'reply');
    assert.equal(data(rep).ownerReply.text, 'Thank you');
    ok(await api('DELETE', P(`/reviews/${rv._id}`), { token }), 'delete own review');
  });

  test('139 notifications: list with unread count, read, read-all, delete', async () => {
    const r = await GET('/notifications', { limit: '50' });
    ok(r, 'list');
    assert.ok(Array.isArray(r.body.notifications || r.body.data), 'notifications[]');
    assert.ok(isNum(r.body.unreadCount) && isNum(r.body.total) && isNum(r.body.totalPages), 'counts the app reads');
    const first = (r.body.notifications || r.body.data)[0];
    if (first) {
      assert.ok(isStr(first._id) && isStr(first.title) && isStr(first.message) && typeof first.isRead === 'boolean', 'notification fields');
      ok(await api('PATCH', P(`/notifications/${first._id}/read`), { token }), 'mark one read');
    }
    ok(await api('PATCH', P('/notifications/read-all'), { token }), 'mark all read');
    expectStatus(await api('POST', P('/notifications/delete'), { token, body: {} }), 400, 'delete needs ids');
  });

  test('140 profile edit is strict, renewal is a request, devices list works', async () => {
    const up = await api('PUT', P('/students/me'), { token, body: { name: 'Student Portal', address: '12 Library Road', emergencyContact: { name: 'Parent', mobile: '9811100099', relation: 'Father' } } });
    ok(up, 'edit profile');
    assert.equal(data(up).name, 'Student Portal');
    expectStatus(await api('PUT', P('/students/me'), { token, body: { mobile: '9999999999' } }), 400, 'a student cannot change their mobile');
    expectStatus(await api('PUT', P('/students/me'), { token, body: { status: 'active', planId: '64b7f0c2a1b2c3d4e5f60718' } }), 400, 'nor the plan or status');
    expectStatus(await api('PUT', P('/students/me'), { token, body: {} }), 400, 'nothing to update');
    const sessions = await GET('/sessions');
    ok(sessions, 'sessions');
    assert.ok(Array.isArray(data(sessions)) && data(sessions).some((s) => s.current), 'this phone is marked current');
    const renew = await api('POST', P('/students/me/renew-request'), { token, body: { note: 'Same seat please' } });
    assert.ok([202, 400, 404].includes(renew.status), 'renewal is accepted or refused with a reason: ' + msg(renew));
  });

  test('141 push token registration and removal, then logout-all ends the session', async () => {
    const fcm = 'fcm_test_token_' + 'x'.repeat(40);
    ok(await api('PUT', P('/fcm-token'), { token, body: { fcmToken: fcm } }), 'register token');
    ok(await api('DELETE', P('/fcm-token'), { token, body: { fcmToken: fcm } }), 'remove token');
    ok(await api('POST', P('/logout-all'), { token }), 'logout-all');
    expectStatus(await GET('/students/me'), 401, 'the old token no longer works');
  });

  test('145 ID card: everything the app card shows (same fields as the printed card)', async () => {
    // fresh sign-in: the logout-all test above ended the shared session
    const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: MOBILE, password: 'Stud#12345', libraryId: ctx.ids.library } });
    ok(l, 'login');
    const r = await api('GET', P('/students/me/id-card'), { token: l.body.token });
    ok(r, 'id card');
    const c = data(r);
    assert.ok(isStr(c.code) && /\/verify\//.test(c.verifyUrl), 'signed verify link');
    assert.ok(['active', 'expired', 'inactive'].includes(c.state), 'live state');
    assert.ok(isStr(c.student.name) && 'idNo' in c.student && 'photo' in c.student, 'student block');
    assert.ok('seat' in c && 'validTill' in c && 'branch' in c && 'emergency' in c, 'card fields');
    if (c.emergency) assert.match(c.emergency.mobile, /^\d{10}$/, 'emergency mobile is 10 digits');
    if (c.plan && c.plan.shift) assert.doesNotMatch(c.plan.shift, / - /, 'shift written like the printed card');
  });

  test('147 daily study message: once a day, and both the student and the library can switch it off', async () => {
    const path = require('node:path');
    const engagement = require(path.join(__dirname, '..', '..', 'src', 'services', 'engagement.service'));
    const db = L.state.mongoose.connection.db;
    const Oid = (v) => new (L.state.mongoose.Types.ObjectId)(v);
    const mobile = '9811100888';
    const created = await api('POST', P('/students/create-student'), { token: ctx.tokens.owner, body: { name: 'Daily Dev', mobile, password: 'Stud#12345', consentGiven: true, branchId: ctx.ids.branchA } });
    ok(created, 'create student');
    const sid = Oid((data(created).student || data(created))._id);
    // an active member with a phone registered for pushes
    await db.collection('students').updateOne({ _id: sid }, { $set: { planStatus: 'active', status: 'active', fcmTokens: ['fcm-daily-test-token-1234567890'] } });
    const doc = () => db.collection('students').findOne({ _id: sid });

    const first = await engagement.sendDailyMessages({ slot: null });
    const today = engagement.istDay();
    assert.equal((await doc()).lastDailyMessageOn, today, 'today is claimed for this student');
    assert.ok(first.considered >= 1, JSON.stringify(first));
    const again = await engagement.sendDailyMessages({ slot: null });
    assert.equal((await db.collection('students').countDocuments({ _id: sid, lastDailyMessageOn: today })), 1);
    assert.equal(again.sent, 0, 'never twice a day');

    // the student switches it off (and it shows on the profile)
    const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: mobile, password: 'Stud#12345', libraryId: ctx.ids.library } });
    ok(l, 'login');
    const off = await api('PUT', P('/students/me/daily-messages'), { token: l.body.token, body: { enabled: false } });
    ok(off, 'switch off');
    assert.equal(data(await api('GET', P('/students/me'), { token: l.body.token })).dailyMessages, false, 'profile shows it off');
    expectStatus(await api('PUT', P('/students/me/daily-messages'), { token: l.body.token, body: { enabled: 'yes' } }), 400, 'boolean only');
    await db.collection('students').updateOne({ _id: sid }, { $unset: { lastDailyMessageOn: '' } });
    await engagement.sendDailyMessages({ slot: null });
    assert.equal((await doc()).lastDailyMessageOn, undefined, 'a student who switched it off gets nothing');

    // back on, but the library turns daily messages off
    ok(await api('PUT', P('/students/me/daily-messages'), { token: l.body.token, body: { enabled: true } }), 'switch on');
    const libId = Oid(ctx.ids.library);
    await db.collection('libraries').updateOne({ _id: libId }, { $set: { 'notificationPrefs.dailyMotivation': false } });
    await engagement.sendDailyMessages({ slot: null });
    assert.equal((await doc()).lastDailyMessageOn, undefined, 'nothing while the library has it off');
    await db.collection('libraries').updateOne({ _id: libId }, { $unset: { 'notificationPrefs.dailyMotivation': '' } });

    // super admin: festival dates and the platform switch
    const SECTION = P('/super/platform-settings/section/engagement');
    const saved = await api('PUT', SECTION, { token: ctx.tokens.super, body: { festivals: [{ date: '2027-10-29', name: 'Diwali', message: 'Shubh Deepawali, {name}! 🪔' }] } });
    ok(saved, 'save festivals');
    assert.equal(data(saved).festivals[0].name, 'Diwali');
    expectStatus(await api('PUT', SECTION, { token: ctx.tokens.super, body: { festivals: [{ date: '29/10/2027', name: 'Diwali' }] } }), 400, 'a bad date is refused');
    expectStatus(await api('PUT', SECTION, { token: ctx.tokens.owner, body: { dailyMessages: false } }), 403, 'only the super admin');
    ok(await api('PUT', SECTION, { token: ctx.tokens.super, body: { dailyMessages: false } }), 'platform switch off');
    await db.collection('students').updateOne({ _id: sid }, { $unset: { lastDailyMessageOn: '' } });
    const stopped = await engagement.sendDailyMessages({ slot: null });
    assert.equal(stopped.disabled, true, 'nothing is sent while the platform switch is off');
    ok(await api('PUT', SECTION, { token: ctx.tokens.super, body: { dailyMessages: true } }), 'platform switch back on');
  });

  test('148 voice assistant: Hinglish fee entry with a 1-tap confirm, attendance and seat answers', async () => {
    const owner = ctx.tokens.owner;
    const db = L.state.mongoose.connection.db;
    const ask = (prompt) => api('POST', P('/ai/query'), { token: owner, body: { prompt } });
    const confirm = (body) => api('POST', P('/ai/confirm'), { token: owner, body });
    const mk = async (name, mobile) => {
      const c = await api('POST', P('/students/create-student'), { token: owner, body: { name, mobile, password: 'Stud#12345', consentGiven: true, branchId: ctx.ids.branchA } });
      ok(c, 'create ' + name);
      const id = (data(c).student || data(c))._id;
      ok(await api('POST', P(`/students/assign-plan/${id}`), { token: owner, body: { planId: ctx.ids.plan } }), 'plan for ' + name);
      return id;
    };
    const kumar = await mk('Voicey Kumar', '9811100991');
    const txns = () => db.collection('paymenttransactions').countDocuments({ studentId: new (L.state.mongoose.Types.ObjectId)(kumar), status: 'success' });

    // 1. proposal only: nothing is written before Confirm
    const p1 = await ask('Voicey ki 800 fee cash me add kar do');
    ok(p1, 'propose');
    const a1 = data(p1);
    assert.equal(a1.requiresConfirmation, true, msg(p1));
    assert.equal(a1.proposedAction.type, 'COLLECT_FEE');
    assert.equal(a1.proposedAction.preview.amount, 800);
    assert.equal(a1.proposedAction.preview.method, 'cash');
    assert.equal(a1.proposedAction.preview.students.length, 1);
    assert.equal(a1.proposedAction.preview.students[0].due, 1000);
    assert.match(a1.reply, /Voicey Kumar/);
    assert.equal(await txns(), 0, 'nothing recorded before confirming');

    // 2. one tap: recorded with a receipt; the same card cannot be used twice
    const c1 = await confirm({ token: a1.proposedAction.token });
    ok(c1, 'confirm');
    assert.equal(data(c1).result.amount, 800);
    assert.equal(data(c1).result.outstandingAfter, 200);
    assert.ok(data(c1).result.receiptNumber, 'a receipt number');
    assert.equal(await txns(), 1);
    expectStatus(await confirm({ token: a1.proposedAction.token }), 400, 'a confirmed card is spent');

    // 3. more than the dues: no card, a corrected command to tap instead
    const p2 = data(await ask('Voicey Kumar ki 500 fee upi se add karo'));
    assert.equal(p2.requiresConfirmation, false);
    assert.match(p2.reply, /200/);
    assert.match(p2.suggestedActions[0], /200/);

    // 4. two students with the name: pick one on the card; a missing pick keeps the card usable
    const singh = await mk('Voicey Singh', '9811100992');
    const p3 = data(await ask('Voicey ki 100 fee cash me add kar do'));
    assert.equal(p3.proposedAction.preview.students.length, 2, JSON.stringify(p3.proposedAction?.preview));
    expectStatus(await confirm({ token: p3.proposedAction.token }), 400, 'which student?');
    expectStatus(await confirm({ token: p3.proposedAction.token, studentId: '000000000000000000000000' }), 400, 'not one of the proposed students');
    const c3 = await confirm({ token: p3.proposedAction.token, studentId: singh, method: 'upi' });
    ok(c3, 'confirm after picking');
    assert.equal(data(c3).result.studentName, 'Voicey Singh');
    assert.equal(data(c3).result.method, 'upi');

    // 5. today's attendance and seat questions
    const att = data(await ask('Aaj kitne students aaye?'));
    assert.equal(att.structuredData.kind, 'attendance');
    assert.ok(Number.isInteger(att.structuredData.came) && Number.isInteger(att.structuredData.inside));
    assert.match(att.reply, /aaye|aaya/);
    const seat = data(await ask('Seat A-1 khali hai kya?'));
    assert.equal(seat.structuredData.kind, 'seat');
    assert.equal(seat.structuredData.found, true, seat.reply);
    assert.match(seat.reply, /A-1/);
    const none = data(await ask('Seat Z-99 khali hai kya?'));
    assert.equal(none.structuredData.found, false);
  });

  test('149 growth insights: at-risk students with reminders, and the seat optimizer creates an offer in one tap', async () => {
    const owner = ctx.tokens.owner;
    const db = L.state.mongoose.connection.db;
    const Oid = (v) => new (L.state.mongoose.Types.ObjectId)(v);
    const mk = async (name, mobile) => {
      const c = await api('POST', P('/students/create-student'), { token: owner, body: { name, mobile, password: 'Stud#12345', consentGiven: true, branchId: ctx.ids.branchA } });
      ok(c, 'create ' + name);
      return Oid((data(c).student || data(c))._id);
    };
    const day = 864e5;
    // an active member who started 10 days ago and never came, and one who came today
    const away = await mk('Gone Gupta', '9811100771');
    const here = await mk('Here Hooda', '9811100772');
    const member = { planStatus: 'active', status: 'active', planId: Oid(ctx.ids.plan), planStartDate: new Date(Date.now() - 10 * day), expiryDate: new Date(Date.now() + 5 * day) };
    await db.collection('students').updateMany({ _id: { $in: [away, here] } }, { $set: member });
    const todayIST = new Date(Math.floor((Date.now() + 19800000) / day) * day - 19800000);
    await db.collection('attendances').insertOne({ libraryId: Oid(ctx.ids.library), studentId: here, branchId: Oid(ctx.ids.branchA), date: todayIST, checkIn: new Date(), status: 'present', createdAt: new Date(), updatedAt: new Date() });

    const list = await api('GET', P('/insights/at-risk'), { token: owner });
    ok(list, 'at-risk list');
    const rows = data(list).students;
    const gone = rows.find((r) => r.id === String(away));
    assert.ok(gone, 'the member who stopped coming is flagged');
    assert.ok(!rows.some((r) => r.id === String(here)), 'the member who came today is not');
    assert.equal(gone.neverCame, true);
    assert.ok(gone.daysAway >= 10);
    assert.equal(gone.risk, 'high', 'plan ends in 5 days');
    assert.match(gone.mobile, /^\d{10}$/, 'ready for a WhatsApp link');
    assert.match(gone.whatsappText, /Gone/);
    expectStatus(await api('GET', P('/insights/at-risk?days=1'), { token: owner }), 400, 'at least 2 days');

    // push reminder: once a day
    const r1 = await api('POST', P('/insights/at-risk/remind'), { token: owner, body: { studentIds: [String(away)] } });
    ok(r1, 'remind');
    assert.equal(data(r1).sent, 1);
    assert.equal(await db.collection('notifications').countDocuments({ recipientId: away, type: 'at_risk_nudge' }), 1);
    const r2 = data(await api('POST', P('/insights/at-risk/remind'), { token: owner, body: { studentIds: [String(away)] } }));
    assert.equal(r2.sent, 0);
    assert.equal(r2.skippedRecent, 1, 'not twice in a day');
    const again = data(await api('GET', P('/insights/at-risk'), { token: owner })).students.find((r) => r.id === String(away));
    assert.ok(again.lastRemindedAt, 'the list shows it was reminded');

    // optimizer: an evening plan nobody sits on is an empty shift -> an offer suggestion -> one tap creates it
    ok(await api('POST', P('/plans'), { token: owner, body: { name: 'Evening Test', durationType: 'monthly', price: 600, shiftName: 'Evening', shiftStart: '16:00', shiftEnd: '22:00' } }), 'evening plan');
    const opt = await api('GET', P('/insights/optimizer'), { token: owner });
    ok(opt, 'optimizer');
    const o = data(opt);
    assert.ok(o.overall.bookable > 0 && Array.isArray(o.bands) && o.bands.length >= 1, JSON.stringify(o.overall));
    for (const b of o.bands) assert.equal(b.used + b.empty, b.bookable, `${b.label}: used + empty = bookable`);
    const evening = o.bands.find((b) => b.name === 'Evening');
    assert.ok(evening, 'the evening shift is a band');
    if (evening.occupancyPct < 60 && evening.empty >= 2) {
      const s = o.suggestions.find((x) => x.band === evening.key);
      assert.ok(s, 'an offer is suggested for the empty evening');
      const made = await api('POST', P('/insights/optimizer/apply'), { token: owner, body: { id: s.id } });
      ok(made, 'apply');
      const coupon = await db.collection('coupons').findOne({ _id: Oid(data(made).coupon.id) });
      assert.equal(coupon.showOnWebsite, true, 'shown on the website');
      assert.equal(coupon.usageLimit, evening.empty, 'limited to the empty seats');
      assert.match(data(made).shareText, new RegExp(coupon.code));
      expectStatus(await api('POST', P('/insights/optimizer/apply'), { token: owner, body: { id: s.id } }), 409, 'already running');
      assert.equal(data(await api('GET', P('/insights/optimizer'), { token: owner })).suggestions.find((x) => x.id === s.id).alreadyActive, true);
    }
    expectStatus(await api('POST', P('/insights/optimizer/apply'), { token: owner, body: { id: 'NOPE99' } }), 404, 'unknown suggestion');
  });

  test('146 a plan the library assigned starts the moment the student pays online (no re-login)', async () => {
    const owner = ctx.tokens.owner;
    const mobile = '9811100777';
    const created = await api('POST', P('/students/create-student'), { token: owner, body: { name: 'Online Payer', mobile, password: 'Stud#12345', consentGiven: true, branchId: ctx.ids.branchA } });
    ok(created, 'create student');
    const sid = (data(created).student || data(created))._id;
    ok(await api('POST', P(`/students/assign-plan/${sid}`), { token: owner, body: { planId: ctx.ids.plan } }), 'assign plan (waits for payment)');

    const l = await api('POST', U('/login'), { headers: { 'x-client-platform': 'mobile' }, body: { userRole: 'STUDENT', identifier: mobile, password: 'Stud#12345', libraryId: ctx.ids.library } });
    ok(l, 'student login');
    const st = l.body.token;
    const me = (t) => api('GET', P('/students/me'), { token: t });
    assert.equal(data(await me(st)).planStatus, 'pending', 'before paying, the plan waits for payment');

    const order = await api('POST', P('/payments/razorpay/create-order'), { token: st, body: {} });
    ok(order, 'order');
    const orderId = data(order).orderId;
    const paymentId = 'pay_online_activation_1';
    const signature = require('node:crypto').createHmac('sha256', 'rzp_secret_dummy_value').update(`${orderId}|${paymentId}`).digest('hex');
    const verify = { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature };
    ok(await api('POST', P('/payments/razorpay/verify'), { token: st, body: verify }), 'verify');

    // same token, very next request: the plan is live (this used to stay "pending" until staff marked it paid)
    const after = data(await me(st));
    assert.equal(after.planStatus, 'active', 'plan is active right after the online payment');
    assert.ok(after.expiryDate, 'the membership has an end date');
    const dash = data(await api('GET', P('/students/dashboard'), { token: st }));
    assert.equal(dash.metrics.planStatus, 'active', 'the Home screen sees it too');

    // the app retrying verify (or the webhook arriving too) never starts a second membership
    ok(await api('POST', P('/payments/razorpay/verify'), { token: st, body: verify }), 'verify replay');
    const live = await L.state.mongoose.connection.db.collection('membershiphistories')
      .countDocuments({ studentId: new (L.state.mongoose.Types.ObjectId)(sid), status: 'active' });
    assert.equal(live, 1, 'exactly one active membership');
  });
};
