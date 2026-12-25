// Growth insights: at-risk scoring, reminder wording and offer suggestions (pure parts, no DB).
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
const { riskOf, nudgeText, suggestOffers, codeStem, monthly } = require('../../src/services/growthInsights.service')._test;

const band = (over) => ({ key: '16:00-22:00', label: 'Evening 16:00-22:00', name: 'Evening', fullDay: false, bookable: 40, used: 12, empty: 28, occupancyPct: 30, plans: [{ id: 'p2', name: 'Evening Plan', monthly: 600 }], cheapestMonthly: 600, ...over });

test('risk: long absence or a plan about to end is high; money owed pushes the score up', () => {
  assert.equal(riskOf({ daysAway: 4, daysLeft: 20, due: 0 }).level, 'medium');
  assert.equal(riskOf({ daysAway: 7, daysLeft: 20, due: 0 }).level, 'high');
  assert.equal(riskOf({ daysAway: 4, daysLeft: 5, due: 0 }).level, 'high');
  assert.ok(riskOf({ daysAway: 5, daysLeft: 20, due: 500 }).score > riskOf({ daysAway: 5, daysLeft: 20, due: 0 }).score);
  assert.ok(riskOf({ daysAway: 5, daysLeft: 3, due: 0 }).score > riskOf({ daysAway: 5, daysLeft: 25, due: 0 }).score);
});

test('reminder text: first name, days away, plan end and seat; no seat line without a seat', () => {
  const t = nudgeText({ name: 'Riya Sharma', daysAway: 6, expiry: new Date('2027-01-20T10:00:00Z'), seat: 'A-12', libraryName: 'Study Hub' });
  assert.match(t.title, /^Riya,/);
  assert.match(t.body, /6 din/);
  assert.match(t.body, /20 Jan/);
  assert.match(t.whatsapp, /Study Hub/);
  assert.match(t.whatsapp, /A-12/);
  assert.doesNotMatch(t.whatsapp, /Sharma/);
  const noSeat = nudgeText({ name: 'Amit', daysAway: 4, expiry: new Date('2027-01-20T10:00:00Z'), seat: null, libraryName: 'Study Hub' });
  assert.doesNotMatch(noSeat.whatsapp + noSeat.body, /seat/i);
});

test('offers: only for a shift under 60% with empty seats and plans to sell; deeper discount when very empty', () => {
  const s = suggestOffers([band()], 80, new Set());
  assert.equal(s.length, 1);
  assert.equal(s[0].id, 'EVENING20');
  assert.equal(s[0].title, 'Evening Saver: 20% off');
  assert.equal(s[0].coupon.discountValue, 20);
  assert.equal(s[0].coupon.usageLimit, 28, 'limited to the empty seats');
  assert.deepEqual(s[0].coupon.applicablePlans, ['p2'], 'only that shift\'s plans');
  assert.equal(s[0].estimate.fillSeats, 14);
  assert.equal(s[0].estimate.monthlyRevenue, 14 * 600 * 0.8);
  assert.equal(suggestOffers([band({ occupancyPct: 50, used: 20, empty: 20 })], 80)[0].coupon.discountValue, 15);
  assert.equal(suggestOffers([band({ occupancyPct: 75 })], 80).length, 0, 'busy shift: nothing');
  assert.equal(suggestOffers([band({ empty: 1 })], 80).length, 0, 'one empty seat: not worth an offer');
  assert.equal(suggestOffers([band({ plans: [], cheapestMonthly: 0 })], 80).length, 0, 'nothing to sell');
});

test('offers: a referral offer when the whole library is under 70%, and running offers are marked done', () => {
  const s = suggestOffers([band()], 62, new Set(['EVENING20']));
  assert.deepEqual(s.map((x) => x.id), ['EVENING20', 'REFER200'], 'shift offer first, referral last');
  assert.equal(s[0].alreadyActive, true);
  assert.equal(s[1].alreadyActive, false);
  assert.equal(suggestOffers([], 85).length, 0);
});

test('codes and monthly prices', () => {
  assert.equal(codeStem({ fullDay: true }), 'FULLDAY');
  assert.equal(codeStem({ name: 'Late Night', label: 'Late Night 22:00-02:00' }), 'LATENIGHT');
  assert.equal(monthly({ price: 1800, discount: 0, durationDays: 90 }), 600, 'a quarterly plan per month');
  assert.equal(monthly({ finalPrice: 700, durationType: 'monthly' }), 700);
});
