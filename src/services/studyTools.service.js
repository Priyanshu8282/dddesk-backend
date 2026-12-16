const ApiError = require('../utils/ApiError');
const StudentNote = require('../models/studentNote.model');
const StudentHabit = require('../models/studentHabit.model');
const StudentHabitLog = require('../models/studentHabitLog.model');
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

module.exports = {
    listNotes, createNote, updateNote, deleteNote,
    listHabits, createHabit, renameHabit, deleteHabit, setHabitToday
};
