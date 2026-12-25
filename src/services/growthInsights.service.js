/**
 * Growth insights for the owner (web "Growth insights" page):
 *
 *   At-risk students: active members whose plan is still running but who have not come for N+ days (default 4).
 *   They are the ones most likely not to renew. Each comes with a ready WhatsApp message (opened on the owner's own
 *   WhatsApp) and can be sent a push reminder (at most one per student per day).
 *
 *   Seat optimizer: seat use per shift (from the shifts of the students sitting on each seat), the empty seats and the
 *   monthly revenue they leave on the table, and offer suggestions that can be created with one tap (a coupon limited
 *   to that shift's plans and to the number of empty seats, shown on the library website).
 *
 * Staff limited to some branches see only those branches.
 */
const Student = require('../models/student.model');
const Seat = require('../models/seat.model');
const Plan = require('../models/plan.model');
const Payment = require('../models/payment.model');
const Attendance = require('../models/attendance.model');
const Library = require('../models/library.model');
const Notification = require('../models/notification.model');
const Coupon = require('../models/coupon.model');
const ApiError = require('../utils/ApiError');
const { startOfDayIST, DAY_MS } = require('../utils/time');
const { branchFilter } = require('../utils/branchScope');
const { shiftOf, overlaps, FULL_DAY } = require('../utils/seatShift');

const NON_LIVE = ['cancelled', 'waived', 'refunded'];
const NUDGE_TYPE = 'at_risk_nudge';
const NUDGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_REMIND = 100;
const LOW_OCCUPANCY = 60; // % below which a shift gets an offer suggestion
const OFFER_DAYS = 15;

const scopeOf = (req) => (req ? branchFilter(req) : {});
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';
const ten = (m) => String(m || '').replace(/\D/g, '').slice(-10);
const r0 = (n) => Math.round(Number(n) || 0);
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const dayText = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '');
const planPrice = (p) => (p ? (p.finalPrice ?? Math.max(0, (p.price || 0) - (p.discount || 0))) : 0);
const planDays = (p) => Number(p?.durationDays) || Plan.DURATION_DAYS?.[p?.durationType] || 30;
/** a plan's price per 30 days, so plans of different lengths compare */
const monthly = (p) => r0((planPrice(p) * 30) / planDays(p));

/* ===================================================================== at risk */

/** Pure: risk level and score from days away, days of plan left and money owed. */
const riskOf = ({ daysAway, daysLeft, due }) => {
    const score = daysAway * 2 + (daysLeft <= 7 ? 12 : daysLeft <= 15 ? 6 : 0) + (due > 0 ? 4 : 0);
    const level = daysAway >= 7 || daysLeft <= 7 ? 'high' : 'medium';
    return { score, level };
};

/** Pure: the reminder in the owner's voice, Hinglish (WhatsApp text and push body share the wording). */
const nudgeText = ({ name, daysAway, expiry, seat, libraryName }) => {
    const n = firstName(name);
    const seatBit = seat ? ` Aapki seat ${seat} aapka intezaar kar rahi hai 🪑` : '';
    return {
        title: `${n}, hum aapko miss kar rahe hain 📚`,
        body: `${daysAway} din se aap library nahi aaye. Aapka plan ${dayText(expiry)} tak hai, uska poora fayda uthaiye!${seatBit}`,
        whatsapp: `Namaste ${n} 🙏\n\n${libraryName || 'Library'} se baat kar rahe hain. ${daysAway} din se aap library nahi aaye, sab theek hai? 🙂\nAapka plan ${dayText(expiry)} tak active hai.${seatBit}\n\nAaj milte hain! 📚`,
    };
};

const atRisk = async (L, req, { days = 4 } = {}) => {
    const now = new Date();
    const today = startOfDayIST(now).getTime();
    const scope = scopeOf(req);
    const students = await Student.find({
        libraryId: L, isDeleted: false, status: 'active', planStatus: 'active', expiryDate: { $gte: now }, ...scope,
    }).select('name mobile seatNumber planId planStartDate expiryDate fcmTokens branchId').populate('planId', 'name price discount finalPrice durationDays durationType').lean();
    if (!students.length) return { days, total: 0, students: [], summary: { high: 0, medium: 0, renewalsAtRisk: 0 } };

    const ids = students.map((s) => s._id);
    const [visits, dues, nudges, lib] = await Promise.all([
        Attendance.aggregate([
            { $match: { libraryId: L, studentId: { $in: ids }, status: 'present' } },
            { $group: { _id: '$studentId', last: { $max: '$date' } } },
        ]),
        Payment.aggregate([
            { $match: { libraryId: L, studentId: { $in: ids }, paymentStatus: { $nin: NON_LIVE }, dueAmount: { $gt: 0 } } },
            { $group: { _id: '$studentId', due: { $sum: '$dueAmount' } } },
        ]),
        Notification.aggregate([
            { $match: { recipientType: 'Student', recipientId: { $in: ids }, type: NUDGE_TYPE, createdAt: { $gte: new Date(now.getTime() - 7 * DAY_MS) } } },
            { $group: { _id: '$recipientId', at: { $max: '$createdAt' } } },
        ]),
        Library.findById(L).select('name').lean(),
    ]);
    const lastBy = new Map(visits.map((v) => [String(v._id), v.last]));
    const dueBy = new Map(dues.map((d) => [String(d._id), d.due]));
    const nudgeBy = new Map(nudges.map((n) => [String(n._id), n.at]));

    const rows = [];
    for (const s of students) {
        const last = lastBy.get(String(s._id));
        const started = s.planStartDate ? startOfDayIST(new Date(s.planStartDate)).getTime() : null;
        const from = last ? startOfDayIST(new Date(last)).getTime() : started;
        if (from === null) continue;
        const daysAway = Math.floor((today - from) / DAY_MS);
        if (daysAway < days) continue;
        const daysLeft = Math.max(0, Math.ceil((new Date(s.expiryDate).getTime() - now.getTime()) / DAY_MS));
        const due = Math.round((dueBy.get(String(s._id)) || 0) * 100) / 100;
        const risk = riskOf({ daysAway, daysLeft, due });
        const text = nudgeText({ name: s.name, daysAway, expiry: s.expiryDate, seat: s.seatNumber, libraryName: lib?.name });
        rows.push({
            id: String(s._id), name: s.name, mobile: ten(s.mobile), seat: s.seatNumber || null,
            plan: s.planId ? { name: s.planId.name, price: planPrice(s.planId) } : null,
            lastVisit: last || null, neverCame: !last, daysAway, expiryDate: s.expiryDate, daysLeft, due,
            risk: risk.level, score: risk.score, canPush: (s.fcmTokens || []).length > 0, lastRemindedAt: nudgeBy.get(String(s._id)) || null,
            remindedToday: !!nudgeBy.get(String(s._id)) && now.getTime() - new Date(nudgeBy.get(String(s._id))).getTime() < NUDGE_COOLDOWN_MS,
            whatsappText: text.whatsapp,
        });
    }
    rows.sort((a, b) => b.score - a.score || a.daysLeft - b.daysLeft);
    return {
        days, total: rows.length, students: rows,
        summary: {
            high: rows.filter((r) => r.risk === 'high').length,
            medium: rows.filter((r) => r.risk === 'medium').length,
            // the renewal money these members bring if they stay
            renewalsAtRisk: r0(rows.reduce((a, r) => a + (r.plan?.price || 0), 0)),
        },
    };
};

/** Push reminder to the chosen at-risk students; a student reminded in the last 24 hours is skipped. */
const remind = async (L, req, studentIds) => {
    const ids = [...new Set((studentIds || []).map(String))].slice(0, MAX_REMIND);
    if (!ids.length) throw new ApiError(400, 'Choose at least one student');
    const now = new Date();
    const students = await Student.find({ _id: { $in: ids }, libraryId: L, isDeleted: false, status: 'active', ...scopeOf(req) })
        .select('name seatNumber expiryDate').lean();
    const recent = new Set((await Notification.find({ recipientType: 'Student', recipientId: { $in: students.map((s) => s._id) }, type: NUDGE_TYPE, createdAt: { $gte: new Date(now.getTime() - NUDGE_COOLDOWN_MS) } }).select('recipientId').lean()).map((n) => String(n.recipientId)));
    const visits = new Map((await Attendance.aggregate([
        { $match: { libraryId: L, studentId: { $in: students.map((s) => s._id) }, status: 'present' } },
        { $group: { _id: '$studentId', last: { $max: '$date' } } },
    ])).map((v) => [String(v._id), v.last]));
    const lib = await Library.findById(L).select('name').lean();
    const { notifyStudent } = require('./firebase.service');
    const today = startOfDayIST(now).getTime();
    let sent = 0;
    for (const s of students) {
        if (recent.has(String(s._id))) continue;
        const last = visits.get(String(s._id));
        const daysAway = last ? Math.floor((today - startOfDayIST(new Date(last)).getTime()) / DAY_MS) : null;
        const t = nudgeText({ name: s.name, daysAway: daysAway ?? 'Kuch', expiry: s.expiryDate, seat: s.seatNumber, libraryName: lib?.name });
        await notifyStudent(s._id, t.title, t.body, { type: NUDGE_TYPE, screen: 'home' }, NUDGE_TYPE);
        sent += 1;
    }
    return { requested: ids.length, sent, skippedRecent: students.filter((s) => recent.has(String(s._id))).length, skippedNotFound: ids.length - students.length };
};

/* ================================================================= optimizer */

/** "Evening 16:00-22:00" -> "EVENING"; full day -> "FULLDAY" */
const codeStem = (band) => (band.fullDay ? 'FULLDAY' : (band.name || band.label).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'SHIFT');

/**
 * Pure: suggestions from the bands. A band under LOW_OCCUPANCY with 2+ empty seats and plans to sell gets a shift
 * offer (deeper when very empty); a library under 70% overall also gets a referral offer.
 * `activeCodes` = codes of offers already running (those suggestions are marked as done).
 */
const suggestOffers = (bands, overallPct, activeCodes = new Set(), now = new Date()) => {
    const out = [];
    const end = new Date(now.getTime() + OFFER_DAYS * DAY_MS);
    for (const b of bands) {
        if (b.occupancyPct >= LOW_OCCUPANCY || b.empty < 2 || !b.plans.length || !b.cheapestMonthly) continue;
        const discount = b.occupancyPct < 35 ? 20 : 15;
        const code = `${codeStem(b)}${discount}`;
        const fill = Math.max(1, Math.round(b.empty / 2));
        const short = b.fullDay ? 'Full day' : b.name || b.label;
        out.push({
            id: code, kind: 'shift_offer', priority: b.occupancyPct < 35 ? 'high' : 'medium',
            band: b.key, title: `${short} Saver: ${discount}% off`,
            why: `${b.label} is only ${b.occupancyPct}% full: ${b.empty} of ${b.bookable} seats are empty.`,
            action: `Create a ${discount}% offer on ${b.plans.map((p) => p.name).join(', ')} for the next ${b.empty} admissions (${OFFER_DAYS} days), shown on your website.`,
            estimate: { fillSeats: fill, monthlyRevenue: r0(fill * b.cheapestMonthly * (1 - discount / 100)) },
            coupon: {
                code, title: `${short} Saver ${discount}% off`, description: `${discount}% off ${short.toLowerCase()} plans (${b.label}). Limited seats.`,
                discountType: 'percentage', discountValue: discount, applicablePlans: b.plans.map((p) => p.id), offerType: 'limited_seat',
                startDate: now, endDate: end, usageLimit: b.empty, perStudentLimit: 1, isActive: true,
            },
            alreadyActive: activeCodes.has(code),
        });
    }
    if (overallPct < 70) {
        const code = 'REFER200';
        out.push({
            id: code, kind: 'referral', priority: 'low', band: null, title: 'Refer a friend: ₹200 off',
            why: `Overall only ${overallPct}% of seats are in use. Word of mouth fills seats fastest.`,
            action: 'Create a ₹200 referral offer (30 days) that students can share with friends.',
            estimate: null,
            coupon: {
                code, title: 'Refer a friend ₹200 off', description: '₹200 off for friends referred by our students.',
                discountType: 'flat', discountValue: 200, offerType: 'referral', startDate: now, endDate: new Date(now.getTime() + 30 * DAY_MS),
                usageLimit: 50, perStudentLimit: 1, isActive: true,
            },
            alreadyActive: activeCodes.has(code),
        });
    }
    const rank = { high: 0, medium: 1, low: 2 };
    return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
};

const optimizer = async (L, req) => {
    const scope = scopeOf(req);
    const seatDocs = await Seat.find({ libraryId: L, isDeleted: { $ne: true }, ...scope }).select('status studentId coOccupants seatNumber');
    const seats = seatDocs.length ? await require('./seat.service').decorateSeats(seatDocs, L) : [];
    const bookable = seats.filter((s) => !['blocked', 'maintenance'].includes(s.status));
    const plans = await Plan.find({ libraryId: L, isDeleted: { $ne: true }, status: { $ne: false } })
        .select('name price discount finalPrice durationDays durationType shiftName shiftStart shiftEnd').lean();

    // one band per distinct shift sold; full day when a full-day plan exists or nothing is shift-based
    const bandMap = new Map();
    for (const p of plans) {
        const sh = shiftOf(p);
        const key = sh.fullDay ? 'full_day' : `${sh.start}-${sh.end}`;
        if (!bandMap.has(key)) bandMap.set(key, { key, ...sh, label: sh.fullDay ? 'Full day' : sh.label, plans: [] });
        bandMap.get(key).plans.push({ id: String(p._id), name: p.name, monthly: monthly(p) });
    }
    if (!bandMap.size) bandMap.set('full_day', { key: 'full_day', ...FULL_DAY, label: 'Full day', plans: [] });

    const bands = [...bandMap.values()].map((b) => {
        const shift = b.fullDay ? FULL_DAY : { fullDay: false, start: b.start, end: b.end };
        // a seat counts as used in this band when anyone on it sits during the band (full-day members use every band);
        // for the full-day band a seat is used as soon as anyone sits on it
        const used = bookable.filter((s) => s.status === 'reserved'
            || (s.status === 'occupied' && (b.fullDay ? true : (s.occupants || []).some((o) => overlaps(o.shift || FULL_DAY, shift))))).length;
        const total = bookable.length;
        const prices = b.plans.map((p) => p.monthly).filter((n) => n > 0);
        const cheapestMonthly = prices.length ? Math.min(...prices) : 0;
        const empty = Math.max(0, total - used);
        return {
            key: b.key, label: b.label, name: b.name || '', fullDay: !!b.fullDay, start: b.start || null, end: b.end || null,
            bookable: total, used, empty, occupancyPct: pct(used, total), plans: b.plans, cheapestMonthly,
            emptyRevenueMonthly: r0(empty * cheapestMonthly),
        };
    }).sort((a, b) => (a.fullDay === b.fullDay ? String(a.start).localeCompare(String(b.start)) : a.fullDay ? 1 : -1));

    const occupiedAny = bookable.filter((s) => s.status === 'occupied' || s.status === 'reserved').length;
    const overallPct = pct(occupiedAny, bookable.length);
    const activeCodes = new Set((await Coupon.find({ libraryId: L, isDeleted: false, isActive: true, $or: [{ endDate: null }, { endDate: { $gte: new Date() } }] }).select('code').lean()).map((c) => c.code));
    const suggestions = suggestOffers(bands, overallPct, activeCodes);
    return {
        overall: { seats: seats.length, bookable: bookable.length, occupied: occupiedAny, free: bookable.length - occupiedAny, occupancyPct: overallPct },
        bands,
        // the most a library could add per month if every empty seat in its emptiest band filled at list price
        opportunityMonthly: bands.length ? Math.max(...bands.map((b) => b.emptyRevenueMonthly)) : 0,
        suggestions,
    };
};

/** Creates the suggested offer (one tap) and returns it with a ready message to share on WhatsApp. */
const applySuggestion = async (L, req, id) => {
    const { suggestions } = await optimizer(L, req);
    const s = suggestions.find((x) => x.id === id);
    if (!s) throw new ApiError(404, 'This suggestion is no longer valid. Refresh the page.');
    if (s.alreadyActive) throw new ApiError(409, `The offer ${s.coupon.code} is already running.`);
    const couponService = require('./coupon.service');
    let coupon;
    let code = s.coupon.code;
    for (let i = 0; i < 5 && !coupon; i += 1) {
        try {
            coupon = await couponService.createCoupon({ ...s.coupon, code }, L, req?.user?._id);
        } catch (e) {
            if (!(e instanceof ApiError) || !/already exists/i.test(e.message)) throw e;
            code = `${s.coupon.code}${i + 2}`; // an old (paused) offer kept the code
        }
    }
    if (!coupon) throw new ApiError(409, 'Could not find a free offer code. Create it from Offers & Coupons.');
    await Coupon.updateOne({ _id: coupon._id, libraryId: L }, { $set: { showOnWebsite: true } });
    const lib = await Library.findById(L).select('name').lean();
    const off = s.coupon.discountType === 'percentage' ? `${s.coupon.discountValue}% off` : `₹${s.coupon.discountValue} off`;
    return {
        coupon: { id: String(coupon._id), code: coupon.code, title: coupon.title, endDate: coupon.endDate },
        shareText: `🎉 ${lib?.name || 'Our library'} offer: ${off}!\n${s.coupon.description}\nCode: *${coupon.code}* (valid till ${dayText(coupon.endDate)})\nSeat book karne ke liye abhi call/visit karein 📚`,
    };
};

module.exports = { atRisk, remind, optimizer, applySuggestion, _test: { riskOf, nudgeText, suggestOffers, codeStem, monthly } };
