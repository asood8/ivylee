// Core rules of the app: dates, daily lists, carry-over and streaks.
// No DOM access here, so everything can be tested with `node --test`.
//
// State shape:
//   tasks: { [id]: { id, text, created: 'YYYY-MM-DD', done: 'YYYY-MM-DD' | null } }
//   plans: { [date]: { ids: [taskId, ...] in rank order, plannedOn: 'YYYY-MM-DD', auto?: true } }
//   later: [taskId, ...], newest first: things to do someday, not on a day's list yet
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
    later: [],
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
  if (pruneLater(state, today)) changed = true;
  if (state.plans[today]) return changed;
  const prev = latestPlanBefore(state, today);
  if (!prev) return changed;
  const unfinished = unfinishedIds(state, prev);
  if (!unfinished.length) return changed;
  // Only the top 3 come along; a full list of leftovers is how a day starts out behind.
  state.plans[today] = { ids: unfinished.slice(0, TOP), plannedOn: today, auto: true };
  for (const id of unfinished.slice(TOP)) addToLater(state, id);
  return true;
}

// What the planner starts with for a date: the existing list, or else the top 3 unfinished
// tasks from the latest earlier list. Any other unfinished ones are `leftovers`, offered
// to add back rather than filled in.
export function planDraft(state, date) {
  if (state.plans[date]) {
    const items = dayItems(state, date);
    return {
      done: items.filter((t) => t.doneThatDay),
      open: items.filter((t) => !t.doneThatDay).map((t) => ({ id: t.id, text: t.text })),
      leftovers: [],
    };
  }
  const prev = latestPlanBefore(state, date);
  const unfinished = prev
    ? unfinishedIds(state, prev).map((id) => ({ id, text: state.tasks[id].text }))
    : [];
  return { done: [], open: unfinished.slice(0, TOP), leftovers: unfinished.slice(TOP) };
}

// Save a list. `open` is [{ id?, text }] in rank order; tasks already done that day stay first.
// `stash` lists leftovers that weren't added back: on a new list, they go to Later.
// Tasks that make it onto the list leave Later.
export function savePlan(state, date, today, open, makeId, { stash = [] } = {}) {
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
  if (!existing) {
    for (const id of stash) {
      if (!ids.includes(id) && state.tasks[id] && !state.tasks[id].done) addToLater(state, id);
    }
  }
  state.later = (state.later ?? []).filter((id) => !ids.includes(id));
  if (!ids.length) {
    delete state.plans[date];
    return;
  }
  state.plans[date] = { ids, plannedOn: existing ? existing.plannedOn : today };
}

// ---------- Later: things to do someday ----------

function addToLater(state, id) {
  state.later ??= [];
  if (!state.later.includes(id)) state.later.unshift(id);
}

function onFuturePlan(state, id, today) {
  return Object.entries(state.plans).some(([date, plan]) => date > today && plan.ids.includes(id));
}

export function addLater(state, text, today, makeId) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const id = makeId();
  state.tasks[id] = { id, text: trimmed, created: today, done: null };
  addToLater(state, id);
  return id;
}

// What the Later tab shows: open tasks that aren't on a future list. A leftover moved here
// tonight still shows while it's on today's list too, in case it gets done before bedtime.
export function laterTasks(state, today) {
  return (state.later ?? [])
    .map((id) => state.tasks[id])
    .filter((t) => t && !t.done && !onFuturePlan(state, t.id, today));
}

// Removes a task from Later, and deletes it unless a list still refers to it. Returns what
// restoreLater needs to undo that.
export function deleteLater(state, id) {
  const index = (state.later ?? []).indexOf(id);
  if (index < 0) return null;
  state.later.splice(index, 1);
  const task = state.tasks[id];
  const onAList = Object.values(state.plans).some((plan) => plan.ids.includes(id));
  if (!onAList) delete state.tasks[id];
  return { id, index, task };
}

export function restoreLater(state, removed) {
  if (!removed) return;
  state.tasks[removed.id] ??= removed.task;
  state.later ??= [];
  if (!state.later.includes(removed.id)) state.later.splice(removed.index, 0, removed.id);
}

// Drops tasks finished before today from Later, so the list doesn't grow forever.
function pruneLater(state, today) {
  const before = (state.later ?? []).length;
  state.later = (state.later ?? []).filter((id) => {
    const task = state.tasks[id];
    return task && (!task.done || task.done >= today);
  });
  return state.later.length !== before;
}

// Records when and at what rank a task was finished; the game scores both.
export function completeTask(state, id, today, now = Date.now()) {
  const task = state.tasks[id];
  if (!task) return;
  task.doneRank = rankOf(state, today, id) || null;
  task.done = today;
  task.doneAt = now;
}

export function undoTask(state, id) {
  const task = state.tasks[id];
  if (!task) return;
  task.done = null;
  delete task.doneAt;
  delete task.doneRank;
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

// Average tasks finished per day over the last `span` days that had a list, not counting
// today. Null when there's nothing to go on yet.
export function recentPace(state, today, span = 7) {
  const counts = [];
  for (let i = 1; i <= span; i++) {
    const items = dayItems(state, addDays(today, -i));
    if (items.length) counts.push(items.filter((t) => t.doneThatDay).length);
  }
  return counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : null;
}

// ---------- Game: XP, levels, winning the day, bosses ----------
//
// Everything is worked out from the lists themselves, so undoing a task undoes its XP, and
// nothing can drift out of step.

export const TOP = 3; // finish #1-#3 to win the day
export const BOSS_DAYS = 3; // a task on its third list (or later) is a boss
const RANK_XP = [50, 30, 20, 10, 10, 10];
const BOSS_XP = 50;
const WIN_XP = 50;
const CLEAR_XP = 25;
const PLAN_XP = 10;

// Color themes, unlocked by level.
export const THEMES = [
  { id: 'card', name: 'Index card', level: 1 },
  { id: 'forest', name: 'Forest', level: 3 },
  { id: 'graphite', name: 'Graphite', level: 5 },
  { id: 'dusk', name: 'Dusk', level: 8 },
  { id: 'ember', name: 'Ember', level: 12 },
];

// Finishing earlier is worth more: +50% before noon, +25% before 5pm. Hours after midnight
// (before the day ends) count as late.
export function earlyBonus(doneAt, startHour = DAY_START_HOUR) {
  if (!doneAt) return 1;
  const hour = new Date(doneAt).getHours();
  if (hour < startHour) return 1;
  if (hour < 12) return 1.5;
  if (hour < 17) return 1.25;
  return 1;
}

export function isBoss(state, id, date) {
  return daysOnList(state, id, date) >= BOSS_DAYS;
}

// XP for one finished task: more for higher ranks, earlier finishes and bosses.
export function taskXp(state, task, date, startHour = DAY_START_HOUR) {
  const rank = task.doneRank ?? rankOf(state, date, task.id);
  const base = RANK_XP[rank - 1] ?? RANK_XP[RANK_XP.length - 1];
  return Math.round(base * earlyBonus(task.doneAt, startHour)) + (isBoss(state, task.id, date) ? BOSS_XP : 0);
}

// The day is won once #1-#3 are done. A list needs at least three tasks to win.
export function isWin(state, date) {
  const items = dayItems(state, date);
  return items.length >= TOP && items.slice(0, TOP).every((t) => t.doneThatDay);
}

// Every task on the list done, on a list of three or more. Worth a bonus, so a short list
// that gets finished beats a long one that doesn't.
export function isCleared(state, date) {
  const items = dayItems(state, date);
  return items.length >= TOP && items.every((t) => t.doneThatDay);
}

// How many of today's top 3 are still open.
export function topLeft(state, date) {
  return dayItems(state, date)
    .slice(0, TOP)
    .filter((t) => !t.doneThatDay).length;
}

// Everything earned on one day: finished tasks, winning, and writing the next day's list.
export function dayXp(state, date, startHour = DAY_START_HOUR) {
  let xp = 0;
  for (const task of dayItems(state, date)) {
    if (task.doneThatDay) xp += taskXp(state, task, date, startHour);
  }
  if (isWin(state, date)) xp += WIN_XP;
  if (isCleared(state, date)) xp += CLEAR_XP;
  if (plannedNight(state, date)) xp += PLAN_XP;
  return xp;
}

export function totalXp(state, today, startHour = DAY_START_HOUR) {
  const days = new Set();
  for (const date of Object.keys(state.plans)) {
    if (date <= today) days.add(date);
    if (addDays(date, -1) <= today) days.add(addDays(date, -1)); // the night it was planned
  }
  let xp = 0;
  for (const date of days) xp += dayXp(state, date, startHour);
  return xp;
}

// Level n starts at 50·n·(n−1) XP: 0, 100, 300, 600, 1000, 1500, ...
export function levelFor(xp) {
  let level = 1;
  while (xp >= 50 * (level + 1) * level) level++;
  return { level, start: 50 * level * (level - 1), next: 50 * (level + 1) * level };
}

// Days in a row won. Days without a list are rest days and don't break it, and today
// only counts once it's won.
export function winStreak(state, today) {
  let count = 0;
  const dates = Object.keys(state.plans)
    .filter((d) => d <= today)
    .sort()
    .reverse();
  for (const date of dates) {
    if (isWin(state, date)) count++;
    else if (date !== today) break;
  }
  return count;
}

export function gameStats(state, today, startHour = DAY_START_HOUR) {
  let wins = 0;
  for (let i = 0; i < 30; i++) if (isWin(state, addDays(today, -i))) wins++;
  const bosses = Object.values(state.tasks).filter((t) => t.done && isBoss(state, t.id, t.done)).length;
  return { xp: totalXp(state, today, startHour), winStreak: winStreak(state, today), winsLast30: wins, bosses };
}

export function unlockedThemes(level) {
  return THEMES.filter((theme) => theme.level <= level);
}

// ---------- Backups ----------

export function isValidState(data) {
  return (
    !!data &&
    typeof data === 'object' &&
    data.version === 1 &&
    typeof data.tasks === 'object' &&
    typeof data.plans === 'object' &&
    Object.values(data.plans).every((p) => p && Array.isArray(p.ids) && typeof p.plannedOn === 'string') &&
    (data.later === undefined || Array.isArray(data.later))
  );
}
