/**
 * Platform settings (one document, GlobalSetting key `platform_settings`).
 * Every value here is READ by real code paths (see the helpers at the bottom), not just stored:
 *   maintenance  -> auth.middleware + login            registrationEnabled -> public registration
 *   autoApprove  -> registerLibrary                     trial / grace days  -> provisioning + subscription state
 *   urls         -> CORS (additive) and public branding alerts -> platformAlerts.service
 * Secrets (passwords, API keys, the database URL) never live here.
 */
const path = require('path');
const GlobalSetting = require('../models/setting.model');
const maintenanceRules = require('../utils/maintenance');

const KEY = 'platform_settings';
const TTL_MS = 30 * 1000;
// Maintenance must react quickly on every server instance, so hot paths ask for a fresher copy than the default
const MAINTENANCE_TTL_MS = Number(process.env.MAINTENANCE_CACHE_TTL_MS || 5000);

const DEFAULTS = Object.freeze({
  general: { platformName: 'DDdesk', tagline: 'Smart workspace for modern libraries', companyName: '', supportEmail: '', supportPhone: '', supportHours: '', gstin: '', address: '' },
  branding: { logoPath: null, faviconPath: null, primaryColor: '#1063e0' },
  urls: { frontendUrl: '', backendUrl: '' },
  onboarding: { registrationEnabled: true, autoApproveNewLibraries: false, defaultTrialDays: 14, defaultGraceDays: 7 },
  // See utils/maintenance.js for the meaning of every field. `enabled` is kept for older readers (true only for mode 'on').
  maintenance: {
    enabled: false, mode: 'off', message: maintenanceRules.DEFAULT_MESSAGE,
    startsAt: null, endsAt: null, estimatedBackAt: null,
    scope: 'all', libraryIds: [], allowUserIds: [], allowIps: [], pauseCrons: false,
    reason: '', updatedAt: null, updatedBy: null, updatedByName: null,
  },
  // Daily study messages to students (engagement.service.js). Festivals here are sent instead of the daily line on
  // their date; fixed-date days (New Year, Republic Day, Teachers' Day...) are built in. Moon-dated festivals vary:
  // check these dates each year.
  engagement: {
    dailyMessages: true,
    festivals: [
      { date: '2027-03-22', name: 'Holi', message: '' },
      { date: '2027-08-17', name: 'Raksha Bandhan', message: '' },
      { date: '2027-09-04', name: 'Ganesh Chaturthi', message: '' },
      { date: '2027-10-09', name: 'Dussehra', message: '' },
      { date: '2027-10-29', name: 'Diwali', message: '' },
      { date: '2027-11-14', name: 'Guru Nanak Jayanti', message: '' },
    ],
  },
  alerts: {
    superAdminEmails: [],
    events: { newRegistration: true, paymentFailed: true, subscriptionSuspended: true, securityAlert: true },
    securityAlertThreshold: 5,
  },
  versionControl: {
    web: {
      enabled: false,
      latestVersion: '0.1.0',
      minVersion: '0.1.0',
      forceUpdate: false,
      message: 'A new version of DDdesk Web is available. Please refresh to continue.',
    },
    app: {
      enabled: false,
      android: {
        latestVersion: '1.1',
        minVersion: '1.0',
        latestBuild: 2,
        minBuild: 1,
        forceUpdate: false,
        storeUrl: '',
        message: 'A new version of the DDdesk app is available. Please update to continue.',
      },
      ios: {
        latestVersion: '1.1',
        minVersion: '1.0',
        latestBuild: 2,
        minBuild: 1,
        forceUpdate: false,
        storeUrl: '',
        message: 'A new version of the DDdesk app is available. Please update to continue.',
      },
    },
  },
});

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const deepMerge = (base, incoming) => {
  if (!isPlainObject(base)) return incoming !== undefined ? incoming : base;
  const out = { ...base };
  if (!isPlainObject(incoming)) return out;
  for (const k of Object.keys(base)) {
    if (incoming[k] === undefined) continue;
    out[k] = isPlainObject(base[k]) && isPlainObject(incoming[k])
      ? deepMerge(base[k], incoming[k])
      : incoming[k];
  }
  return out;
};

// merge stored over defaults, preserving nested objects inside sections (e.g. alerts.events, versionControl.*)
const merge = (storedValue) => {
  const stored = isPlainObject(storedValue) ? storedValue : {}; // null/undefined = nothing saved yet
  const out = JSON.parse(JSON.stringify(DEFAULTS));
  for (const section of Object.keys(DEFAULTS)) {
    if (!isPlainObject(stored[section])) continue;
    out[section] = deepMerge(out[section], stored[section]);
  }
  // the product is now just "DDdesk": a value saved under the old name follows the rename
  if (out.general.platformName === 'DDdesk.ai') out.general.platformName = 'DDdesk';
  return out;
};

const DEFAULT_CACHE_INIT = true;
let cache = { value: JSON.parse(JSON.stringify(DEFAULTS)), at: 0, loaded: false };

const load = async () => {
  const doc = await GlobalSetting.findOne({ key: KEY }).lean();
  cache = { value: merge(doc && doc.value), at: Date.now(), loaded: true };
  return cache.value;
};

/** Cached copy, refreshed when older than the TTL. Never throws (a database hiccup keeps the last good copy). */
const ensureFresh = async (maxAgeMs = TTL_MS) => {
  if (cache.loaded && Date.now() - cache.at < maxAgeMs) return cache.value;
  try { return await load(); } catch (_) { cache.at = Date.now(); return cache.value; }
};

/** Synchronous read of the last loaded copy (defaults until the first load). For hot paths. */
const current = () => cache.value;
const invalidate = () => { cache.at = 0; };

exports.DEFAULTS = DEFAULTS;
exports.load = load;
exports.ensureFresh = ensureFresh;
exports.invalidate = invalidate;
exports.MAINTENANCE_TTL_MS = MAINTENANCE_TTL_MS;
exports.current = current;

exports.getAll = async () => { await load(); return cache.value; };

/** Replace ONE section (already validated by the route). Returns the full merged document. */
exports.updateSection = async (section, value) => {
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, section)) throw Object.assign(new Error('Unknown settings section'), { status: 400 });
  await load();
  const next = { ...cache.value, [section]: deepMerge(cache.value[section], value) };
  await GlobalSetting.findOneAndUpdate(
    { key: KEY },
    { $set: { value: next, isPublic: false, description: 'Platform settings (general, branding, urls, onboarding, maintenance, alerts, versionControl)' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  cache = { value: merge(next), at: Date.now(), loaded: true };
  return cache.value;
};

// ---------------------------------------------------------------------------
// Public view (no login): safe fields only
// ---------------------------------------------------------------------------
const uploadUrl = (rel, base) => {
  if (!rel) return null;
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '');
  return `${(base || '').replace(/\/+$/, '')}/${clean}`;
};

exports.publicBranding = async (req) => {
  const s = await ensureFresh();
  const host = `${req.protocol}://${req.get('host')}`;
  const base = s.urls.backendUrl || host;
  return {
    platformName: s.general.platformName,
    tagline: s.general.tagline,
    supportEmail: s.general.supportEmail || null,
    supportPhone: s.general.supportPhone || null,
    supportHours: s.general.supportHours || null,
    // Legal details printed on invoices
    companyName: s.general.companyName || null,
    gstin: s.general.gstin || null,
    address: s.general.address || null,
    logoUrl: uploadUrl(s.branding.logoPath, base),
    faviconUrl: uploadUrl(s.branding.faviconPath, base),
    primaryColor: s.branding.primaryColor,
    registrationEnabled: s.onboarding.registrationEnabled,
    // `enabled`/`message` keep their old meaning (sign-in page notice); `status` adds scheduled windows and read-only mode
    maintenance: (() => {
      const v = maintenanceRules.publicView(s.maintenance);
      const blocking = v.state === 'active' && v.global && !v.readOnly;
      return { enabled: blocking, message: blocking ? v.message : null, status: v };
    })(),
    versionControl: s.versionControl,
  };
};

exports.publicVersionControl = async () => {
  const s = await ensureFresh();
  return s.versionControl;
};

// ---------------------------------------------------------------------------
// Helpers other modules call (all tolerant of "not loaded yet")
// ---------------------------------------------------------------------------
exports.maintenanceConfig = () => maintenanceRules.normalize(current().maintenance);
/** Is a maintenance window active right now (any scope)? Per-request decisions go through services/maintenance.service. */
exports.isMaintenance = () => maintenanceRules.phase(current().maintenance) === 'active';
exports.maintenanceMessage = () => maintenanceRules.normalize(current().maintenance).message;
exports.registrationOpen = () => current().onboarding.registrationEnabled !== false;
exports.autoApprove = () => !!current().onboarding.autoApproveNewLibraries;
exports.defaultTrialDays = () => Number(current().onboarding.defaultTrialDays);
exports.defaultGraceDays = () => Number(current().onboarding.defaultGraceDays);
exports.alertConfig = () => current().alerts;
/** Where owners reach platform support (e-mail, else phone); '' when neither is set */
exports.supportContact = () => current().general.supportEmail || current().general.supportPhone || '';

/** Origin of the configured frontend URL, allowed by CORS in addition to the env list */
exports.extraAllowedOrigins = () => {
  const out = [];
  for (const u of [current().urls.frontendUrl]) {
    try { if (u) out.push(new URL(u).origin); } catch (_) { /* ignore invalid */ }
  }
  return out;
};

exports.STORAGE_DIR = path.join('uploads', 'branding');
