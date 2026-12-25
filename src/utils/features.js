/**
 * Plan feature entitlements (spec 29 "feature entitlement checks").
 *
 * PlatformPlan.features is a list of strings. Super admins may already store free-text marketing bullets there
 * ("Unlimited reports"), so entitlement enforcement is OPT-IN per plan:
 *   - if the plan's features contain NO key from FEATURE_KEYS below -> every feature is allowed (backward compatible);
 *   - as soon as the plan lists at least one known key, only the listed known keys are allowed.
 * Feature keys are matched case-insensitively and trimmed.
 *
 * Limits live on PlatformPlan (maxStudents, maxSeats, maxStaff, maxBranches) and are snapshotted onto
 * Library.planLimits at assignment/payment time.
 */
const FEATURE_KEYS = Object.freeze({
    ai: 'ai',                       // AI assistant (/ai, /assistant)
    reports: 'reports',             // reports & BI
    multiBranch: 'multiBranch',     // more than one branch
    onlinePayments: 'onlinePayments',
    sms: 'sms',
    whatsapp: 'whatsapp',
    exports: 'exports'              // xlsx/csv exports
});
const FEATURE_LIST = Object.freeze(Object.values(FEATURE_KEYS));

/**
 * LIMITS: key -> how usage is counted and whether 0 means "unlimited"
 * (maxStaff / maxBranches treat 0 as unlimited; students/seats are hard numbers).
 * `fallback` applies when a library has no stored value (old documents): students/seats fail closed on the free-tier
 * numbers, staff/branches stay open. `title` must keep the "<Title> limit reached (N)" wording both apps match on.
 */
const LIMITS = Object.freeze({
    maxStudents: { usage: 'students', label: 'students', title: 'Student', zeroMeansUnlimited: false, fallback: 100 },
    maxSeats: { usage: 'seats', label: 'seats', title: 'Seat', zeroMeansUnlimited: false, fallback: 50 },
    maxStaff: { usage: 'staff', label: 'staff accounts', title: 'Staff', zeroMeansUnlimited: true, fallback: null },
    maxBranches: { usage: 'branches', label: 'branches', title: 'Branch', zeroMeansUnlimited: true, fallback: null }
});
const LIMIT_KEYS = Object.freeze(Object.keys(LIMITS));

const normalise = (features) => (Array.isArray(features) ? features : [])
    .map((f) => String(f || '').trim().toLowerCase());

/** Pure: does a plan's feature list allow `key`? */
const planAllowsFeature = (features, key) => {
    const known = new Map(FEATURE_LIST.map((k) => [k.toLowerCase(), k]));
    const have = normalise(features).filter((f) => known.has(f));
    if (!have.length) return true; // plan does not use entitlement keys
    return have.includes(String(key).toLowerCase());
};

/** Pure: numeric limit (or null for unlimited) for a limit key given a limits object */
const effectiveLimit = (limits, key) => {
    const cfg = LIMITS[key];
    const v = limits ? limits[key] : undefined;
    if (!cfg || typeof v !== 'number' || Number.isNaN(v)) return null;
    if (v === 0 && cfg.zeroMeansUnlimited) return null;
    return v;
};

/** Pure: the limit enforced for a library's stored planLimits (a missing value uses the key's fallback) */
const libraryLimit = (planLimits, key) => {
    const cfg = LIMITS[key];
    if (!cfg) return null;
    const v = planLimits ? planLimits[key] : undefined;
    if (typeof v !== 'number' || Number.isNaN(v)) return cfg.fallback;
    return effectiveLimit(planLimits, key) === null ? null : Math.max(0, v);
};

/** Pure: the 403 body for a reached limit. Message wording is matched by the web and mobile clients. */
const limitErrorInfo = (key, limit, used, adding = 1) => {
    const cfg = LIMITS[key];
    const tried = adding > 1 ? ` and tried to add ${adding}` : '';
    return {
        message: `${cfg.title} limit reached (${limit}). You have ${used} ${cfg.label}${tried}. Upgrade your subscription plan to add more ${cfg.label}.`,
        errorCode: 'PLAN_LIMIT_REACHED',
        data: { resource: cfg.usage, limit, used }
    };
};

module.exports = { FEATURE_KEYS, FEATURE_LIST, LIMITS, LIMIT_KEYS, planAllowsFeature, effectiveLimit, libraryLimit, limitErrorInfo };
