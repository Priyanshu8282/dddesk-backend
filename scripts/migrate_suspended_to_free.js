const mongoose = require('mongoose');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

// Libraries that this cron auto-suspended for a lapsed subscription BEFORE the fix that replaced
// suspension-on-expiry with a downgrade to the Free plan (see subscriptionCron.service.js processLapsed).
// The cron only acts on status:'active' libraries, so anything already stuck as 'suspended' with this
// exact reason needs this one-time repair, or it stays suspended forever.
const SUSPEND_REASON = 'Subscription expired';

const Library = require('../src/models/library.model');
const PlatformPlan = require('../src/models/platformPlan.model');
const { planSet } = require('../src/services/subscription.service');

const APPLY = process.argv.includes('--apply');

const run = async () => {
    try {
        console.log('Connecting to database...');
        await mongoose.connect(process.env.MONGODB_URL);
        console.log('Connected successfully.');
        console.log(APPLY ? 'Mode: APPLY (will write changes)' : 'Mode: DRY RUN (pass --apply to write changes)');

        const stuck = await Library.find({ status: 'suspended', statusReason: SUSPEND_REASON, isDeleted: { $ne: true } })
            .select('name email subscriptionPlan').lean();
        console.log(`Found ${stuck.length} librar${stuck.length === 1 ? 'y' : 'ies'} stuck suspended for a lapsed subscription.`);
        if (!stuck.length) { console.log('Nothing to do.'); process.exit(0); }

        const freePlan = await PlatformPlan.findOne({ isActive: true, isDeleted: false, monthlyPrice: 0 })
            .sort({ isDefault: -1, sortOrder: 1 })
            .select('name maxStudents maxSeats maxStaff maxBranches')
            .lean();
        console.log(freePlan ? `Free plan to assign: "${freePlan.name}"` : 'No ₹0 PlatformPlan found; libraries will be left with no plan (same as a brand-new registration).');

        for (const lib of stuck) {
            const set = freePlan
                ? { ...planSet(freePlan, 'monthly'), status: 'active', statusReason: null, subscriptionExpiry: null, trialEndsAt: null, subscriptionIsTrial: false, subscriptionStatus: 'active' }
                : { subscriptionPlan: 'free', subscriptionPlanId: null, status: 'active', statusReason: null, subscriptionExpiry: null, trialEndsAt: null, subscriptionIsTrial: false, subscriptionStatus: 'active' };
            console.log(`${APPLY ? 'Updating' : 'Would update'}: ${lib.name || lib._id} (${lib.email || 'no email'}) — ${lib.subscriptionPlan || 'unknown'} -> ${freePlan?.name || 'free'}, reactivated`);
            if (APPLY) await Library.updateOne({ _id: lib._id }, { $set: set, $unset: { pendingPlanChange: '' } });
        }

        console.log(APPLY ? 'Migration completed successfully.' : 'Dry run complete. Re-run with --apply to write these changes.');
        process.exit(0);
    } catch (error) {
        console.error('Migration failed:', error);
        process.exit(1);
    }
};

run();
