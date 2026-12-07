import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TASKS,
  emptyState,
  logicalToday,
  nextDayStart,
  dayStartHour,
  addDays,
  dayItems,
  currentTask,
  rollOver,
  planDraft,
  savePlan,
  completeTask,
  undoTask,
  daysOnList,
  streakInfo,
  historyDays,
  topTaskStats,
  totalDone,
  isValidState,
  plannedNight,
  dayXp,
  totalXp,
  levelFor,
  isWin,
  topLeft,
  winStreak,
  isBoss,
  gameStats,
  recentPace,
  unlockedThemes,
  isCleared,
  addLater,
  laterTasks,
  deleteLater,
  restoreLater,
  finishRepeat,
  repeatOf,
  repeatsAfter,
} from '../js/logic.js';

let counter = 0;
const makeId = () => `t${++counter}`;
const texts = (...list) => list.map((text) => ({ text }));

// Write the list for night + 1 on that night, which is what counts toward the streak.
function planNight(state, night) {
  savePlan(state, addDays(night, 1), night, texts('task'), makeId);
}

test('the day starts at 4am', () => {
  assert.equal(logicalToday(new Date(2026, 10, 28, 3, 59)), '2026-11-27');
  assert.equal(logicalToday(new Date(2026, 10, 28, 4, 0)), '2026-11-28');
  assert.equal(logicalToday(new Date(2026, 0, 1, 1, 0)), '2025-12-31');
});

test('the current day ends at the next 4am', () => {
  assert.deepEqual(nextDayStart(new Date(2026, 10, 27, 21, 0)), new Date(2026, 10, 28, 4, 0));
  assert.deepEqual(nextDayStart(new Date(2026, 10, 28, 1, 30)), new Date(2026, 10, 28, 4, 0));
  assert.deepEqual(nextDayStart(new Date(2026, 10, 28, 4, 0)), new Date(2026, 10, 29, 4, 0));
  assert.deepEqual(nextDayStart(new Date(2026, 11, 31, 22, 0)), new Date(2027, 0, 1, 4, 0));
});

test('moving the day end later undoes a carry-over for a day that hasn’t started', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-26', texts('a', 'b'), makeId);
  // With the day ending at midnight, 1am Saturday is Saturday: Friday's list carries over.
  assert.equal(rollOver(state, '2026-11-28'), true);
  assert.ok(state.plans['2026-11-28'].auto);
  // Moved back to 4am, it's Friday again, and the carried list for Saturday goes away.
  assert.equal(rollOver(state, '2026-11-27'), true);
  assert.equal(state.plans['2026-11-28'], undefined);
  assert.equal(dayItems(state, '2026-11-27').length, 2, 'Friday’s own list is untouched');
  // A list written by hand for Saturday stays.
  savePlan(state, '2026-11-28', '2026-11-27', texts('c'), makeId);
  assert.equal(rollOver(state, '2026-11-27'), false);
  assert.ok(state.plans['2026-11-28']);
});

test('the day can be set to end anywhere from midnight to 6am', () => {
  const oneAm = new Date(2026, 10, 28, 1, 0);
  assert.equal(logicalToday(oneAm, 0), '2026-11-28');
  assert.equal(logicalToday(oneAm, 6), '2026-11-27');
  assert.equal(logicalToday(new Date(2026, 10, 28, 5, 59), 6), '2026-11-27');
  assert.deepEqual(nextDayStart(new Date(2026, 10, 27, 23, 0), 0), new Date(2026, 10, 28, 0, 0));
  assert.deepEqual(nextDayStart(oneAm, 6), new Date(2026, 10, 28, 6, 0));

  assert.equal(dayStartHour({}), 4);
  assert.equal(dayStartHour({ dayStartHour: 0 }), 0);
  assert.equal(dayStartHour({ dayStartHour: 6 }), 6);
  assert.equal(dayStartHour({ dayStartHour: 9 }), 4, 'out-of-range values fall back to 4am');
  assert.equal(dayStartHour({ dayStartHour: '2' }), 4);
});

test('addDays crosses months, years and daylight saving', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02');
});

test('savePlan trims, skips blanks and caps the list at six', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-27', texts(' a ', '', 'b', 'c', 'd', 'e', 'f', 'g'), makeId);
  const items = dayItems(state, '2026-11-28');
  assert.equal(items.length, MAX_TASKS);
  assert.deepEqual(items.map((t) => t.text), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(state.plans['2026-11-28'].plannedOn, '2026-11-27');
});

test('saving an empty list removes it', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-28', texts('a'), makeId);
  savePlan(state, '2026-11-28', '2026-11-28', texts(''), makeId);
  assert.equal(state.plans['2026-11-28'], undefined);
});

test('the current task is the first unfinished one', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-28', texts('a', 'b', 'c'), makeId);
  const [a, b] = dayItems(state, '2026-11-28');
  assert.equal(currentTask(state, '2026-11-28').id, a.id);
  completeTask(state, a.id, '2026-11-28');
  assert.equal(currentTask(state, '2026-11-28').id, b.id);
  undoTask(state, a.id);
  assert.equal(currentTask(state, '2026-11-28').id, a.id);
});

test('rollOver carries unfinished tasks to a day with no list', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-26', texts('a', 'b', 'c'), makeId);
  const [a, , c] = dayItems(state, '2026-11-27');
  completeTask(state, a.id, '2026-11-27');

  assert.equal(rollOver(state, '2026-11-28'), true);
  const today = dayItems(state, '2026-11-28');
  assert.deepEqual(today.map((t) => t.text), ['b', 'c']);
  assert.equal(state.plans['2026-11-28'].auto, true);
  assert.equal(daysOnList(state, c.id, '2026-11-28'), 2);

  // Nothing happens once today has a list.
  assert.equal(rollOver(state, '2026-11-28'), false);
});

test('rollOver does nothing when everything was finished', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-26', texts('a'), makeId);
  completeTask(state, dayItems(state, '2026-11-27')[0].id, '2026-11-27');
  assert.equal(rollOver(state, '2026-11-28'), false);
});

test("tomorrow's draft starts with today's unfinished tasks", () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-28', texts('a', 'b'), makeId);
  completeTask(state, dayItems(state, '2026-11-28')[0].id, '2026-11-28');
  const draft = planDraft(state, '2026-11-29');
  assert.deepEqual(draft.open.map((t) => t.text), ['b']);
  assert.ok(draft.open[0].id);
});

test('a carried task finished today disappears from tomorrow', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-28', texts('a', 'b'), makeId);
  const draft = planDraft(state, '2026-11-29');
  savePlan(state, '2026-11-29', '2026-11-28', draft.open, makeId);
  // Finish 'a' after tomorrow's list was written.
  completeTask(state, dayItems(state, '2026-11-28')[0].id, '2026-11-28');
  assert.deepEqual(dayItems(state, '2026-11-29').map((t) => t.text), ['b']);
});

test('editing a list keeps finished tasks first and keeps the original planned date', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-27', texts('a', 'b'), makeId);
  const [a, b] = dayItems(state, '2026-11-28');
  completeTask(state, a.id, '2026-11-28');

  const draft = planDraft(state, '2026-11-28');
  assert.deepEqual(draft.done.map((t) => t.id), [a.id]);
  savePlan(state, '2026-11-28', '2026-11-28', [{ text: 'new' }, ...draft.open], makeId);

  assert.deepEqual(dayItems(state, '2026-11-28').map((t) => t.text), ['a', 'new', 'b']);
  assert.equal(state.plans['2026-11-28'].plannedOn, '2026-11-27');
  assert.equal(state.tasks[b.id].text, 'b');
});

test('streak counts nights in a row, and tonight only once it is planned', () => {
  const state = emptyState();
  ['2026-11-20', '2026-11-21', '2026-11-22'].forEach((n) => planNight(state, n));
  assert.deepEqual(streakInfo(state, '2026-11-23'), { count: 3, freezesLeft: 2, plannedTonight: false });
  planNight(state, '2026-11-23');
  assert.deepEqual(streakInfo(state, '2026-11-23'), { count: 4, freezesLeft: 2, plannedTonight: true });
});

test('a list written the same morning does not count toward the streak', () => {
  const state = emptyState();
  savePlan(state, '2026-11-28', '2026-11-28', texts('a'), makeId);
  assert.equal(streakInfo(state, '2026-11-28').count, 0);
});

test('a missed night uses a freeze instead of resetting the streak', () => {
  const state = emptyState();
  ['2026-11-20', '2026-11-21', '2026-11-23'].forEach((n) => planNight(state, n));
  assert.deepEqual(streakInfo(state, '2026-11-23'), { count: 3, freezesLeft: 1, plannedTonight: true });
});

test('recent missed nights are covered while freezes last', () => {
  const state = emptyState();
  ['2026-11-18', '2026-11-19', '2026-11-20'].forEach((n) => planNight(state, n));
  // Missed the 21st and 22nd; tonight (23rd) isn't over yet.
  assert.deepEqual(streakInfo(state, '2026-11-23'), { count: 3, freezesLeft: 0, plannedTonight: false });
  // Missing the 23rd too breaks it.
  assert.equal(streakInfo(state, '2026-11-24').count, 0);
  assert.equal(streakInfo(state, '2026-11-24').freezesLeft, 2);
});

test('a third miss in one month ends the streak there', () => {
  const state = emptyState();
  for (let day = 1; day <= 10; day++) {
    if ([3, 5, 7].includes(day)) continue;
    planNight(state, `2026-11-${String(day).padStart(2, '0')}`);
  }
  // Counts the 10th, 9th, 8th, 6th and 4th; the 7th and 5th use the two freezes.
  assert.deepEqual(streakInfo(state, '2026-11-11'), { count: 5, freezesLeft: 0, plannedTonight: false });
});

test('each month gets its own freezes', () => {
  const state = emptyState();
  ['2026-10-28', '2026-10-31', '2026-11-03'].forEach((n) => planNight(state, n));
  assert.deepEqual(streakInfo(state, '2026-11-03'), { count: 3, freezesLeft: 0, plannedTonight: true });
});

test('no lists means no streak', () => {
  assert.deepEqual(streakInfo(emptyState(), '2026-11-28'), { count: 0, freezesLeft: 2, plannedTonight: false });
});

test('history covers whole weeks from Monday to Sunday', () => {
  const state = emptyState();
  savePlan(state, '2026-11-25', '2026-11-24', texts('a', 'b'), makeId);
  completeTask(state, dayItems(state, '2026-11-25')[0].id, '2026-11-25');
  const days = historyDays(state, '2026-11-28', 3); // the 28th is a Saturday
  assert.equal(days.length, 21);
  assert.equal(days[0].date, '2026-11-09'); // Monday
  assert.equal(days[20].date, '2026-11-29'); // Sunday
  assert.equal(days[20].future, true);
  assert.equal(days.find((d) => d.date === '2026-11-25').level, 2);
});

test('#1 stats skip today until #1 is done', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-26', texts('a', 'b'), makeId);
  completeTask(state, dayItems(state, '2026-11-27')[0].id, '2026-11-27');
  savePlan(state, '2026-11-28', '2026-11-27', texts('c'), makeId);
  assert.deepEqual(topTaskStats(state, '2026-11-28'), { hits: 1, days: 1 });
  completeTask(state, dayItems(state, '2026-11-28')[0].id, '2026-11-28');
  assert.deepEqual(topTaskStats(state, '2026-11-28'), { hits: 2, days: 2 });
  assert.equal(totalDone(state), 2);
});

test('backups are checked before restoring', () => {
  assert.equal(isValidState(emptyState()), true);
  assert.equal(isValidState({ version: 1, tasks: {}, plans: { x: { ids: 'nope' } } }), false);
  assert.equal(isValidState(null), false);
  assert.equal(isValidState({ version: 2, tasks: {}, plans: {} }), false);
});

// ---------- Game ----------

const at = (day, hour) => new Date(2026, 10, day, hour, 0).getTime(); // Nov <day>, 2026, local time

test('XP rewards rank, finishing early, and winning the day', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-26', texts('one', 'two', 'three', 'four'), makeId);
  const [a, b, c] = state.plans['2026-11-27'].ids;
  completeTask(state, a, '2026-11-27', at(27, 10)); // #1 before noon: 50 × 1.5
  completeTask(state, b, '2026-11-27', at(27, 15)); // #2 before 5pm: 30 × 1.25
  assert.equal(isWin(state, '2026-11-27'), false);
  assert.equal(topLeft(state, '2026-11-27'), 1);
  completeTask(state, c, '2026-11-27', at(27, 20)); // #3 in the evening: 20
  assert.equal(isWin(state, '2026-11-27'), true);
  assert.equal(topLeft(state, '2026-11-27'), 0);
  assert.equal(dayXp(state, '2026-11-27'), 75 + 38 + 20 + 50);
  assert.equal(dayXp(state, '2026-11-26'), 10, 'writing the list the night before');
  assert.equal(totalXp(state, '2026-11-27'), 193);

  undoTask(state, c);
  assert.equal(isWin(state, '2026-11-27'), false);
  assert.equal(totalXp(state, '2026-11-27'), 10 + 75 + 38, 'undo takes the XP back');
});

test('finishing after midnight earns no early bonus', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-27', texts('late'), makeId);
  completeTask(state, state.plans['2026-11-27'].ids[0], '2026-11-27', at(28, 1));
  assert.equal(dayXp(state, '2026-11-27'), 50);
});

test('XP uses the rank a task had when it was finished', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-27', texts('one', 'two'), makeId);
  const [, b] = state.plans['2026-11-27'].ids;
  completeTask(state, b, '2026-11-27', at(27, 20)); // finished while it was #2
  // Editing the list moves finished tasks to the top, but it was still a #2.
  savePlan(state, '2026-11-27', '2026-11-27', planDraft(state, '2026-11-27').open, makeId);
  assert.equal(state.plans['2026-11-27'].ids[0], b);
  assert.equal(dayXp(state, '2026-11-27'), 30);
});

test('a task on its third list is a boss worth 50 extra', () => {
  const state = emptyState();
  savePlan(state, '2026-11-25', '2026-11-25', texts('big thing'), makeId);
  const id = state.plans['2026-11-25'].ids[0];
  rollOver(state, '2026-11-26');
  rollOver(state, '2026-11-27');
  assert.equal(isBoss(state, id, '2026-11-26'), false);
  assert.equal(isBoss(state, id, '2026-11-27'), true);
  completeTask(state, id, '2026-11-27', at(27, 20));
  assert.equal(dayXp(state, '2026-11-27'), 50 + 50);
  assert.equal(gameStats(state, '2026-11-27').bosses, 1);
});

test('a list needs three tasks to win', () => {
  const state = emptyState();
  savePlan(state, '2026-11-27', '2026-11-27', texts('one', 'two'), makeId);
  for (const id of state.plans['2026-11-27'].ids) completeTask(state, id, '2026-11-27', at(27, 20));
  assert.equal(isWin(state, '2026-11-27'), false);
});

test('levels get further apart', () => {
  assert.deepEqual(levelFor(0), { level: 1, start: 0, next: 100 });
  assert.equal(levelFor(99).level, 1);
  assert.equal(levelFor(100).level, 2);
  assert.equal(levelFor(300).level, 3);
  assert.deepEqual(levelFor(1000), { level: 5, start: 1000, next: 1500 });
  assert.deepEqual(unlockedThemes(5).map((t) => t.id), ['card', 'forest', 'graphite']);
});

test('the win streak skips days without a list and waits for today', () => {
  const state = emptyState();
  const win = (date) => {
    savePlan(state, date, addDays(date, -1), texts('a', 'b', 'c'), makeId);
    for (const id of state.plans[date].ids) completeTask(state, id, date, at(27, 20));
  };
  savePlan(state, '2026-11-23', '2026-11-22', texts('a', 'b', 'c'), makeId); // a list, not won
  win('2026-11-24');
  win('2026-11-25');
  // Nov 26: no list, a rest day.
  win('2026-11-27');
  savePlan(state, '2026-11-28', '2026-11-27', texts('a', 'b', 'c'), makeId); // today, still going
  assert.equal(winStreak(state, '2026-11-28'), 3);
  for (const id of state.plans['2026-11-28'].ids) completeTask(state, id, '2026-11-28', at(28, 20));
  assert.equal(winStreak(state, '2026-11-28'), 4);
  assert.equal(gameStats(state, '2026-11-28').winsLast30, 4);
});

test('recent pace averages finished tasks on days with a list', () => {
  const state = emptyState();
  assert.equal(recentPace(state, '2026-11-28'), null);
  savePlan(state, '2026-11-26', '2026-11-25', texts('a', 'b', 'c'), makeId);
  savePlan(state, '2026-11-27', '2026-11-26', texts('d', 'e', 'f'), makeId);
  completeTask(state, state.plans['2026-11-26'].ids[0], '2026-11-26', at(26, 20));
  for (const id of state.plans['2026-11-27'].ids) completeTask(state, id, '2026-11-27', at(27, 20));
  assert.equal(recentPace(state, '2026-11-28'), 2);
});

// ---------- Smaller lists and Later ----------

test('a skipped night carries over only the top 3; the rest go to Later', () => {
  const state = emptyState();
  savePlan(state, '2026-12-04', '2026-12-03', texts('a', 'b', 'c', 'd', 'e'), makeId);
  assert.equal(rollOver(state, '2026-12-05'), true);
  assert.deepEqual(dayItems(state, '2026-12-05').map((t) => t.text), ['a', 'b', 'c']);
  assert.deepEqual(laterTasks(state, '2026-12-05').map((t) => t.text), ['e', 'd']);
});

test('tomorrow starts with three leftovers, and the others are offered', () => {
  const state = emptyState();
  savePlan(state, '2026-12-05', '2026-12-04', texts('a', 'b', 'c', 'd', 'e'), makeId);
  const draft = planDraft(state, '2026-12-06');
  assert.deepEqual(draft.open.map((t) => t.text), ['a', 'b', 'c']);
  assert.deepEqual(draft.leftovers.map((t) => t.text), ['d', 'e']);

  // Add "d" back, leave "e": "e" goes to Later, but only shows there once today is over.
  const [d, e] = draft.leftovers;
  savePlan(state, '2026-12-06', '2026-12-05', [...draft.open, d], makeId, { stash: [e.id] });
  assert.deepEqual(dayItems(state, '2026-12-06').map((t) => t.text), ['a', 'b', 'c', 'd']);
  assert.deepEqual(laterTasks(state, '2026-12-05').map((t) => t.text), ['e'], 'shows tonight, while still on today’s list');
  assert.deepEqual(laterTasks(state, '2026-12-06').map((t) => t.text), ['e']);
  assert.deepEqual(laterTasks(state, '2026-12-04'), [], 'hidden while it’s on a list still to come');

  // Editing that list again doesn't stash anything twice.
  deleteLater(state, e.id);
  savePlan(state, '2026-12-06', '2026-12-05', planDraft(state, '2026-12-06').open, makeId, { stash: [e.id] });
  assert.deepEqual(laterTasks(state, '2026-12-06'), []);
});

test('Later tasks leave Later when they go on a list, and come back on undo of a delete', () => {
  const state = emptyState();
  const id = addLater(state, '  Renew passport ', '2026-12-05', makeId);
  addLater(state, 'Call grandma', '2026-12-05', makeId);
  assert.equal(addLater(state, '   ', '2026-12-05', makeId), null);
  assert.deepEqual(laterTasks(state, '2026-12-05').map((t) => t.text), ['Call grandma', 'Renew passport']);

  savePlan(state, '2026-12-06', '2026-12-05', [{ id, text: 'Renew passport' }], makeId);
  assert.deepEqual(laterTasks(state, '2026-12-05').map((t) => t.text), ['Call grandma']);

  const grandma = laterTasks(state, '2026-12-05')[0].id;
  const removed = deleteLater(state, grandma);
  assert.equal(state.tasks[grandma], undefined, 'not on any list, so it’s deleted');
  restoreLater(state, removed);
  assert.deepEqual(laterTasks(state, '2026-12-05').map((t) => t.text), ['Call grandma']);
});

test('Later tasks can be done directly, and finished ones clear out the next day', () => {
  const state = emptyState();
  const id = addLater(state, 'Return library book', '2026-12-05', makeId);
  completeTask(state, id, '2026-12-05');
  assert.deepEqual(laterTasks(state, '2026-12-05'), []);
  undoTask(state, id);
  assert.equal(laterTasks(state, '2026-12-05').length, 1, 'undo puts it back');
  completeTask(state, id, '2026-12-05');
  rollOver(state, '2026-12-06');
  assert.deepEqual(state.later, []);
});

test('clearing the whole list is worth a bonus', () => {
  const state = emptyState();
  savePlan(state, '2026-12-05', '2026-12-05', texts('a', 'b', 'c'), makeId);
  for (const id of state.plans['2026-12-05'].ids) completeTask(state, id, '2026-12-05', at(27, 20));
  assert.equal(isCleared(state, '2026-12-05'), true);
  assert.equal(dayXp(state, '2026-12-05'), 50 + 30 + 20 + 50 + 25, 'tasks, win, and cleared');

  savePlan(state, '2026-12-06', '2026-12-06', texts('a', 'b', 'c', 'd'), makeId);
  const ids = state.plans['2026-12-06'].ids;
  for (const id of ids.slice(0, 3)) completeTask(state, id, '2026-12-06', at(27, 20));
  assert.equal(isCleared(state, '2026-12-06'), false, 'a bonus task is still open');
});

// ---------- Repeating tasks ----------

const MON = '2026-12-07';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const FRI = '2026-12-11';
const textsOn = (state, date) => dayItems(state, date).map((t) => t.text);

test('a repeating task comes back every day through its last day, done or not', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [{ text: 'Study', until: THU }, ...texts('Essay')], makeId);
  const monday = dayItems(state, MON)[0];
  assert.equal(repeatOf(state, monday).until, THU);
  completeTask(state, monday.id, MON);

  // Tuesday's planner starts with a fresh copy, in the same place.
  const draft = planDraft(state, TUE);
  assert.deepEqual(draft.open.map((t) => t.text), ['Study', 'Essay']);
  assert.equal(draft.open[0].id, undefined, 'a new copy, not Monday’s task');
  savePlan(state, TUE, MON, draft.open, makeId);
  const tuesday = dayItems(state, TUE)[0];
  assert.notEqual(tuesday.id, monday.id);
  assert.equal(tuesday.done, null);
  assert.equal(dayItems(state, MON)[0].done, MON, 'Monday’s copy stays done');

  // Tuesday's copy isn't done, and no list gets written: Wednesday still gets one copy.
  assert.equal(rollOver(state, WED), true);
  assert.deepEqual(textsOn(state, WED), ['Study', 'Essay']);
  assert.equal(dayItems(state, WED)[0].id !== tuesday.id, true, 'missed copies don’t carry over');
  assert.deepEqual(laterTasks(state, WED), [], 'or go to Later');

  // Thursday is the last day; Friday has no copy.
  rollOver(state, THU);
  assert.deepEqual(textsOn(state, THU), ['Study', 'Essay']);
  assert.equal(repeatsAfter(state, dayItems(state, THU)[0], THU), false);
  assert.equal(repeatsAfter(state, dayItems(state, WED)[0], WED), true);
  rollOver(state, FRI);
  assert.deepEqual(textsOn(state, FRI), ['Essay']);
  assert.deepEqual(laterTasks(state, FRI), []);
});

test('each day’s copy earns XP and counts toward winning, but never becomes a boss', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [{ text: 'Study', until: FRI }, ...texts('b', 'c')], makeId);
  for (const day of [TUE, WED, THU]) {
    savePlan(state, day, addDays(day, -1), [...planDraft(state, day).open, ...texts('x', 'y')], makeId);
    for (const task of dayItems(state, day)) completeTask(state, task.id, day);
    assert.equal(isWin(state, day), true);
  }
  const thursdayStudy = dayItems(state, THU)[0];
  assert.equal(isBoss(state, thursdayStudy.id, THU), false);
  assert.ok(dayXp(state, THU) > 0);
});

test('repeating tasks ride along past the top 3, and ones missing from the last list come back', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [...texts('a', 'b', 'c', 'd'), { text: 'Gym', until: FRI }], makeId);
  let draft = planDraft(state, TUE);
  assert.deepEqual(draft.open.map((t) => t.text), ['a', 'b', 'c', 'Gym']);
  assert.deepEqual(draft.leftovers.map((t) => t.text), ['d']);

  // Taken off Tuesday's list, it skips Tuesday but is back on Wednesday.
  savePlan(state, TUE, MON, draft.open.slice(0, 3), makeId, { stash: [draft.leftovers[0].id] });
  assert.deepEqual(textsOn(state, TUE), ['a', 'b', 'c']);
  draft = planDraft(state, WED);
  assert.deepEqual(draft.open.map((t) => t.text), ['a', 'b', 'c', 'Gym']);
});

test('lists already written pick up a new repeating task, and drop it when it ends sooner', () => {
  const state = emptyState();
  savePlan(state, MON, MON, texts('a'), makeId);
  savePlan(state, TUE, MON, texts('b'), makeId);
  savePlan(state, WED, MON, texts('c'), makeId);

  // Made repeating on Monday's list, through Wednesday: Tuesday's and Wednesday's lists get it.
  const open = planDraft(state, MON).open;
  open[0].until = WED;
  assert.equal(savePlan(state, MON, MON, open, makeId), true);
  assert.deepEqual(textsOn(state, TUE), ['b', 'a']);
  assert.deepEqual(textsOn(state, WED), ['c', 'a']);

  // Renamed and cut back to Tuesday: Wednesday's copy goes, Tuesday's is renamed.
  const again = planDraft(state, MON).open;
  again[0].text = 'a2';
  again[0].until = TUE;
  savePlan(state, MON, MON, again, makeId);
  assert.deepEqual(textsOn(state, TUE), ['b', 'a2']);
  assert.deepEqual(textsOn(state, WED), ['c']);

  // Saving without changes changes nothing.
  assert.equal(savePlan(state, MON, MON, planDraft(state, MON).open, makeId), false);
  assert.deepEqual(textsOn(state, TUE), ['b', 'a2']);
});

test('finishing a repeating task for good stops it, even from a list already written', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [{ text: 'Big assignment', until: THU }, ...texts('b')], makeId);
  savePlan(state, TUE, MON, planDraft(state, TUE).open, makeId);
  assert.deepEqual(textsOn(state, TUE), ['Big assignment', 'b']);

  const copy = dayItems(state, MON)[0];
  finishRepeat(state, copy.id, MON);
  assert.equal(state.tasks[copy.id].done, MON, 'today’s copy counts as done');
  assert.deepEqual(textsOn(state, TUE), ['b'], 'tomorrow’s copy is gone');
  assert.deepEqual(planDraft(state, WED).open.map((t) => t.text), ['b']);
  assert.equal(Object.values(state.tasks).filter((t) => t.text === 'Big assignment').length, 1);
});

test('turning repeat off in the planner makes it an ordinary task from that day on', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [{ text: 'Study', until: FRI }], makeId);
  const draft = planDraft(state, TUE);
  delete draft.open[0].until;
  savePlan(state, TUE, MON, draft.open, makeId);
  const tuesday = dayItems(state, TUE)[0];
  assert.equal(repeatOf(state, tuesday), null);
  assert.equal(repeatOf(state, dayItems(state, MON)[0]).until, MON, 'Monday was its last day');
  // Unfinished, it carries over like any other task.
  rollOver(state, WED);
  assert.deepEqual(dayItems(state, WED).map((t) => t.id), [tuesday.id]);
});

test('a repeating task made on tomorrow’s list doesn’t reach back to today', () => {
  const state = emptyState();
  savePlan(state, TUE, MON, [{ text: 'Study', until: THU }], makeId);
  assert.deepEqual(planDraft(state, MON).open, []);
  assert.equal(repeatOf(state, dayItems(state, TUE)[0]).from, TUE);
});

test('backups with repeating tasks are accepted', () => {
  const state = emptyState();
  savePlan(state, MON, MON, [{ text: 'Study', until: THU }], makeId);
  assert.equal(isValidState(JSON.parse(JSON.stringify(state))), true);
  assert.equal(isValidState({ ...state, repeats: 'no' }), false);
});
