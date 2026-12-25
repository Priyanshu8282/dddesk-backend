/**
 * Daily study messages to students: one friendly push a day, sent between 8 and 10 am IST at a time of its own for each
 * student (spread over twelve 10-minute slots). On a festival the wish replaces the daily line; a student on a streak
 * or away for a few days gets a line about that; everyone else gets the next line of a rotating pool (no repeat for
 * at least a month).
 *
 * Who gets it: active students with a running plan, a phone registered for pushes, their own switch on
 * (Student.dailyMessages), in an active library that has app notifications and daily messages on
 * (notificationPrefs.push / .dailyMotivation), while the platform switch is on (platform settings `engagement`).
 * At most one a day: the IST day is claimed on the student (lastDailyMessageOn) before sending, so restarts, retries
 * and several servers can never send twice.
 */
const crypto = require('crypto');
const Student = require('../models/student.model');
const Library = require('../models/library.model');
const Attendance = require('../models/attendance.model');
const { startOfDayIST, DAY_MS } = require('../utils/time');

const SLOTS = 12; // 08:00 to 09:50 IST, every 10 minutes
const STREAK_DAYS = 3;
const AWAY_MIN_DAYS = 4;
const AWAY_MAX_DAYS = 10; // after that, the normal daily line (no nagging)

// {name} first name, {seat} seat number, {library} library name. [title, body]
const DAILY = [
  ['Good morning, {name} ☀️', 'Chai ready? Books ready? Chalo, aaj ka target smash karte hain 📚'],
  ['{name}, your seat is waiting 🪑', 'Seat {seat} ne bola: "aaj aa rahe ho na?" Don\'t keep it waiting 😄'],
  ['Small steps, big results 🚀', 'Sirf 2 ghante ka deep focus aaj. Bas itna. Kal ka "you" thank you bolega.'],
  ['Exams don\'t scare toppers 😎', 'Toppers scare exams. Aaj thoda revision, thoda practice, full confidence!'],
  ['Phone ko bhi break chahiye 📵', 'Silent mode on, notes open, timer set. Distraction ko aaj chhutti do.'],
  ['{name}, a quick reminder 💡', 'Consistency > motivation. Aaj bhi aao, chahe thoda hi padho.'],
  ['Your future self called 📞', 'They said: "thanks for showing up today". Make it true, {name}!'],
  ['Rise and grind ☕', '{library} is open and the AC is on. Perfect weather for padhai 😉'],
  ['One chapter a day 📖', 'Ek chapter roz = 30 chapters a month. Simple maths, big difference.'],
  ['Mission: focus mode 🎯', 'Pomodoro try karo: 25 min padhai, 5 min break. Repeat 4 times. Boom 💥'],
  ['{name}, no zero days 🔥', 'Even 30 minutes counts. Aaj zero mat hone dena.'],
  ['Hard work loading… ⏳', '99% complete. Bas aaj library aake 100% kar do 😄'],
  ['Revision is the secret sauce 🍝', 'Jo kal padha tha, aaj 15 minute mein dohra lo. Memory pakki!'],
  ['Dream big, study bigger 🌟', 'Woh result jo tum imagine karte ho? It starts with today\'s session.'],
  ['Hey {name} 👋', 'Water bottle ✅ Notes ✅ Headphones ✅ Ab bas aap chahiye library mein!'],
  ['Weak topic = hidden marks 🕵️', 'Aaj ek weak topic pick karo aur use strong bana do. Marks wahi chhupe hain.'],
  ['Focus like a hawk 🦅', 'One task at a time. Multitasking ko bolo bye-bye.'],
  ['Mock test day? 📝', 'Ek mock test do, galtiyan likho, unhe theek karo. That\'s how ranks are made.'],
  ['{name}, you\'ve got this 💪', 'Doubts aayenge, thakaan bhi. But you are tougher than both.'],
  ['Morning brain = super brain 🧠', 'Subah ka time sabse fresh hota hai. Toughest subject pehle!'],
  ['Notes > notifications 📒', 'Ye notification band karo aur notes kholo 😄 See you at {library}!'],
  ['Progress, not perfection ✨', 'Perfect plan ka wait mat karo. Start karo, improve karte jao.'],
  ['Your seat misses you 🥺', 'Seat {seat} is feeling lonely. Aaj usse company de do, {name}!'],
  ['Discipline beats talent ⚡', 'Talent sabke paas hai. Roz aana sirf champions karte hain.'],
  ['Short break, long gains 🧘', 'Har ghante 5 minute stretch karo. Body happy, mind sharp.'],
  ['Goal check 🎯', 'Aaj ka ek clear goal likho. Shaam ko tick lagana kitna satisfying hoga!'],
  ['The grind is real 🏋️', 'Har page jo aaj padhoge, exam hall mein tumhare saath hoga.'],
  ['Hello future officer 🫡', 'Ya engineer, doctor, CA… jo bhi banna hai, raasta library se hi jaata hai.'],
  ['{name}, quick motivation 🚀', 'Log puchenge "kaise kiya?". Answer hoga: "roz aata tha". Aaj bhi aao!'],
  ['Brain fuel ⛽', 'Achha nashta, paani aur 7 ghante neend. Topper wali diet 😄'],
  ['Silence is golden 🤫', '{library} ka shaant mahaul is waiting. Perfect for deep work.'],
  ['Tiny wins count 🏆', 'Aaj ka ek chhota target poora karo. Chhoti jeet, bada confidence.'],
  ['Weekend ya weekday? 📅', 'Exam ko farak nahi padta. Consistency ko bhi nahi. See you today!'],
  ['Stay curious 🔍', 'Jo samajh na aaye, use poocho, likho, dobara padho. Curiosity = marks.'],
  ['Let\'s go, {name}! 🏁', 'Aaj ka din, aapka din. Library mein milte hain 📚'],
];

const STREAK = [
  ['🔥 {streak}-day streak, {name}!', 'Kya baat hai! Streak mat todna, aaj bhi aa jao 💪'],
  ['On fire 🔥', '{streak} din lagatar! Champions aise hi bante hain. Keep going!'],
  ['Streak alert 🚨', '{streak} days in a row at {library}. Aaj {streakNext} banate hain?'],
  ['Unstoppable 🚀', '{name}, {streak} din ka streak. Ab rukna mana hai 😎'],
];

const AWAY = [
  ['We miss you, {name} 🥺', '{away} din ho gaye! Seat {seat} aapko yaad kar rahi hai. Aaj aa jao?'],
  ['Comeback time 💪', 'Break ho gaya, ab comeback ka time hai. {library} mein milte hain!'],
  ['Hey {name}, all good? 🙂', 'Kuch din se dikhe nahi. Thoda sa bhi padho, restart ho jayega 📚'],
  ['Your goals are waiting 🎯', '{away} din ka gap. Koi baat nahi, aaj se phir shuru karte hain!'],
];

// Fixed-date days, every year ("MM-DD"). Moon-dated festivals come from the platform settings (they move each year).
const FIXED_DAYS = [
  { md: '01-01', name: 'New Year', title: 'Happy New Year, {name}! 🎉', body: 'Naya saal, naye goals. Is saal ka sabse achha decision: roz library aana 📚' },
  { md: '01-12', name: 'National Youth Day', title: 'Happy National Youth Day 🇮🇳', body: '"Arise, awake and stop not till the goal is reached." Aaj ka din aapke goal ke naam, {name}!' },
  { md: '01-14', name: 'Makar Sankranti', title: 'Happy Makar Sankranti 🪁', body: 'Patang ki tarah aapke goals bhi oonche udein, {name}! Til-gud khao, padhai karo 😄' },
  { md: '01-26', name: 'Republic Day', title: 'Happy Republic Day 🇮🇳', body: 'Desh ka future aap jaise mehnati students ke haath mein hai, {name}. Jai Hind!' },
  { md: '08-15', name: 'Independence Day', title: 'Happy Independence Day 🇮🇳', body: 'Aazadi distraction se bhi zaroori hai 😄 Aaj ek focused session, desh ke naam!' },
  { md: '09-05', name: "Teachers' Day", title: "Happy Teachers' Day 🙏", body: 'Un sab teachers ko thank you jinhone padhna sikhaya. Aaj unhe proud feel karwao, {name}!' },
  { md: '10-02', name: 'Gandhi Jayanti', title: 'Happy Gandhi Jayanti 🕊️', body: '"Live as if you were to die tomorrow. Learn as if you were to live forever." Have a great day, {name}!' },
  { md: '12-25', name: 'Christmas', title: 'Merry Christmas, {name}! 🎄', body: 'Santa ka gift: ek productive day 🎁 Enjoy the festival, aur thodi padhai bhi!' },
];

const festivalLine = (name) => [`Happy ${name}, {name}! 🎉`, `${name} ki dher saari shubhkamnayein! Khushiyan manao, aur goals ko mat bhoolna 📚`];

const hash = (s) => parseInt(crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8), 16);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null && vars[k] !== '' ? String(vars[k]) : ''));
// Lines that need a seat number are skipped for students without one
const needsSeat = (line) => line.some((t) => t.includes('{seat}'));

/** IST calendar day "YYYY-MM-DD" for a moment */
const istDay = (d = new Date()) => new Date(startOfDayIST(d).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
/** The student's sending slot (0-11) between 08:00 and 09:50 IST: stable per student, spread evenly */
const slotOf = (studentId) => hash(`slot:${studentId}`) % SLOTS;

/** Today's festival, if any: a platform entry for the exact date first, then the built-in fixed days. */
const festivalFor = (day, platformFestivals = []) => {
    const custom = (platformFestivals || []).find((f) => f && f.date === day);
    if (custom) {
        const [title, body] = festivalLine(custom.name);
        return { name: custom.name, title, body: custom.message ? custom.message : body };
    }
    const fixed = FIXED_DAYS.find((f) => f.md === day.slice(5));
    return fixed ? { name: fixed.name, title: fixed.title, body: fixed.body } : null;
};

/**
 * Pure: the message for one student on one day. `activity` = { streak, awayDays } from attendance.
 * Rotates through the pool by day, starting at a per-student offset, so a line repeats only after the pool runs out.
 */
const pickMessage = ({ studentId, name, seat, libraryName, day, festival, activity = {} }) => {
    const vars = { name: firstName(name), seat, library: libraryName || 'your library', streak: activity.streak, streakNext: (activity.streak || 0) + 1, away: activity.awayDays };
    const dayNo = Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
    const offset = hash(studentId);
    let kind = 'daily';
    let line;
    if (festival) {
        kind = 'festival';
        line = [festival.title, festival.body];
    } else if (activity.streak >= STREAK_DAYS) {
        kind = 'streak';
        line = STREAK[(dayNo + offset) % STREAK.length];
    } else if (activity.awayDays >= AWAY_MIN_DAYS && activity.awayDays <= AWAY_MAX_DAYS) {
        kind = 'away';
        line = AWAY[(dayNo + offset) % AWAY.length];
        if (!seat && needsSeat(line)) line = AWAY[1];
    } else {
        const pool = seat ? DAILY : DAILY.filter((l) => !needsSeat(l));
        line = pool[(dayNo + offset) % pool.length];
    }
    return { kind, title: fill(line[0], vars).replace(/\s+/g, ' ').trim(), body: fill(line[1], vars).replace(/\s+/g, ' ').trim() };
};

/**
 * Streak (days in a row with a check-in, ending yesterday) and days away (since the last check-in, capped) for the given
 * students of one library, from the last AWAY_MAX_DAYS + 1 days of attendance.
 */
const activityFor = async (libraryId, students, now) => {
    const today = startOfDayIST(now).getTime();
    const since = new Date(today - (AWAY_MAX_DAYS + 1) * DAY_MS);
    const rows = await Attendance.aggregate([
        { $match: { libraryId, studentId: { $in: students.map((s) => s._id) }, status: 'present', date: { $gte: since } } },
        { $group: { _id: '$studentId', days: { $addToSet: '$date' } } },
    ]);
    const daysBy = new Map(rows.map((r) => [String(r._id), new Set(r.days.map((d) => startOfDayIST(new Date(d)).getTime()))]));
    const out = new Map();
    for (const s of students) {
        const days = daysBy.get(String(s._id)) || new Set();
        let streak = 0;
        while (days.has(today - (streak + 1) * DAY_MS)) streak += 1;
        // days since the last check-in; with none in the window, days since the plan started (only if that is recent)
        const last = [...days].filter((d) => d < today).sort((a, b) => b - a)[0];
        const started = s.planStartDate ? startOfDayIST(new Date(s.planStartDate)).getTime() : null;
        const from = last !== undefined ? last : started !== null && today - started <= AWAY_MAX_DAYS * DAY_MS ? started : null;
        const awayDays = from === null ? 0 : Math.round((today - from) / DAY_MS);
        out.set(String(s._id), { streak, awayDays: awayDays >= AWAY_MIN_DAYS ? awayDays : 0 });
    }
    return out;
};

/**
 * Sends the daily message to every eligible student whose slot is `slot` (null = every slot: catch-up run).
 * Returns counts. Never throws for a single student.
 */
const sendDailyMessages = async ({ now = new Date(), slot = null } = {}) => {
    const res = { libraries: 0, considered: 0, sent: 0, skipped: 0, failed: 0 };
    const settings = require('./platformSettings.service');
    await settings.ensureFresh().catch(() => {});
    const cfg = (settings.current() || {}).engagement || {};
    if (cfg.dailyMessages === false) return { ...res, disabled: true };

    const day = istDay(now);
    const festival = festivalFor(day, cfg.festivals);
    const { notifyStudent } = require('./firebase.service');

    const libraries = await Library.find({
        status: 'active', isDeleted: false,
        'notificationPrefs.push': { $ne: false }, 'notificationPrefs.dailyMotivation': { $ne: false },
    }).select('_id name').lean();

    for (const lib of libraries) {
        res.libraries += 1;
        const candidates = await Student.find({
            libraryId: lib._id, isDeleted: false, status: 'active', planStatus: 'active',
            dailyMessages: { $ne: false }, lastDailyMessageOn: { $ne: day },
        }).select('_id name seatNumber fcmTokens planStartDate').lean();
        const mine = slot === null ? candidates : candidates.filter((s) => slotOf(s._id) === slot);
        if (!mine.length) continue;
        res.considered += mine.length;

        let activity = new Map();
        if (!festival) activity = await activityFor(lib._id, mine, now).catch(() => new Map());

        for (const s of mine) {
            try {
                // claim today first: whoever wins sends, everyone else skips
                const claim = await Student.updateOne({ _id: s._id, lastDailyMessageOn: { $ne: day } }, { $set: { lastDailyMessageOn: day } });
                if (!claim.modifiedCount) { res.skipped += 1; continue; }
                const msg = pickMessage({ studentId: s._id, name: s.name, seat: s.seatNumber, libraryName: lib.name, day, festival, activity: activity.get(String(s._id)) });
                await notifyStudent(
                    s._id,
                    msg.title,
                    msg.body,
                    { type: 'daily_motivation', kind: msg.kind, screen: 'home' },
                    msg.kind === 'festival' ? 'announcement' : 'system_alert'
                );
                res.sent += 1;
            } catch (e) {
                res.failed += 1;
                console.error('[engagement] daily message failed for a student:', e.message);
            }
        }
    }
    return res;
};

module.exports = { sendDailyMessages, pickMessage, festivalFor, slotOf, istDay, SLOTS, _pools: { DAILY, STREAK, AWAY, FIXED_DAYS } };
