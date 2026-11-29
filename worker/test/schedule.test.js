import test from 'node:test';
import assert from 'node:assert/strict';
import {
  afterDue,
  isValidTime,
  isValidTimeZone,
  nextReminder,
  nextTaskReminder,
  taskPhase,
} from '../src/schedule.js';

const at = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();

test('the next reminder is later today when the time hasn’t passed', () => {
  // 8pm in New York (EST), reminder at 9pm.
  assert.equal(iso(nextReminder('21:00', 'America/New_York', at('2026-11-27T20:00:00-05:00'))), '2026-11-28T02:00:00.000Z');
});

test('the next reminder is tomorrow once today’s has passed', () => {
  assert.equal(iso(nextReminder('21:00', 'America/New_York', at('2026-11-27T21:00:00-05:00'))), '2026-11-29T02:00:00.000Z');
  assert.equal(iso(nextReminder('21:00', 'America/New_York', at('2026-11-27T23:30:00-05:00'))), '2026-11-29T02:00:00.000Z');
});

test('daylight saving changes keep the reminder at the same clock time', () => {
  // Clocks spring forward on March 14, 2027 in the US: 9pm becomes UTC-4.
  assert.equal(iso(nextReminder('21:00', 'America/New_York', at('2027-03-13T22:00:00-05:00'))), '2027-03-15T01:00:00.000Z');
  // Clocks fall back on November 1, 2026: 9pm becomes UTC-5.
  assert.equal(iso(nextReminder('21:00', 'America/New_York', at('2026-10-31T22:00:00-04:00'))), '2026-11-02T02:00:00.000Z');
});

test('works across month and year ends', () => {
  assert.equal(iso(nextReminder('21:30', 'America/Los_Angeles', at('2027-01-31T22:00:00-08:00'))), '2027-02-02T05:30:00.000Z');
  assert.equal(iso(nextReminder('20:00', 'Europe/London', at('2026-12-31T21:00:00Z'))), '2027-01-01T20:00:00.000Z');
});

test('works for time zones ahead of UTC and with half hours', () => {
  assert.equal(iso(nextReminder('21:00', 'Asia/Kolkata', at('2026-11-27T12:00:00Z'))), '2026-11-27T15:30:00.000Z');
  // 11pm Nov 27 in Auckland is already past 9pm, so the next is Nov 28.
  assert.equal(iso(nextReminder('21:00', 'Pacific/Auckland', at('2026-11-27T10:00:00Z'))), '2026-11-28T08:00:00.000Z');
});

test('a reminder after midnight', () => {
  assert.equal(iso(nextReminder('00:15', 'America/Chicago', at('2026-11-27T22:00:00-06:00'))), '2026-11-28T06:15:00.000Z');
});

test('checks times and time zones', () => {
  assert.ok(isValidTime('21:00'));
  assert.ok(isValidTime('00:05'));
  assert.ok(!isValidTime('24:00'));
  assert.ok(!isValidTime('9:00'));
  assert.ok(!isValidTime(2100));
  assert.ok(isValidTimeZone('America/New_York'));
  assert.ok(isValidTimeZone('UTC'));
  assert.ok(!isValidTimeZone('Not/AZone'));
  assert.ok(!isValidTimeZone(''));
  assert.ok(!isValidTimeZone(undefined));
});

// ---------- Repeats ----------

// 11pm reminders in New York, every 30 minutes, day ends at 4am. Nov 27, 2026 is EST (UTC-5).
const row = (changes) => ({
  time: '23:00',
  time_zone: 'America/New_York',
  repeat_minutes: 30,
  day_end: 4,
  next_at: at('2026-11-27T23:00:00-05:00'),
  night_end: 0,
  skip_until: 0,
  ...changes,
});
const plan = (r, now) => {
  const { message, nextAt, nightEnd } = afterDue(r, at(now));
  return { message, nextAt: iso(nextAt), nightEnd: nightEnd && iso(nightEnd) };
};

test('the first reminder starts tonight’s repeats, which end when the day does', () => {
  assert.deepEqual(plan(row(), '2026-11-27T23:01:00-05:00'), {
    message: 'first',
    nextAt: '2026-11-28T04:30:00.000Z', // 11:30pm
    nightEnd: '2026-11-28T09:00:00.000Z', // 4am
  });
});

test('repeats continue through the night', () => {
  const r = row({ next_at: at('2026-11-28T00:00:00-05:00'), night_end: at('2026-11-28T04:00:00-05:00') });
  assert.deepEqual(plan(r, '2026-11-28T00:02:00-05:00'), {
    message: 'repeat',
    nextAt: '2026-11-28T05:30:00.000Z', // 12:30am
    nightEnd: '2026-11-28T09:00:00.000Z',
  });
});

test('the one before the day ends says it’s the last, then tomorrow starts over', () => {
  const r = row({ next_at: at('2026-11-28T03:30:00-05:00'), night_end: at('2026-11-28T04:00:00-05:00') });
  assert.deepEqual(plan(r, '2026-11-28T03:31:00-05:00'), {
    message: 'last',
    nextAt: '2026-11-29T04:00:00.000Z', // 11pm on Nov 28
    nightEnd: 0,
  });
});

test('once tomorrow’s list is written, the rest of the night is skipped', () => {
  const r = row({
    next_at: at('2026-11-27T23:30:00-05:00'),
    night_end: at('2026-11-28T04:00:00-05:00'),
    skip_until: at('2026-11-28T04:00:00-05:00'),
  });
  assert.deepEqual(plan(r, '2026-11-27T23:31:00-05:00'), {
    message: null,
    nextAt: '2026-11-29T04:00:00.000Z',
    nightEnd: 0,
  });
});

test('just once means no repeats', () => {
  assert.deepEqual(plan(row({ repeat_minutes: 0 }), '2026-11-27T23:01:00-05:00'), {
    message: 'first',
    nextAt: '2026-11-29T04:00:00.000Z',
    nightEnd: 0,
  });
});

test('a late run catches up without doubling up', () => {
  const r = row({ next_at: at('2026-11-27T23:30:00-05:00'), night_end: at('2026-11-28T04:00:00-05:00') });
  assert.equal(plan(r, '2026-11-28T00:20:00-05:00').nextAt, '2026-11-28T05:30:00.000Z'); // 12:30am
  assert.equal(plan(r, '2026-11-28T02:00:00-05:00').message, null, 'over 2 hours late is skipped');
});

test('a day ending at midnight leaves room for one repeat after an 11pm reminder', () => {
  const first = afterDue(row({ day_end: 0 }), at('2026-11-27T23:01:00-05:00'));
  assert.equal(first.message, 'first');
  assert.equal(iso(first.nightEnd), '2026-11-28T05:00:00.000Z'); // midnight
  const second = afterDue(row({ day_end: 0, next_at: first.nextAt, night_end: first.nightEnd }), first.nextAt + 60_000);
  assert.equal(second.message, 'last');
});

test('repeats stop after 6 hours even if the day end is far off', () => {
  const r = row({ time: '05:00', next_at: at('2026-11-28T05:00:00-05:00') });
  assert.equal(iso(afterDue(r, at('2026-11-28T05:01:00-05:00')).nightEnd), '2026-11-28T16:00:00.000Z'); // 11am
});

// ---------- Reminders about today's tasks ----------

// From 9am, with the evening reminder at 11pm, in New York (EST on Nov 28, 2026).
const day = (changes) => ({
  time: '23:00',
  time_zone: 'America/New_York',
  task_time: '09:00',
  task_quiet_until: 0,
  ...changes,
});
const nextTask = (r, now) => {
  const next = nextTaskReminder(r, at(now));
  return next && new Date(next).toLocaleTimeString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
};

test('task reminders come every 3 hours, then hourly, then every 30 minutes', () => {
  const times = [];
  let now = at('2026-11-28T08:00:00-05:00');
  for (let next = nextTaskReminder(day(), now); next < at('2026-11-29T00:00:00-05:00'); next = nextTaskReminder(day(), next)) {
    times.push(new Date(next).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }));
  }
  assert.deepEqual(times, [
    '9:00 AM', '12:00 PM', '3:00 PM', // every 3 hours
    '5:00 PM', '6:00 PM', '7:00 PM', // hourly for the 6 hours before 11pm
    '8:00 PM', '8:30 PM', '9:00 PM', '9:30 PM', '10:00 PM', '10:30 PM', // every 30 minutes
  ]);
});

test('after the evening reminder, task reminders wait for tomorrow morning', () => {
  assert.equal(nextTask(day(), '2026-11-28T22:45:00-05:00'), 'Sun 9:00 AM');
});

test('a pause brings a reminder right when it ends', () => {
  const r = day({ task_quiet_until: at('2026-11-28T10:10:00-05:00') });
  assert.equal(nextTask(r, '2026-11-28T09:05:00-05:00'), 'Sat 10:10 AM');
  // Then the usual schedule picks up again.
  assert.equal(nextTask(r, '2026-11-28T10:10:00-05:00'), 'Sat 12:00 PM');
});

test('top 3 done means quiet until tomorrow', () => {
  const r = day({ task_quiet_until: at('2026-11-29T04:00:00-05:00') });
  assert.equal(nextTask(r, '2026-11-28T13:00:00-05:00'), 'Sun 9:00 AM');
});

test('task reminders can be off', () => {
  assert.equal(nextTaskReminder(day({ task_time: '' }), at('2026-11-28T08:00:00-05:00')), 0);
});

test('an evening reminder after midnight stretches the day', () => {
  const r = day({ time: '00:30', task_time: '10:00' });
  assert.equal(nextTask(r, '2026-11-28T23:50:00-05:00'), 'Sun 12:00 AM');
  assert.equal(nextTask(r, '2026-11-29T00:05:00-05:00'), 'Sun 10:00 AM');
});

test('reminders get more pressing as the evening gets closer', () => {
  assert.equal(taskPhase(day(), at('2026-11-28T09:00:00-05:00')), 1);
  assert.equal(taskPhase(day(), at('2026-11-28T17:00:00-05:00')), 2);
  assert.equal(taskPhase(day(), at('2026-11-28T20:30:00-05:00')), 3);
});
