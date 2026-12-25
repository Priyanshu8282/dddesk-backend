// Voice assistant: reading Hinglish owner commands (pure, no DB).
const test = require('node:test');
const assert = require('node:assert/strict');
const v = require('../../src/utils/voiceCommand');
const { _seatRegex: seatRegex } = require('../../src/services/aiVoice.service');

const parse = (t) => v.parseVoiceCommand(t);

test('record a fee: the examples owners actually say', () => {
  assert.deepEqual(parse('Rahul ki 800 fee cash me add kar do'), { kind: 'COLLECT_FEE', name: 'rahul', seatKey: null, amount: 800, method: 'cash', hinglish: true });
  assert.equal(parse('Rahul Sharma se 1,500 UPI se liye').name, 'rahul sharma');
  assert.equal(parse('Rahul Sharma se 1,500 UPI se liye').amount, 1500);
  assert.equal(parse('Rahul Sharma se 1,500 UPI se liye').method, 'upi');
  assert.deepEqual(parse('add 2k cash fee for Amit Kumar'), { kind: 'COLLECT_FEE', name: 'amit kumar', seatKey: null, amount: 2000, method: 'cash', hinglish: false });
  assert.equal(parse('Priya ne do hazaar gpay se diye').amount, 2000);
  assert.equal(parse('dedh hazaar cash Rohit ka jama kar do').amount, 1500);
  assert.equal(parse('Neha ki aath sau fees nakad').amount, 800);
  assert.equal(parse('Neha ki aath sau fees nakad').method, 'cash');
  assert.equal(parse('Rahool ki 500 fees paytm').method, 'upi');
  assert.equal(parse('Rahul ki 800 fee add kar do').method, null, 'no method said: the card asks');
});

test('record a fee spoken in Devanagari (hi-IN speech)', () => {
  const r = parse('राहुल की 800 फीस कैश में जमा कर दो');
  assert.equal(r.kind, 'COLLECT_FEE');
  assert.equal(r.amount, 800);
  assert.equal(r.method, 'cash');
  assert.ok(v.nameScore(r.name, 'Rahul Sharma') > 0, `name "${r.name}" should match Rahul`);
  assert.equal(parse('प्रिया की ८०० फीस').amount, 800, 'Devanagari digits');
});

test('record a fee by seat, and the seat digits are never read as money', () => {
  const r = parse('A-12 wale ki 800 fee jama karo');
  assert.equal(r.kind, 'COLLECT_FEE');
  assert.equal(r.seatKey, 'A12');
  assert.equal(r.amount, 800);
});

test('questions about dues are not payments', () => {
  assert.equal(parse('Rahul ki kitni fee baaki hai?').kind, null);
  assert.equal(parse('Which students have pending fees?').kind, null);
  assert.equal(parse('Send fee reminders to overdue students').kind, null);
});

test("today's attendance", () => {
  assert.equal(parse('Aaj kitne students aaye?').kind, 'TODAY_ATTENDANCE');
  assert.equal(parse('How many students came today?').kind, 'TODAY_ATTENDANCE');
  assert.equal(parse('abhi kitne andar hain').kind, 'TODAY_ATTENDANCE');
  assert.equal(parse('aaj kitne aaye').hinglish, true);
  assert.equal(parse('How many students came today?').hinglish, false);
  assert.equal(parse("What is today's total collection?").kind, null, 'collection is not attendance');
});

test('seat status: Latin, Devanagari, letter names and plain numbers', () => {
  assert.deepEqual(parse('Seat A-12 khali hai kya?'), { kind: 'SEAT_STATUS', seat: 'A-12', seatKey: 'A12', hinglish: true });
  assert.equal(parse('सीट ए-12 खाली है क्या').seat, 'A-12', 'ए is the letter A');
  assert.equal(parse('seat number 7 pe kaun hai').seatKey, '7');
  assert.equal(parse('B12 seat free hai?').seat, 'B-12');
  assert.equal(parse('How many seats are free today?').kind, null, 'no seat number: the general assistant answers');
});

test('seat numbers match however they were typed in the seat list', () => {
  for (const stored of ['A-12', 'A12', 'a 12', 'A-012']) assert.ok(seatRegex('A12').test(stored), stored);
  assert.ok(!seatRegex('A12').test('A-120'));
  assert.ok(!seatRegex('A12').test('B-12'));
  assert.ok(seatRegex('7').test('07') && !seatRegex('7').test('17'));
});

test('names: sound-alike spellings match, different names do not', () => {
  assert.ok(v.nameScore('rahool', 'Rahul Sharma') > 0);
  assert.ok(v.nameScore('shweta', 'Sweta Jain') > 0);
  assert.ok(v.nameScore('priyaa', 'Priya Singh') > 0);
  assert.equal(v.nameScore('rohit', 'Rahul Sharma'), 0);
  assert.equal(v.nameScore('rahul verma', 'Rahul Sharma'), 0, 'every spoken word must fit');
  assert.ok(v.nameScore('rahul sharma', 'Rahul Sharma') > v.nameScore('rahul', 'Rahul Sharma'), 'a fuller match ranks higher');
});
