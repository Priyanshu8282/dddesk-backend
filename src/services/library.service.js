const Library = require('../models/library.model');
const Student = require('../models/student.model');
const Seat = require('../models/seat.model');
const Admin = require('../models/admin.model');
const PlatformPlan = require('../models/platformPlan.model');
const ApiError = require('../utils/ApiError');
const pick = require('../utils/pick');
const audit = require('../utils/audit');
const { getSubscriptionState } = require('./subscriptionState.service');
const { removeUploadedFile, removeUploadedFiles } = require('../utils/fileCleanup');

// Library profile & settings (spec section 7). Only these keys can ever be written by an owner.
const FLAT_FIELDS = [
  'name', 'ownerName', 'description', 'alternativeMobileNumber', 'email', 'address', 'city', 'state', 'country', 'pincode',
  'website', 'gstNumber', 'facilities', 'seatCapacity', 'weeklyHolidays', 'rules', 'terms', 'timezone', 'currency',
];
const NESTED_FIELDS = [
  'mapLocation', 'socialLinks', 'workingHours', 'feePolicy', 'feeTax', 'membershipPolicy', 'attendanceRules', 'notificationPrefs', 'receipt', 'brand', 'settings',
];
const REMOVE_FLAGS = ['', 'null', 'REMOVE_IMAGE'];
const MAX_PHOTOS = 20;

const normPath = (p) => (p ? String(p).replace(/\\/g, '/') : p);
const fileList = (files) => (Array.isArray(files) ? files : []);

exports.getProfile = async (libraryId) => {
  const library = await Library.findOne({ _id: libraryId, isDeleted: false });
  if (!library) throw new ApiError(404, 'Library not found');
  return library;
};

exports.updateProfile = async (req, libraryId) => {
  const library = await exports.getProfile(libraryId);
  const body = req.body || {};
  const files = fileList(req.files);

  const $set = pick(body, FLAT_FIELDS);
  for (const key of NESTED_FIELDS) {
    const value = body[key];
    if (value && typeof value === 'object') {
      for (const [sub, v] of Object.entries(value)) {
        if (v !== undefined) $set[`${key}.${sub}`] = v;
      }
    }
  }

  // Receipt numbering must never go backwards (duplicate receipt numbers)
  if ($set['receipt.nextNumber'] !== undefined && $set['receipt.nextNumber'] < (library.receipt?.nextNumber || 1)) {
    throw new ApiError(400, `Receipt number cannot be lower than the current counter (${library.receipt.nextNumber})`);
  }

  // GST on receipts needs the library's GSTIN
  if ($set['feeTax.gstEnabled'] === true) {
    const gstin = $set.gstNumber !== undefined ? $set.gstNumber : library.gstNumber;
    if (!gstin) throw new ApiError(400, 'Add your GSTIN in the profile before turning on GST for fee receipts');
  } else if ($set.gstNumber === '' && library.feeTax?.gstEnabled && $set['feeTax.gstEnabled'] !== false) {
    throw new ApiError(400, 'Turn off GST on fee receipts before removing your GSTIN');
  }

  // Images
  const logo = files.find((f) => f.fieldname === 'logo');
  const cover = files.find((f) => f.fieldname === 'coverImage');
  const paymentQr = files.find((f) => f.fieldname === 'paymentQr');
  if (logo) $set.logo = normPath(logo.path);
  else if (REMOVE_FLAGS.includes(body.logo)) $set.logo = null;
  if (cover) $set.coverImage = normPath(cover.path);
  else if (REMOVE_FLAGS.includes(body.coverImage)) $set.coverImage = null;
  if (paymentQr) $set.paymentQr = normPath(paymentQr.path);
  else if (REMOVE_FLAGS.includes(body.paymentQr)) $set.paymentQr = null;

  const newPhotos = files.filter((f) => f.fieldname === 'photos').map((f) => normPath(f.path));
  if (newPhotos.length || body.existingPhotos !== undefined) {
    let keep = library.photos || [];
    if (body.existingPhotos !== undefined) {
      let parsed = [];
      try { parsed = JSON.parse(body.existingPhotos); } catch (_) { parsed = []; }
      // Only photos this library already owns can be kept - never arbitrary client-supplied paths
      keep = Array.isArray(parsed) ? parsed.filter((p) => (library.photos || []).includes(p)) : [];
    }
    $set.photos = [...keep, ...newPhotos].slice(0, MAX_PHOTOS);
  }

  if (!Object.keys($set).length) throw new ApiError(400, 'No valid fields to update');

  const updated = await Library.findOneAndUpdate(
    { _id: library._id },
    { $set },
    { new: true, runValidators: true }
  );

  // Clean up whatever file(s) this update just replaced or removed
  if ('logo' in $set && library.logo && library.logo !== $set.logo) removeUploadedFile(library.logo).catch(() => {});
  if ('coverImage' in $set && library.coverImage && library.coverImage !== $set.coverImage) removeUploadedFile(library.coverImage).catch(() => {});
  if ('paymentQr' in $set && library.paymentQr && library.paymentQr !== $set.paymentQr) removeUploadedFile(library.paymentQr).catch(() => {});
  if ('photos' in $set) {
    const dropped = (library.photos || []).filter((p) => !$set.photos.includes(p));
    if (dropped.length) removeUploadedFiles(dropped).catch(() => {});
  }

  await audit(req, 'library.profile_update', 'Library', library._id, { fields: Object.keys($set) });
  return updated;
};

// Subscription + usage for the owner "my plan" screen
exports.getMyPlan = async (libraryId) => {
  const lib = await Library.findOne({ _id: libraryId, isDeleted: false })
    .select('name subscriptionPlan subscriptionPlanId subscriptionExpiry planLimits trialEndsAt subscriptionIsTrial approvedAt')
    .populate('subscriptionPlanId', 'name description monthlyPrice annualPrice features trialDays graceDays');
  if (!lib) throw new ApiError(404, 'Library not found');

  // No plan linked yet (fast-track sign-up): show the real Free/Basic plan's own name, not the legacy "free" string field
  let freePlanName = null;
  if (!lib.subscriptionPlanId) {
    const freePlan = await PlatformPlan.findOne({ isActive: true, isDeleted: false, monthlyPrice: 0 })
      .sort({ isDefault: -1, sortOrder: 1 })
      .select('name')
      .lean();
    freePlanName = freePlan?.name || null;
  }

  const subscription = getSubscriptionState(lib);
  const [students, seats, staff] = await Promise.all([
    Student.countDocuments({ libraryId: lib._id, isDeleted: false }),
    Seat.countDocuments({ libraryId: lib._id, isDeleted: false }),
    Admin.countDocuments({ libraryId: lib._id, userType: 'staff' }),
  ]);
  const limits = lib.planLimits || {};
  return {
    ...lib.toObject(),
    subscriptionPlan: freePlanName || lib.subscriptionPlan,
    isExpired: subscription.isExpired,
    subscription,
    usage: {
      students: { used: students, limit: limits.maxStudents ?? null },
      seats: { used: seats, limit: limits.maxSeats ?? null },
      staff: { used: staff, limit: limits.maxStaff ?? null },
    },
  };
};
