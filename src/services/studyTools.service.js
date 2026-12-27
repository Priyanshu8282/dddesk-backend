const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const StudentNote = require('../models/studentNote.model');
const StudentHabit = require('../models/studentHabit.model');
const StudentHabitLog = require('../models/studentHabitLog.model');
const StudentFocusSession = require('../models/studentFocusSession.model');
const StudentExam = require('../models/studentExam.model');
const { startOfDayIST, addDaysIST, istDateKey } = require('../utils/time');

// ─── Notes ────────────────────────────────────────────────────────────────────
const listNotes = (studentId, libraryId) =>
    StudentNote.find({ studentId, libraryId }).sort({ pinned: -1, updatedAt: -1 }).lean();

const getOwnNote = async (id, studentId, libraryId) => {
    const note = await StudentNote.findOne({ _id: id, studentId, libraryId });
    if (!note) throw new ApiError(404, 'Note not found');
    return note;
};

const createNote = (studentId, libraryId, { title, body }) =>
    StudentNote.create({ studentId, libraryId, title: title || '', body: body || '' });

const updateNote = async (id, studentId, libraryId, { title, body, pinned }) => {
    const note = await getOwnNote(id, studentId, libraryId);
    if (title !== undefined) note.title = title;
    if (body !== undefined) note.body = body;
    if (pinned !== undefined) note.pinned = pinned;
    await note.save();
    return note;
};

const deleteNote = async (id, studentId, libraryId) => {
    const res = await StudentNote.deleteOne({ _id: id, studentId, libraryId });
    if (!res.deletedCount) throw new ApiError(404, 'Note not found');
};

// ─── Habits ───────────────────────────────────────────────────────────────────
const HISTORY_DAYS = 35; // enough to show a 5-week dot grid and compute a real streak

/** Current streak of consecutive done days, counting back from today. Today itself does not break the streak
 * until the day is over (it just is not counted yet if it has no tick). */
const computeStreak = (doneDateKeys, todayKey) => {
    let streak = 0;
    // walk backwards from the newest countable day (today if already ticked, otherwise yesterday) while each day is done
    let day = doneDateKeys.has(todayKey) ? startOfDayIST() : addDaysIST(new Date(), -1);
    for (let n = 0; n < HISTORY_DAYS; n++) {
        const key = istDateKey(day);
        if (!doneDateKeys.has(key)) break;
        streak++;
        day = addDaysIST(day, -1);
    }
    return streak;
};

const listHabits = async (studentId, libraryId) => {
    const habits = await StudentHabit.find({ studentId, libraryId, archived: false }).sort({ sortOrder: 1, createdAt: 1 }).lean();
    if (!habits.length) return [];

    const since = addDaysIST(new Date(), -(HISTORY_DAYS - 1));
    const logs = await StudentHabitLog.find({
        habitId: { $in: habits.map((h) => h._id) }, studentId, date: { $gte: since }
    }).lean();

    const byHabit = new Map();
    for (const log of logs) {
        if (!log.done) continue;
        const key = istDateKey(log.date);
        if (!byHabit.has(String(log.habitId))) byHabit.set(String(log.habitId), new Set());
        byHabit.get(String(log.habitId)).add(key);
    }

    const todayKey = istDateKey(new Date());
    return habits.map((h) => {
        const doneKeys = byHabit.get(String(h._id)) || new Set();
        const last7 = [];
        for (let i = 6; i >= 0; i--) {
            const d = addDaysIST(new Date(), -i);
            const key = istDateKey(d);
            last7.push({ date: key, done: doneKeys.has(key) });
        }
        return {
            _id: h._id, name: h.name, icon: h.icon, createdAt: h.createdAt,
            doneToday: doneKeys.has(todayKey),
            streak: computeStreak(doneKeys, todayKey),
            last7
        };
    });
};

const getOwnHabit = async (id, studentId, libraryId) => {
    const habit = await StudentHabit.findOne({ _id: id, studentId, libraryId, archived: false });
    if (!habit) throw new ApiError(404, 'Habit not found');
    return habit;
};

const MAX_ACTIVE_HABITS = 20;

const createHabit = async (studentId, libraryId, { name, icon }) => {
    const count = await StudentHabit.countDocuments({ studentId, libraryId, archived: false });
    if (count >= MAX_ACTIVE_HABITS) throw new ApiError(400, `You can track up to ${MAX_ACTIVE_HABITS} habits at a time`);
    return StudentHabit.create({ studentId, libraryId, name, icon: icon || undefined, sortOrder: count });
};

const renameHabit = async (id, studentId, libraryId, { name, icon }) => {
    const habit = await getOwnHabit(id, studentId, libraryId);
    if (name !== undefined) habit.name = name;
    if (icon !== undefined) habit.icon = icon;
    await habit.save();
    return habit;
};

const deleteHabit = async (id, studentId, libraryId) => {
    const habit = await StudentHabit.findOneAndUpdate({ _id: id, studentId, libraryId }, { archived: true }, { new: true });
    if (!habit) throw new ApiError(404, 'Habit not found');
};

// A random cheerful nudge when a habit is ticked for the day, the same kind of small-delight push notification
// apps like Zomato/Rapido send on an order or ride ("Food on the way!" / "Driver found!"). One is picked at random
// so two days in a row do not read the same push, and it is sent only once per habit per day (see setHabitToday).
const HABIT_CHEER_MESSAGES = [
    (name) => `Nice! "${name}" done for today. Small steps, big progress.`,
    (name) => `Ticked off "${name}". That is one more brick in the wall.`,
    (name) => `You showed up for "${name}" today. That is what counts.`,
    (name) => `"${name}" done. Future you says thanks.`,
    (name) => `Another day, another win on "${name}". Keep going!`,
    (name) => `Consistency beats motivation — and you just proved it with "${name}".`,
];
const sendHabitCheer = async (studentId, habitName, streak) => {
    try {
        const { notifyStudent } = require('./firebase.service');
        const pick = HABIT_CHEER_MESSAGES[Math.floor(Math.random() * HABIT_CHEER_MESSAGES.length)];
        const body = streak > 1 ? `${pick(habitName)} ${streak}-day streak!` : pick(habitName);
        await notifyStudent(studentId, 'Habit done ✓', body, { habitId: '' }, 'habit_cheer');
    } catch (_) { /* best effort, like every other attendance/habit alert */ }
};

/** Toggle (or set) today's tick for a habit. Idempotent: calling it twice with the same `done` is a no-op. */
const setHabitToday = async (id, studentId, libraryId, done) => {
    const habit = await getOwnHabit(id, studentId, libraryId); // ownership check, 404 if not this student's habit
    const date = startOfDayIST();
    if (done === false) {
        await StudentHabitLog.deleteOne({ habitId: id, date });
        return { doneToday: false };
    }
    const prev = await StudentHabitLog.findOne({ habitId: id, date }).lean();
    await StudentHabitLog.updateOne(
        { habitId: id, date },
        { $set: { done: true, studentId, libraryId } },
        { upsert: true }
    );
    // only cheer on a genuinely NEW tick for today, not a repeat call with the same state
    if (!prev || !prev.done) {
        const since = addDaysIST(date, -(HISTORY_DAYS - 1));
        const recent = await StudentHabitLog.find({ habitId: id, done: true, date: { $gte: since } }).select('date').lean();
        const doneKeys = new Set([istDateKey(date), ...recent.map((l) => istDateKey(l.date))]);
        sendHabitCheer(studentId, habit.name, computeStreak(doneKeys, istDateKey(date))).catch(() => {});
    }
    return { doneToday: true };
};

// ─── Focus timer ──────────────────────────────────────────────────────────────
// A finished session is uploaded once by the app; `clientId` makes a retry (offline queue, flaky network) a no-op.
const MAX_SESSION_MINUTES = 600;
const MAX_SESSIONS_PER_DAY = 200; // far above any real day; stops a buggy client from flooding the collection
const FOCUS_BACKDATE_DAYS = 60;  // how old a late (queued offline) session may be

const isDuplicateKey = (err) => err && err.code === 11000;
const toObjectId = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));

/** Per-day totals for the last `days` IST days (oldest first, zero-filled), today's numbers, a 7-day total and the streak. */
const focusStats = async (studentId, libraryId, days = 14) => {
    const todayKey = istDateKey(new Date());
    // look back far enough to count a long streak, not just the days shown
    const sinceKey = istDateKey(addDaysIST(new Date(), -Math.max(days, FOCUS_BACKDATE_DAYS)));
    const rows = await StudentFocusSession.aggregate([
        { $match: { studentId: toObjectId(studentId), libraryId: toObjectId(libraryId), day: { $gte: sinceKey } } },
        { $group: { _id: '$day', minutes: { $sum: '$minutes' }, sessions: { $sum: '$sessions' } } }
    ]);
    const byDay = new Map(rows.map((r) => [r._id, { minutes: r.minutes, sessions: r.sessions }]));
    const dayAt = (n) => istDateKey(addDaysIST(new Date(), -n));
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
        const key = dayAt(i);
        const v = byDay.get(key) || { minutes: 0, sessions: 0 };
        series.push({ date: key, minutes: v.minutes, sessions: v.sessions });
    }
    const week = { minutes: 0, sessions: 0 };
    for (let i = 0; i < 7; i++) {
        const v = byDay.get(dayAt(i));
        if (v) { week.minutes += v.minutes; week.sessions += v.sessions; }
    }
    // consecutive days with focus, ending today (or yesterday while today has nothing yet)
    let streak = 0;
    for (let n = byDay.has(todayKey) ? 0 : 1; n <= FOCUS_BACKDATE_DAYS && byDay.has(dayAt(n)); n++) streak++;
    const today = byDay.get(todayKey) || { minutes: 0, sessions: 0 };
    return { today: { date: todayKey, ...today }, week, streak, days: series };
};

const SESSION_FIELDS = '_id day minutes sessions startedAt endedAt createdAt';
const pickSession = (d) => ({ _id: d._id, day: d.day, minutes: d.minutes, sessions: d.sessions, startedAt: d.startedAt, endedAt: d.endedAt, createdAt: d.createdAt });

const logFocusSession = async (studentId, libraryId, { minutes, startedAt, endedAt, clientId }) => {
    const now = Date.now();
    const end = endedAt ? new Date(endedAt) : new Date(now);
    if (end.getTime() > now + 5 * 60 * 1000) throw new ApiError(400, 'A focus session cannot end in the future');
    if (end.getTime() < addDaysIST(new Date(now), -FOCUS_BACKDATE_DAYS).getTime()) throw new ApiError(400, 'This focus session is too old to save');
    const mins = Math.min(MAX_SESSION_MINUTES, minutes);
    const start = startedAt ? new Date(startedAt) : new Date(end.getTime() - mins * 60 * 1000);
    if (start.getTime() > end.getTime()) throw new ApiError(400, 'A session cannot start after it ends');

    if (clientId) {
        const existing = await StudentFocusSession.findOne({ studentId, libraryId, clientId }).lean();
        if (existing) return pickSession(existing);
    }
    const day = istDateKey(end);
    const count = await StudentFocusSession.countDocuments({ studentId, libraryId, day });
    if (count >= MAX_SESSIONS_PER_DAY) throw new ApiError(400, 'Too many focus sessions for one day');
    try {
        const doc = await StudentFocusSession.create({ studentId, libraryId, day, minutes: mins, sessions: 1, startedAt: start, endedAt: end, clientId: clientId || undefined });
        return pickSession(doc);
    } catch (err) {
        if (isDuplicateKey(err) && clientId) {
            const existing = await StudentFocusSession.findOne({ studentId, libraryId, clientId }).lean();
            if (existing) return pickSession(existing);
        }
        throw err;
    }
};

const listFocusSessions = (studentId, libraryId, limit = 30) =>
    StudentFocusSession.find({ studentId, libraryId }).sort({ day: -1, endedAt: -1, createdAt: -1 }).limit(limit).select(SESSION_FIELDS).lean();

const deleteFocusSession = async (id, studentId, libraryId) => {
    const res = await StudentFocusSession.deleteOne({ _id: id, studentId, libraryId });
    if (!res.deletedCount) throw new ApiError(404, 'Focus session not found');
};

/** The app's old on-device daily totals, uploaded once. Idempotent: each day becomes one row keyed 'import:YYYY-MM-DD'. */
const importFocusDays = async (studentId, libraryId, days) => {
    const todayKey = istDateKey(new Date());
    const oldest = istDateKey(addDaysIST(new Date(), -FOCUS_BACKDATE_DAYS));
    const valid = days.filter((d) => d.date <= todayKey && d.date >= oldest);
    if (valid.length) {
        await StudentFocusSession.bulkWrite(valid.map((d) => ({
            updateOne: {
                filter: { studentId, clientId: `import:${d.date}` },
                update: { $setOnInsert: { studentId, libraryId, clientId: `import:${d.date}`, day: d.date, minutes: d.minutes, sessions: d.sessions } },
                upsert: true
            }
        })), { ordered: false });
    }
    return { imported: valid.length, skipped: days.length - valid.length };
};

// ─── Exam countdown ───────────────────────────────────────────────────────────
const MAX_EXAMS = 50;
const EXAM_FIELDS = '_id name date subject notes createdAt updatedAt';
const pickExam = (d) => ({ _id: d._id, name: d.name, date: d.date, subject: d.subject || '', notes: d.notes || '', createdAt: d.createdAt, updatedAt: d.updatedAt });

const listExams = (studentId, libraryId) =>
    StudentExam.find({ studentId, libraryId }).sort({ date: 1, name: 1 }).select(EXAM_FIELDS).lean();

const createExam = async (studentId, libraryId, { name, date, subject, notes, clientId }) => {
    if (clientId) {
        const existing = await StudentExam.findOne({ studentId, libraryId, clientId }).lean();
        if (existing) return pickExam(existing);
    }
    const count = await StudentExam.countDocuments({ studentId, libraryId });
    if (count >= MAX_EXAMS) throw new ApiError(400, `You can keep up to ${MAX_EXAMS} exams. Delete a finished one first`);
    try {
        const doc = await StudentExam.create({ studentId, libraryId, name, date, subject: subject || '', notes: notes || '', clientId: clientId || undefined });
        return pickExam(doc);
    } catch (err) {
        if (isDuplicateKey(err) && clientId) {
            const existing = await StudentExam.findOne({ studentId, libraryId, clientId }).lean();
            if (existing) return pickExam(existing);
        }
        throw err;
    }
};

const updateExam = async (id, studentId, libraryId, { name, date, subject, notes }) => {
    const exam = await StudentExam.findOne({ _id: id, studentId, libraryId });
    if (!exam) throw new ApiError(404, 'Exam not found');
    if (name !== undefined) exam.name = name;
    if (date !== undefined) exam.date = date;
    if (subject !== undefined) exam.subject = subject;
    if (notes !== undefined) exam.notes = notes;
    await exam.save();
    return pickExam(exam);
};

const deleteExam = async (id, studentId, libraryId) => {
    const res = await StudentExam.deleteOne({ _id: id, studentId, libraryId });
    if (!res.deletedCount) throw new ApiError(404, 'Exam not found');
};

/** The app's old on-device exam list, uploaded once. Idempotent on each exam's clientId (its old local id). */
const importExams = async (studentId, libraryId, exams) => {
    const ids = [...new Set(exams.map((e) => e.clientId))];
    const known = new Set((await StudentExam.find({ studentId, clientId: { $in: ids } }).select('clientId').lean()).map((e) => e.clientId));
    const seen = new Set();
    const fresh = exams.filter((e) => !known.has(e.clientId) && !seen.has(e.clientId) && seen.add(e.clientId));
    const room = Math.max(0, MAX_EXAMS - await StudentExam.countDocuments({ studentId, libraryId }));
    const take = fresh.slice(0, room);
    if (take.length) {
        await StudentExam.bulkWrite(take.map((e) => ({
            updateOne: {
                filter: { studentId, clientId: e.clientId },
                update: { $setOnInsert: { studentId, libraryId, clientId: e.clientId, name: e.name, date: e.date, subject: e.subject || '', notes: e.notes || '' } },
                upsert: true
            }
        })), { ordered: false });
    }
    return { imported: take.length, skipped: exams.length - take.length };
};

module.exports = {
    listNotes, createNote, updateNote, deleteNote,
    listHabits, createHabit, renameHabit, deleteHabit, setHabitToday,
    focusStats, logFocusSession, listFocusSessions, deleteFocusSession, importFocusDays,
    listExams, createExam, updateExam, deleteExam, importExams
};
