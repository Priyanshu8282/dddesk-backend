/**
 * Voice assistant commands for owners and staff (utils/voiceCommand.js reads the words):
 *   record a fee   -> a confirm card; nothing is written until POST /ai/confirm
 *   today's count  -> a direct answer from attendance
 *   seat status    -> free / who sits there / which part of the day is free
 * Staff limited to some branches only see and touch students and seats of those branches.
 */
const crypto = require('crypto');
const Student = require('../models/student.model');
const Seat = require('../models/seat.model');
const Attendance = require('../models/attendance.model');
const AiChat = require('../models/aiChat.model');
const ApiError = require('../utils/ApiError');
const { startOfDayIST } = require('../utils/time');
const { clockRange12, shiftText12 } = require('../utils/seatShift');
const { branchFilter, assertBranchAccess } = require('../utils/branchScope');
const { parseVoiceCommand, nameScore, METHOD_LABEL } = require('../utils/voiceCommand');

const ACTION_TTL_MS = 10 * 60 * 1000;
const MAX_CANDIDATES = 5;
const METHODS = Object.keys(METHOD_LABEL);

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const maskMobile = (m) => (m ? `${'*'.repeat(Math.max(0, String(m).length - 4))}${String(m).slice(-4)}` : '');
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const ledger = () => require('./feeLedger.service');
const can = (req, key) => !req || req.userType === 'admin' || req.userType === 'superadmin' || (req.permissions || []).includes(key);
const scopeOf = (req) => (req ? branchFilter(req) : {});
/** "A12" -> /^A[\s-]*12$/i so "A-12", "A 12" and "a12" all match */
const seatRegex = (key) => new RegExp(`^${key.replace(/^([A-Z]*)(\d+)([A-Z]?)$/, (_, a, d, b) => `${a}${a ? '[\\s-]*' : ''}0*${d}${b ? `[\\s-]*${b}` : ''}`)}$`, 'i');

const say = (hinglish, hi, en) => (hinglish ? hi : en);

const record = async (L, adminId, prompt, intent, reply, extra = {}) => {
    const chat = await AiChat.create({ libraryId: L, adminId, prompt, intent, reply, suggestedActions: extra.suggestedActions || [], meta: { engine: 'voice-command' }, ...(extra.pendingAction ? { pendingAction: extra.pendingAction } : {}) });
    return chat;
};

const answer = async (L, adminId, prompt, intent, reply, structuredData, suggestedActions = []) => {
    const chat = await record(L, adminId, prompt, intent, reply, { suggestedActions });
    return { id: chat._id, intent, reply, suggestedActions, structuredData, engine: 'voice-command', requiresConfirmation: false, createdAt: chat.createdAt };
};

/* ------------------------------------------------------------ record a fee */
const findCandidates = async (L, req, cmd) => {
    const base = { libraryId: L, isDeleted: false, ...scopeOf(req) };
    if (cmd.seatKey) {
        const seat = await Seat.findOne({ libraryId: L, isDeleted: { $ne: true }, seatNumber: seatRegex(cmd.seatKey), ...scopeOf(req) }).select('studentId coOccupants').lean();
        const ids = seat ? [seat.studentId, ...(seat.coOccupants || []).map((c) => c.studentId)].filter(Boolean) : [];
        return ids.length ? Student.find({ ...base, _id: { $in: ids } }).select('name mobile registrationNumber seatNumber branchId').lean() : [];
    }
    if (!cmd.name) return [];
    const all = await Student.find(base).select('name mobile registrationNumber seatNumber branchId').lean();
    const scored = all.map((s) => ({ s, score: nameScore(cmd.name, s.name) })).filter((x) => x.score > 0);
    if (!scored.length) return [];
    const top = Math.max(...scored.map((x) => x.score));
    return scored.filter((x) => x.score === top).slice(0, MAX_CANDIDATES).map((x) => x.s);
};

const proposeCollect = async (L, adminId, req, prompt, cmd) => {
    const h = cmd.hinglish;
    if (!can(req, 'fees.collect')) {
        return answer(L, adminId, prompt, 'VOICE_COLLECT_FEE', say(h, 'Fee add karne ki permission aapke paas nahi hai. Library owner se "fees.collect" permission lijiye.', 'You do not have permission to collect fees. Ask the library owner for the fee collection permission.'));
    }
    if (!cmd.name && !cmd.seatKey) {
        return answer(L, adminId, prompt, 'VOICE_COLLECT_FEE', say(h, `Kis student ki ${rupees(cmd.amount)} fee add karni hai? Naam ke saath boliye, jaise "Rahul ki ${cmd.amount} fee cash me add kar do".`, `Whose fee of ${rupees(cmd.amount)} should I add? Say it with the name, like "Add ${cmd.amount} cash fee for Rahul".`));
    }
    const found = await findCandidates(L, req, cmd);
    const who = cmd.seatKey ? `seat ${cmd.seatKey}` : `"${cmd.name}"`;
    if (!found.length) {
        return answer(L, adminId, prompt, 'VOICE_COLLECT_FEE', say(h, `${who} naam ka koi student nahi mila. Naam dobara boliye ya Students page par search karein.`, `No student found for ${who}. Try the name again, or search on the Students page.`));
    }
    const withDue = await Promise.all(found.map(async (s) => {
        const due = (await ledger().getOutstanding(L, s._id)).totalOutstanding || 0;
        return { id: String(s._id), name: s.name, mobile: maskMobile(s.mobile), regNo: s.registrationNumber || null, seat: s.seatNumber || null, due: Math.round(due * 100) / 100 };
    }));
    const payable = withDue.filter((c) => c.due > 0);
    if (!payable.length) {
        const names = withDue.map((c) => c.name).join(', ');
        return answer(L, adminId, prompt, 'VOICE_COLLECT_FEE', say(h, `${names} ki koi fee baaki nahi hai, isliye kuch add nahi kiya. Pehle plan assign karein ya bill banayein.`, `${names} ${withDue.length > 1 ? 'have' : 'has'} no pending fees, so nothing was added. Assign a plan or create a bill first.`), { kind: 'collect_fee', students: withDue, amount: cmd.amount });
    }
    if (payable.length === 1 && cmd.amount > payable[0].due + 0.009) {
        const c = payable[0];
        const retry = `${c.name} ki ${c.due} fee ${(METHOD_LABEL[cmd.method || 'cash'] || 'cash').toLowerCase()} me add kar do`;
        return answer(L, adminId, prompt, 'VOICE_COLLECT_FEE', say(h, `${c.name} ki sirf ${rupees(c.due)} fee baaki hai, ${rupees(cmd.amount)} zyada hai. ${rupees(c.due)} add karun?`, `${c.name} owes only ${rupees(c.due)}, so ${rupees(cmd.amount)} is more than the dues. Add ${rupees(c.due)} instead?`), { kind: 'collect_fee', students: [c], amount: cmd.amount }, [retry]);
    }

    const method = cmd.method || 'cash';
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + ACTION_TTL_MS);
    const preview = {
        kind: 'collect_fee', title: 'Record a fee payment', amount: cmd.amount, method, methodLabel: METHOD_LABEL[method], methodGuessed: !cmd.method,
        students: payable, methods: METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] })),
    };
    const one = payable.length === 1 ? payable[0] : null;
    const reply = one
        ? say(h, `${one.name} ki ${rupees(cmd.amount)} fee ${METHOD_LABEL[method]} me add karni hai. Abhi ${rupees(one.due)} baaki hai. Confirm dabaiye.`, `Record ${rupees(cmd.amount)} (${METHOD_LABEL[method]}) for ${one.name}. ${rupees(one.due)} is due now. Tap Confirm.`)
        : say(h, `${payable.length} students mile. Sahi student chuniye, phir Confirm dabaiye.`, `${payable.length} students match. Pick the right one, then tap Confirm.`);
    const chat = await record(L, adminId, prompt, 'VOICE_COLLECT_FEE', reply, {
        suggestedActions: ['Confirm', 'Cancel'],
        pendingAction: { type: 'COLLECT_FEE', params: { amount: cmd.amount, method, candidates: payable.map((c) => c.id) }, preview, tokenHash: hash(token), status: 'proposed', expiresAt },
    });
    return {
        id: chat._id, intent: 'VOICE_COLLECT_FEE', reply, suggestedActions: chat.suggestedActions, engine: 'voice-command', requiresConfirmation: true,
        proposedAction: { type: 'COLLECT_FEE', token, expiresAt, preview, description: preview.title },
        createdAt: chat.createdAt,
    };
};

/** Runs a confirmed fee: the student must be one of the proposed ones, in a branch the user may touch. */
const executeCollect = async (L, req, chat, opts = {}) => {
    const p = chat.pendingAction.params || {};
    const candidates = (p.candidates || []).map(String);
    const studentId = opts.studentId ? String(opts.studentId) : candidates.length === 1 ? candidates[0] : null;
    if (!studentId || !candidates.includes(studentId)) throw new ApiError(400, 'Pick the student this payment is for.');
    const method = opts.method ? String(opts.method) : p.method || 'cash';
    if (!METHODS.includes(method)) throw new ApiError(400, 'Unknown payment method.');
    const student = await Student.findOne({ _id: studentId, libraryId: L, isDeleted: false }).select('name branchId').lean();
    if (!student) throw new ApiError(404, 'Student not found');
    if (req) assertBranchAccess(req, student.branchId);
    const r = await ledger().recordPayment({
        libraryId: L, studentId, amount: p.amount, method, receivedBy: req?.user?._id, receivedByType: req?.userType,
        note: 'Recorded with the voice assistant', req, collectRequestId: `ai-voice:${chat._id}`,
    });
    return {
        studentId, studentName: student.name, amount: p.amount, method, methodLabel: METHOD_LABEL[method],
        receiptNumber: r.receiptNumber, transactionId: r.transaction?._id, outstandingAfter: r.outstandingAfter,
    };
};

/* ------------------------------------------------------- today's attendance */
const todayAttendance = async (L, adminId, req, prompt, cmd) => {
    const today = startOfDayIST(new Date());
    const scope = scopeOf(req);
    const [came, inside, active] = await Promise.all([
        Attendance.distinct('studentId', { libraryId: L, date: today, status: 'present', ...scope }),
        Attendance.countDocuments({ libraryId: L, date: today, status: 'present', checkOut: { $exists: false }, ...scope }),
        Student.countDocuments({ libraryId: L, isDeleted: false, status: 'active', planStatus: 'active', ...scope }),
    ]);
    const n = came.length;
    const h = cmd.hinglish;
    const reply = n === 0
        ? say(h, `Aaj abhi tak koi student nahi aaya. ${active} active members hain.`, `No student has checked in yet today. You have ${active} active members.`)
        : say(h, `Aaj ${n} student${n === 1 ? '' : 's'} aaye. Abhi ${inside} andar hain${active ? `, kul ${active} active members me se` : ''}.`, `${n} student${n === 1 ? '' : 's'} came today. ${inside} ${inside === 1 ? 'is' : 'are'} inside right now${active ? `, out of ${active} active members` : ''}.`);
    return answer(L, adminId, prompt, 'VOICE_TODAY_ATTENDANCE', reply, { kind: 'attendance', came: n, inside, active }, [h ? 'Abhi kaun kaun andar hai?' : 'Who is inside right now?']);
};

/* ----------------------------------------------------------------- seat */
const seatStatus = async (L, adminId, req, prompt, cmd) => {
    const h = cmd.hinglish;
    const seat = await Seat.findOne({ libraryId: L, isDeleted: { $ne: true }, seatNumber: seatRegex(cmd.seatKey), ...scopeOf(req) });
    if (!seat) {
        return answer(L, adminId, prompt, 'VOICE_SEAT_STATUS', say(h, `Seat ${cmd.seat} nahi mili. Seat number check karke dobara boliye.`, `Seat ${cmd.seat} was not found. Check the seat number and try again.`), { kind: 'seat', found: false, seat: cmd.seat });
    }
    const [d] = await require('./seat.service').decorateSeats([seat], L);
    const ids = (d.occupants || []).map((o) => o.student).filter(Boolean);
    const names = new Map((await Student.find({ _id: { $in: ids }, libraryId: L }).select('name').lean()).map((s) => [String(s._id), s.name]));
    const people = (d.occupants || []).map((o) => ({ name: names.get(String(o.student?._id || o.student)) || 'Student', shift: o.shift?.fullDay ? (h ? 'poora din' : 'full day') : o.shift ? shiftText12(o.shift) : '' }));
    const no = seat.seatNumber;
    const windows = (d.freeWindows || []).map((w) => clockRange12(w.start, w.end, '–')).join(', ');
    const where = [seat.type, seat.floor && `floor ${seat.floor}`, seat.room].filter(Boolean).join(', ');
    const who = people.map((p) => `${p.name}${p.shift ? ` (${p.shift})` : ''}`).join(', ');
    let reply;
    if (d.status === 'available') reply = say(h, `Haan, Seat ${no} khali hai ✅${where ? ` (${where})` : ''}.`, `Yes, seat ${no} is free ✅${where ? ` (${where})` : ''}.`);
    else if (d.status === 'occupied' && d.shiftState === 'partly_free') reply = say(h, `Seat ${no} par ${who} hain. ${windows} ke beech ye seat khali hai.`, `Seat ${no} is taken by ${who}. It is free between ${windows}.`);
    else if (d.status === 'occupied') reply = say(h, `Nahi, Seat ${no} bhari hai: ${who}.`, `No, seat ${no} is taken: ${who}.`);
    else if (d.status === 'reserved') reply = say(h, `Seat ${no} abhi reserved hai.`, `Seat ${no} is reserved right now.`);
    else reply = say(h, `Seat ${no} abhi ${d.status === 'maintenance' ? 'maintenance me' : 'blocked'} hai${seat.blockedReason ? ` (${seat.blockedReason})` : ''}.`, `Seat ${no} is ${d.status === 'maintenance' ? 'under maintenance' : 'blocked'}${seat.blockedReason ? ` (${seat.blockedReason})` : ''}.`);
    return answer(L, adminId, prompt, 'VOICE_SEAT_STATUS', reply, {
        kind: 'seat', found: true, seat: { id: String(seat._id), number: no, status: d.status, shiftState: d.shiftState, freeWindows: d.freeWindows || [], occupants: people, where },
    });
};

/** Answers a voice command, or returns null so the normal assistant handles the text. */
const handle = async (L, adminId, req, prompt) => {
    const cmd = parseVoiceCommand(prompt);
    if (cmd.kind === 'COLLECT_FEE') return proposeCollect(L, adminId, req, prompt, cmd);
    if (cmd.kind === 'TODAY_ATTENDANCE') return todayAttendance(L, adminId, req, prompt, cmd);
    if (cmd.kind === 'SEAT_STATUS') return seatStatus(L, adminId, req, prompt, cmd);
    return null;
};

module.exports = { handle, executeCollect, _seatRegex: seatRegex };
