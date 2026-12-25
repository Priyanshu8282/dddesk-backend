const express = require('express');
const { z } = require('zod');
const catchAsync = require('../../utils/catchAsync');
const ApiError = require('../../utils/ApiError');
const audit = require('../../utils/audit');
const validate = require('../../middlewares/validate.middleware');
const { limiter } = require('../../middlewares/rateLimit.middleware');
const { requireStaff, requirePermission, tenantId } = require('../../middlewares/access.middleware');
const { oid } = require('../../services/reportQuery');
const svc = require('../../services/growthInsights.service');

// Growth insights: at-risk students (with reminders) and the seat / offer optimizer
const router = express.Router();
router.use(requireStaff);

const lib = (req) => {
    const id = tenantId(req);
    if (!id) throw new ApiError(400, 'Library context required');
    return oid(id);
};
const ok = (res, data, message = 'OK') => res.status(200).json({ success: true, message, data });
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const perUser = (req) => `${req.libraryId || 'anon'}:${req.user?._id || ''}`;
const remindLimiter = limiter({ name: 'insights-remind', windowMs: 60 * 1000, limit: 10, message: 'Too many reminders. Please wait a minute.', keyGenerator: perUser });

router.get('/at-risk', requirePermission('reports.view', 'students.view'),
    validate(z.object({ query: z.object({ days: z.coerce.number().int().min(2).max(30).optional() }).optional().default({}) })),
    catchAsync(async (req, res) => ok(res, await svc.atRisk(lib(req), req, { days: req.query.days || 4 }), 'At-risk students')));

router.post('/at-risk/remind', requirePermission('content.create'), remindLimiter,
    validate(z.object({ body: z.object({ studentIds: z.array(objectId).min(1).max(100) }) })),
    catchAsync(async (req, res) => {
        const r = await svc.remind(lib(req), req, req.body.studentIds);
        audit(req, 'insights.at_risk.remind', 'Student', null, r);
        ok(res, r, r.sent ? `Reminder sent to ${r.sent} student${r.sent === 1 ? '' : 's'}` : 'Nobody to remind right now');
    }));

router.get('/optimizer', requirePermission('reports.view'),
    catchAsync(async (req, res) => ok(res, await svc.optimizer(lib(req), req), 'Seat optimizer')));

router.post('/optimizer/apply', requirePermission('fees.offers', 'MANAGE_COUPONS'),
    validate(z.object({ body: z.object({ id: z.string().trim().regex(/^[A-Z0-9]{3,16}$/, 'Invalid suggestion') }) })),
    catchAsync(async (req, res) => {
        const r = await svc.applySuggestion(lib(req), req, req.body.id);
        audit(req, 'insights.offer.create', 'Coupon', r.coupon.id, { code: r.coupon.code });
        ok(res, r, `Offer ${r.coupon.code} created`);
    }));

module.exports = router;
