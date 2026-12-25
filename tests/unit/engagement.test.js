// Daily study messages: which line a student gets, festivals, no repeats, spread over the morning (pure parts, no DB).
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
const e = require('../../src/services/engagement.service');

const base = { studentId: '64b7f0c2a1b2c3d4e5f60718', name: 'Riya Sharma', seat: 'A-12', libraryName: 'Study Hub' };
const dayAfter = (start, n) => new Date(Date.parse(`${start}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

test('every line is filled in: first name, seat and library, no leftover placeholders', () => {
  for (let i = 0; i < 40; i += 1) {
    const m = e.pickMessage({ ...base, day: dayAfter('2027-02-01', i) });
    assert.doesNotMatch(m.title + m.body, /\{\w+\}/, `placeholder left in: ${m.title} | ${m.body}`);
    assert.doesNotMatch(m.title + m.body, /Sharma/, 'first name only');
  }
});

test('a student sees no repeat for a whole month, and two students are not in lock-step', () => {
  const titles = new Set();
  for (let i = 0; i < 30; i += 1) titles.add(e.pickMessage({ ...base, day: dayAfter('2027-02-01', i) }).title);
  assert.equal(titles.size, 30);
  const other = { ...base, studentId: '64b7f0c2a1b2c3d4e5f6ffff' };
  let same = 0;
  for (let i = 0; i < 30; i += 1) if (e.pickMessage({ ...base, day: dayAfter('2027-02-01', i) }).body === e.pickMessage({ ...other, day: dayAfter('2027-02-01', i) }).body) same += 1;
  assert.ok(same < 30, 'different students get different lines on the same day');
});

test('no seat: lines that mention the seat are never picked', () => {
  for (let i = 0; i < 40; i += 1) {
    const m = e.pickMessage({ ...base, seat: null, day: dayAfter('2027-02-01', i) });
    assert.doesNotMatch(m.title + m.body, /[Ss]eat\s+(ne|is|aapko)|Seat\s*$/, m.body);
    assert.doesNotMatch(m.body, /Seat {2}|Seat\s+ne/, m.body);
  }
  const away = e.pickMessage({ ...base, seat: null, day: '2027-02-01', activity: { streak: 0, awayDays: 6 } });
  assert.doesNotMatch(away.body, /Seat\s+aapko/, away.body);
});

test('festivals: fixed days are built in, platform dates win, and they replace the daily line', () => {
  assert.equal(e.festivalFor('2027-01-26', []).name, 'Republic Day');
  assert.equal(e.festivalFor('2027-12-25', []).name, 'Christmas');
  assert.equal(e.festivalFor('2027-02-02', []), null);
  const diwali = e.festivalFor('2027-10-29', [{ date: '2027-10-29', name: 'Diwali', message: '' }]);
  assert.equal(diwali.name, 'Diwali');
  const custom = e.festivalFor('2027-10-29', [{ date: '2027-10-29', name: 'Diwali', message: 'Shubh Deepawali, {name}! 🪔' }]);
  const m = e.pickMessage({ ...base, day: '2027-10-29', festival: custom, activity: { streak: 9 } });
  assert.equal(m.kind, 'festival', 'a festival beats a streak');
  assert.equal(m.body, 'Shubh Deepawali, Riya! 🪔');
});

test('streak and away lines, and no nagging after a long absence', () => {
  assert.equal(e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 3, awayDays: 0 } }).kind, 'streak');
  assert.equal(e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 2, awayDays: 0 } }).kind, 'daily');
  assert.equal(e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 0, awayDays: 5 } }).kind, 'away');
  assert.equal(e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 0, awayDays: 20 } }).kind, 'daily');
  assert.match(e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 4 } }).title + e.pickMessage({ ...base, day: '2027-02-01', activity: { streak: 4 } }).body, /4/);
});

test('sending slots are stable per student and spread over the twelve 10-minute slots', () => {
  assert.equal(e.slotOf('abc'), e.slotOf('abc'));
  const counts = new Array(e.SLOTS).fill(0);
  for (let i = 0; i < 2400; i += 1) counts[e.slotOf(`student-${i}`)] += 1;
  assert.ok(counts.every((c) => c > 120 && c < 280), `uneven: ${counts.join(',')}`);
});

test('the IST day rolls over at midnight India time, not UTC', () => {
  assert.equal(e.istDay(new Date('2027-01-25T18:29:00Z')), '2027-01-25');
  assert.equal(e.istDay(new Date('2027-01-25T18:31:00Z')), '2027-01-26');
});
