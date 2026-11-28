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
