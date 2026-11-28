// Core rules of the app: dates, daily lists, carry-over and streaks.
// No DOM access here, so everything can be tested with `node --test`.
//
// State shape:
//   tasks: { [id]: { id, text, created: 'YYYY-MM-DD', done: 'YYYY-MM-DD' | null } }
//   plans: { [date]: { ids: [taskId, ...] in rank order, plannedOn: 'YYYY-MM-DD', auto?: true } }
// A task can appear on several days' plans when it carries over.

export const MAX_TASKS = 6;
// By default the app's day ends at 4am, so planning at 1am still counts as "tonight".
// People can move it anywhere from midnight to 6am (state.dayStartHour).
export const DAY_START_HOUR = 4;
export const LATEST_DAY_START = 6;
export const FREEZES_PER_MONTH = 2;

export function emptyState() {
  return {
    version: 1,
    tasks: {},
    plans: {},
    welcomed: false,
    installHintDismissed: false,
    dayStartHour: DAY_START_HOUR,
  };
}

export function dayStartHour(state) {
  const hour = state.dayStartHour;
  return Number.isInteger(hour) && hour >= 0 && hour <= LATEST_DAY_START ? hour : DAY_START_HOUR;
}

// ---------- Dates (always 'YYYY-MM-DD' strings in local time) ----------

export function dateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function keyToDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon avoids daylight-saving edge cases
}

export function addDays(key, n) {
  const date = keyToDate(key);
  date.setDate(date.getDate() + n);
  return dateKey(date);
}

export function logicalToday(now = new Date(), startHour = DAY_START_HOUR) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (now.getHours() < startHour) date.setDate(date.getDate() - 1);
  return dateKey(date);
}

// When the app's current day ends: the next 4am, or whatever hour the day is set to end.
export function nextDayStart(now = new Date(), startHour = DAY_START_HOUR) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), startHour);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
}

// ---------- Lists ----------

// The tasks on a day's list. Tasks finished on an earlier day are hidden, which happens
// when a carried task gets finished after tomorrow's list was already written.
export function dayItems(state, date) {
  const plan = state.plans[date];
  if (!plan) return [];
  return plan.ids
    .map((id) => state.tasks[id])
    .filter((t) => t && (!t.done || t.done >= date))
    .map((t) => ({ ...t, doneThatDay: t.done === date }));
}

export function currentTask(state, date) {
  return dayItems(state, date).find((t) => !t.doneThatDay) ?? null;
}

// 1-based position of a task on a day's list.
export function rankOf(state, date, id) {
  return dayItems(state, date).findIndex((t) => t.id === id) + 1;
}

export function latestPlanBefore(state, date) {
  const earlier = Object.keys(state.plans).filter((d) => d < date).sort();
  return earlier.length ? earlier[earlier.length - 1] : null;
}

function unfinishedIds(state, date) {
  return dayItems(state, date).filter((t) => !t.doneThatDay).map((t) => t.id);
}

// If there's no list for today, carry over what's unfinished from the last list.
// Returns true if anything changed.
export function rollOver(state, today) {
  // A carried-over list for a day that hasn't started yet means the clock went back:
  // the day end was moved later, or the phone changed time zone. Undo it.
  let changed = false;
  for (const [date, plan] of Object.entries(state.plans)) {
    if (plan.auto && date > today) {
      delete state.plans[date];
      changed = true;
    }
  }
  if (state.plans[today]) return changed;
  const prev = latestPlanBefore(state, today);
  if (!prev) return false;
  const ids = unfinishedIds(state, prev).slice(0, MAX_TASKS);
  if (!ids.length) return false;
  state.plans[today] = { ids, plannedOn: today, auto: true };
  return true;
}

// What the planner starts with for a date: the existing list, or else whatever is
// unfinished on the latest earlier list.
export function planDraft(state, date) {
  if (state.plans[date]) {
    const items = dayItems(state, date);
    return {
      done: items.filter((t) => t.doneThatDay),
      open: items.filter((t) => !t.doneThatDay).map((t) => ({ id: t.id, text: t.text })),
    };
  }
  const prev = latestPlanBefore(state, date);
  const open = prev
    ? unfinishedIds(state, prev).map((id) => ({ id, text: state.tasks[id].text }))
    : [];
  return { done: [], open: open.slice(0, MAX_TASKS) };
}

// Save a list. `open` is [{ id?, text }] in rank order; tasks already done that day stay first.
export function savePlan(state, date, today, open, makeId) {
  const existing = state.plans[date];
  const ids = dayItems(state, date).filter((t) => t.doneThatDay).map((t) => t.id);
  for (const item of open) {
    const text = item.text.trim();
    if (!text || ids.length >= MAX_TASKS) continue;
    if (item.id && state.tasks[item.id]) {
      state.tasks[item.id].text = text;
      if (!ids.includes(item.id)) ids.push(item.id);
    } else {
      const id = makeId();
      state.tasks[id] = { id, text, created: today, done: null };
      ids.push(id);
    }
  }
  if (!ids.length) {
    delete state.plans[date];
    return;
  }
  state.plans[date] = { ids, plannedOn: existing ? existing.plannedOn : today };
}

export function completeTask(state, id, today) {
  if (state.tasks[id]) state.tasks[id].done = today;
}

export function undoTask(state, id) {
  if (state.tasks[id]) state.tasks[id].done = null;
}

// How many lists (up to and including `date`) a task has been on.
export function daysOnList(state, id, date) {
  return Object.entries(state.plans).filter(([d, p]) => d <= date && p.ids.includes(id)).length;
}

// ---------- Streak ----------

// A night counts when the next day's list was written that night or earlier.
export function plannedNight(state, night) {
  const plan = state.plans[addDays(night, 1)];
  return !!plan && plan.plannedOn <= night;
}

// Counts nights in a row the next day's list was written. Each month has a couple of
// freezes that cover missed nights, so one bad day doesn't reset the streak.
// Tonight only counts once it's done; until then the streak runs through last night.
export function streakInfo(state, today) {
  const nights = Object.entries(state.plans)
    .filter(([date, plan]) => plan.plannedOn < date)
    .map(([date]) => addDays(date, -1))
    .sort();
  const plannedTonight = plannedNight(state, today);
  if (!nights.length) return { count: 0, freezesLeft: FREEZES_PER_MONTH, plannedTonight };

  const first = nights[0];
  const used = {}; // month -> freezes that bridged a gap inside the streak
  let pending = []; // missed nights since the last planned one
  let count = 0;
  let night = plannedTonight ? today : addDays(today, -1);

  while (night >= first) {
    if (plannedNight(state, night)) {
      count++;
      for (const month of pending) used[month] = (used[month] ?? 0) + 1;
      pending = [];
    } else {
      const month = night.slice(0, 7);
      const usedThisMonth = (used[month] ?? 0) + pending.filter((m) => m === month).length;
      if (usedThisMonth >= FREEZES_PER_MONTH) break;
      pending.push(month);
    }
    night = addDays(night, -1);
  }
  // Anything still pending sits outside the streak, so those freezes were never needed.

  const freezesLeft = Math.max(0, FREEZES_PER_MONTH - (used[today.slice(0, 7)] ?? 0));
  return { count, freezesLeft, plannedTonight };
}

// ---------- History and stats ----------

// 0 = no list, 1-4 = share of the list finished (4 = all of it).
export function dayLevel(state, date) {
  const items = dayItems(state, date);
  if (!items.length) return 0;
  const ratio = items.filter((t) => t.doneThatDay).length / items.length;
  return Math.min(4, 1 + Math.floor(ratio * 3));
}

// Days for a heatmap, Monday to Sunday columns, ending with the current week.
export function historyDays(state, today, weeks) {
  const date = keyToDate(today);
  const mondayOffset = (date.getDay() + 6) % 7;
  const start = addDays(today, -mondayOffset - (weeks - 1) * 7);
  const days = [];
  for (let i = 0; i < weeks * 7; i++) {
    const key = addDays(start, i);
    days.push({ date: key, level: key > today ? 0 : dayLevel(state, key), future: key > today });
  }
  return days;
}

// Days in the last `span` days (today included only once #1 is done) where #1 got finished.
export function topTaskStats(state, today, span = 30) {
  let hits = 0;
  let days = 0;
  for (let i = 0; i < span; i++) {
    const date = addDays(today, -i);
    const first = dayItems(state, date)[0];
    if (!first) continue;
    if (date === today && !first.doneThatDay) continue;
    days++;
    if (first.doneThatDay) hits++;
  }
  return { hits, days };
}

export function totalDone(state) {
  return Object.values(state.tasks).filter((t) => t.done).length;
}

// ---------- Backups ----------

export function isValidState(data) {
  return (
    !!data &&
    typeof data === 'object' &&
    data.version === 1 &&
    typeof data.tasks === 'object' &&
    typeof data.plans === 'object' &&
    Object.values(data.plans).every((p) => p && Array.isArray(p.ids) && typeof p.plannedOn === 'string')
  );
}
