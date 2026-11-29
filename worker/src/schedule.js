// Works out when a reminder is next due: the next moment the clock in a time zone reads
// a given time, such as 21:00 in America/New_York. Handles daylight saving changes.

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function isValidTime(time) {
  return typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

const formatters = new Map();

function wallClock(ms, timeZone) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, format);
  }
  const parts = {};
  for (const { type, value } of format.formatToParts(new Date(ms))) parts[type] = Number(value);
  return parts;
}

// How far the time zone's clock is ahead of UTC at instant `ms`.
function offsetAt(ms, timeZone) {
  const p = wallClock(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// The instant the clock in `timeZone` shows this date and time. Date.UTC rolls over
// day 32 into the next month, so callers can just add days.
function instantOf(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const guess = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(guess, timeZone);
}

export function nextReminder(time, timeZone, after = Date.now()) {
  const [hour, minute] = time.split(':').map(Number);
  const today = wallClock(after, timeZone);
  for (let days = 0; days < 3; days++) {
    const at = instantOf(today.year, today.month, today.day + days, hour, minute, timeZone);
    if (at > after) return at;
  }
  throw new Error(`No upcoming ${time} in ${timeZone}`);
}

// ---------- Reminders about today's tasks ----------
//
// From the start time (say 9am) until the evening "plan tomorrow" reminder: every 3 hours,
// then hourly for the last 6 hours, then every 30 minutes for the last 3. They stop for
// the day when the app reports the top 3 done, and pause while the person is busy.

const HOUR = 60 * 60 * 1000;

function taskSlots(start, end) {
  const hourly = Math.max(start, end - 6 * HOUR);
  const halfHourly = Math.max(start, end - 3 * HOUR);
  const slots = [];
  for (let t = start; t < hourly; t += 3 * HOUR) slots.push(t);
  for (let t = hourly; t < halfHourly; t += HOUR) slots.push(t);
  for (let t = halfHourly; t < end; t += HOUR / 2) slots.push(t);
  return slots;
}

// The next task reminder after `after`, or 0 if task reminders are off. A pause that ends
// during the day brings a reminder right when it ends.
export function nextTaskReminder(row, after) {
  if (!row.task_time) return 0;
  const [hour, minute] = row.task_time.split(':').map(Number);
  const quiet = row.task_quiet_until ?? 0;
  const today = wallClock(after, row.time_zone);
  let best = Infinity;
  for (let days = -1; days <= 2; days++) {
    const start = instantOf(today.year, today.month, today.day + days, hour, minute, row.time_zone);
    const end = nextReminder(row.time, row.time_zone, start);
    if (quiet > after && quiet >= start && quiet < end) best = Math.min(best, quiet);
    const slot = taskSlots(start, end).find((t) => t > after && t >= quiet);
    if (slot) best = Math.min(best, slot);
  }
  return best === Infinity ? 0 : best;
}

// How pressing a task reminder at `at` should sound: 1 early on, 2 in the last 6 hours
// before the evening reminder, 3 in the last 3.
export function taskPhase(row, at) {
  const left = nextReminder(row.time, row.time_zone, at) - at;
  return left > 6 * HOUR ? 1 : left > 3 * HOUR ? 2 : 3;
}

export const TOO_LATE_MS = 2 * 60 * 60 * 1000; // a reminder this overdue is skipped, not sent late
const MAX_NIGHT_MS = 6 * 60 * 60 * 1000; // repeats never run longer than this

// When a night's repeats stop: the person's day end (say 4am), or 6 hours after the first.
function nightEndAfter(row, firstAt) {
  const dayEnd = nextReminder(`${String(row.day_end).padStart(2, '0')}:00`, row.time_zone, firstAt);
  return Math.min(dayEnd, firstAt + MAX_NIGHT_MS);
}

// What to do with a reminder that's due. Returns the message to send ('first', 'repeat',
// 'last' or null to skip), when the next one is due, and when tonight's repeats end
// (0 once the night is over).
export function afterDue(row, now) {
  const tomorrow = () => ({ nextAt: nextReminder(row.time, row.time_zone, now), nightEnd: 0 });
  if (row.skip_until > now || now - row.next_at > TOO_LATE_MS) return { message: null, ...tomorrow() };

  const first = !row.night_end;
  if (!row.repeat_minutes) return { message: 'first', ...tomorrow() };

  const nightEnd = row.night_end || nightEndAfter(row, row.next_at);
  const step = row.repeat_minutes * 60 * 1000;
  let next = row.next_at + step;
  while (next <= now) next += step; // a late run catches up without sending twice
  if (next < nightEnd) return { message: first ? 'first' : 'repeat', nextAt: next, nightEnd };
  return { message: first ? 'first' : 'last', ...tomorrow() };
}
