/**
 * Entitlement checks (spec 29): plan features and plan limits for a library.
 * Feature keys and semantics are documented in utils/features.js.
 */
const Library = require('../models/library.model');
const PlatformPlan = require('../models/platformPlan.model');
const Student = require('../models/student.model');
const Seat = require('../models/seat.model');
const Admin = require('../models/admin.model');
const Branch = require('../models/branch.model');
const ApiError = require('../utils/ApiError');
const { LIMITS, planAllowsFeature, libraryLimit, limitErrorInfo } = require('../utils/features');

const USAGE_COUNTERS = {
    students: (libraryId) => Student.countDocuments({ libraryId, isDeleted: false }),
    seats: (libraryId) => Seat.countDocuments({ libraryId, isDeleted: false }),
    staff: (libraryId) => Admin.countDocuments({ libraryId, userType: 'staff', isDeleted: { $ne: true } }),
    branches: (libraryId) => Branch.countDocuments({ libraryId, isDeleted: false })
};

/** Current usage counts used for every limit check */
const getUsage = async (libraryId) => {
    const [students, seats, staff, branches] = await Promise.all([
        USAGE_COUNTERS.students(libraryId),
        USAGE_COUNTERS.seats(libraryId),
        USAGE_COUNTERS.staff(libraryId),
        USAGE_COUNTERS.branches(libraryId)
    ]);
    return { students, seats, staff, branches };
};

/** Usage vs limits object for the owner screens */
const getEntitlements = async (libraryId, { library, plan } = {}) => {
    const lib = library || await Library.findById(libraryId).select('planLimits subscriptionPlanId').lean();
    const p = plan !== undefined ? plan
        : (lib && lib.subscriptionPlanId ? await PlatformPlan.findById(lib.subscriptionPlanId).select('features').lean() : null);
    const usage = await getUsage(libraryId);
    const limits = {};
    for (const [key, cfg] of Object.entries(LIMITS)) {
        limits[cfg.usage] = { used: usage[cfg.usage], limit: libraryLimit(lib && lib.planLimits, key) };
    }
    return { features: (p && p.features) || [], usage: limits };
};

const loadPlanFeatures = async (libraryId) => {
    const lib = await Library.findById(libraryId).select('subscriptionPlanId').lean();
    if (!lib || !lib.subscriptionPlanId) return null; // no plan assigned -> no entitlement restrictions
    const plan = await PlatformPlan.findById(lib.subscriptionPlanId).select('features').lean();
    return plan ? plan.features || [] : null;
};

const featureMessage = (key) => `Your current plan does not include the "${key}" feature. Upgrade your plan to use it.`;

/** Throws 403 when the library's plan lists entitlement keys and `key` is not among them */
const assertFeature = async (libraryId, key) => {
    if (!libraryId) return;
    const features = await loadPlanFeatures(libraryId);
    if (features === null) return;
    if (!planAllowsFeature(features, key)) {
        const e = new ApiError(403, featureMessage(key));
        e.errorCode = 'FEATURE_NOT_IN_PLAN';
        e.data = { feature: key };
        throw e;
    }
};

/** A 403 ApiError carrying errorCode PLAN_LIMIT_REACHED and { resource, limit, used } for the apps */
const limitError = (limitKey, limit, used, adding = 1) => {
    const info = limitErrorInfo(limitKey, limit, used, adding);
    const e = new ApiError(403, info.message);
    e.errorCode = info.errorCode;
    e.data = info.data;
    return e;
};

const limitFor = async (limitKey, libraryId) => {
    const cfg = LIMITS[limitKey];
    if (!cfg) throw new Error(`Unknown limit: ${limitKey}`);
    const lib = await Library.findById(libraryId).select('planLimits').lean();
    if (!lib) throw new ApiError(404, 'Library not found');
    return { cfg, limit: libraryLimit(lib.planLimits, limitKey) };
};

/**
 * Throws 403 if adding `adding` more of the resource would exceed the plan limit.
 * limitKey: maxStudents | maxSeats | maxStaff | maxBranches. Returns { limit, used } (limit null = unlimited).
 */
const enforceLimit = async (limitKey, libraryId, adding = 1) => {
    const { cfg, limit } = await limitFor(limitKey, libraryId);
    if (limit === null) return { limit: null, used: null };
    const used = await USAGE_COUNTERS[cfg.usage](libraryId);
    if (used + adding > limit) throw limitError(limitKey, limit, used, adding);
    return { limit, used };
};

/** How many more of the resource the plan allows: { limit, used, remaining } (remaining null = unlimited) */
const remainingCapacity = async (limitKey, libraryId) => {
    const { cfg, limit } = await limitFor(limitKey, libraryId);
    if (limit === null) return { limit: null, used: null, remaining: null };
    const used = await USAGE_COUNTERS[cfg.usage](libraryId);
    return { limit, used, remaining: Math.max(0, limit - used) };
};

/**
 * Call right after inserting: enforceLimit is count-then-insert, so two requests at the same moment can both pass it.
 * Throws the limit error when the library is now over its limit; the caller undoes its insert first (see withinLimit).
 */
const assertNotOverLimit = async (limitKey, libraryId) => {
    const { cfg, limit } = await limitFor(limitKey, libraryId);
    if (limit === null) return;
    const used = await USAGE_COUNTERS[cfg.usage](libraryId);
    if (used > limit) throw limitError(limitKey, limit, used - 1);
};

/**
 * Re-checks the limit after an insert and runs `undo` before rethrowing when it was overshot.
 * Concurrent overshoots all undo themselves, so the library never ends above its limit.
 */
const withinLimit = async (limitKey, libraryId, undo) => {
    try {
        await assertNotOverLimit(limitKey, libraryId);
    } catch (e) {
        await undo();
        throw e;
    }
};

module.exports = { getUsage, getEntitlements, assertFeature, enforceLimit, remainingCapacity, assertNotOverLimit, withinLimit, limitError, loadPlanFeatures };
