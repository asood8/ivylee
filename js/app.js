// The app's screens and interactions. The rules themselves live in logic.js.
import * as L from './logic.js';
import { load, save, requestPersistence, makeId } from './store.js';

const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
const toastEl = document.getElementById('toast');
const importInput = document.getElementById('import-file');

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const isIOS =
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone =
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let state = load();
let today = L.logicalToday();
let view = state.welcomed ? 'today' : 'welcome';
let planDate = today; // the day the planner is editing
let entering = false; // animate the current task in on the next render
const drafts = {}; // unsaved planner edits, by date

// ---------- Helpers ----------

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const format = (date, options) => new Intl.DateTimeFormat(undefined, options).format(L.keyToDate(date));
const weekday = (date) => format(date, { weekday: 'long' });
const monthDay = (date) => format(date, { month: 'long', day: 'numeric' });
const fullDate = (date) => format(date, { weekday: 'long', month: 'long', day: 'numeric' });
const plural = (n, one, many) => (n === 1 ? one : many);
const tomorrow = () => L.addDays(today, 1);
const isEvening = () => {
  const hour = new Date().getHours();
  return hour >= 17 || hour < L.DAY_START_HOUR;
};

const icons = {
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  check: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 25l11 11L40 13"/></svg>',
};

function persist() {
  if (!save(state)) showToast('Couldn’t save. Storage on this device may be full.');
}

// Moves to a new day when the clock passes 4am, carrying over unfinished tasks.
function refreshDay() {
  today = L.logicalToday();
  if (L.rollOver(state, today)) persist();
}

// ---------- Rendering ----------

const views = { welcome: welcomeView, today: todayView, plan: planView, progress: progressView };

function currentTab() {
  if (view === 'plan') return planDate === today ? 'today' : 'plan';
  return view;
}

function render({ focusHeading = false } = {}) {
  app.innerHTML = views[view]();
  tabs.hidden = view === 'welcome';
  for (const button of tabs.querySelectorAll('button')) {
    if (button.dataset.view === currentTab()) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (view === 'plan') {
    app.querySelectorAll('.slot-input').forEach(fitToText);
    updateMoveButtons();
  }
  if (focusHeading) app.querySelector('h1')?.focus({ preventScroll: true });
}

function go(next, { date } = {}) {
  view = next;
  if (next === 'plan') planDate = date ?? tomorrow();
  window.scrollTo(0, 0);
  render({ focusHeading: true });
}

// ---------- Welcome ----------

function welcomeView() {
  const steps = [
    'Each evening, write down the six most important things to do tomorrow.',
    'Put them in order of importance.',
    'The next day, work on the first task until it’s done. Then start the second.',
    'Anything you don’t finish moves to the next day’s list.',
  ];
  const action = state.welcomed
    ? '<button class="button" data-action="go" data-view="progress">Back</button>'
    : `<button class="button primary" data-action="start">Write ${isEvening() ? 'tomorrow' : 'today'}’s list</button>`;
  return `
    <section class="welcome">
      <header class="masthead">
        <h1 class="display" tabindex="-1">Six things.<br>One at a time.</h1>
      </header>
      <p class="lede">The Ivy Lee method is a daily routine from 1918. It takes a few minutes each evening.</p>
      <ol class="ruled steps">
        ${steps.map((step, i) => `<li><span class="rank">${i + 1}</span><span>${step}</span></li>`).join('')}
      </ol>
      ${
        isIOS && !isStandalone
          ? '<p class="aside">On iPhone, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. It opens like an app and works offline.</p>'
          : ''
      }
      <div class="actions">${action}</div>
    </section>`;
}

// ---------- Today ----------

function todayView() {
  const items = L.dayItems(state, today);
  const plan = state.plans[today];
  const current = items.find((t) => !t.doneThatDay) ?? null;
  const streak = L.streakInfo(state, today);
  const tomorrowPlanned = !!state.plans[tomorrow()];

  const notes = [];
  if (isIOS && !isStandalone && !state.installHintDismissed) {
    notes.push(`
      <div class="note">
        <p>Install it: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</p>
        <button class="link" data-action="dismiss-install">Dismiss</button>
      </div>`);
  }
  if (plan?.auto) {
    notes.push(`
      <div class="note">
        <p>No list was written last night, so yesterday’s unfinished tasks carried over.</p>
        <button class="link" data-action="edit-today">Edit</button>
      </div>`);
  }

  let main;
  if (!items.length) main = emptyToday(tomorrowPlanned);
  else if (current) main = focusBlock(items, current);
  else main = finishedBlock(items);

  const canEdit = items.length && (current || items.length < L.MAX_TASKS);

  return `
    <section class="today">
      <header class="masthead">
        <div>
          <h1 class="title" tabindex="-1">${weekday(today)}</h1>
          <p class="subtitle">${monthDay(today)}</p>
        </div>
        ${streak.count ? `<button class="chip" data-action="go" data-view="progress">${streak.count}-night streak</button>` : ''}
      </header>
      ${notes.join('')}
      ${main}
      ${restOfList(items, current)}
      ${canEdit ? '<p class="list-actions"><button class="link" data-action="edit-today">Edit today’s list</button></p>' : ''}
      ${eveningBlock(items, current, tomorrowPlanned, streak)}
    </section>`;
}

function emptyToday(tomorrowPlanned) {
  if (tomorrowPlanned) {
    return `
      <div class="empty">
        <p class="empty-title">Your list starts tomorrow.</p>
        <p class="quiet">Tomorrow, this screen will show your most important task first.</p>
        <button class="link" data-action="edit-today">Write a list for today too</button>
      </div>`;
  }
  return `
    <div class="empty">
      <p class="empty-title">No list for today yet.</p>
      <p class="quiet">Write down the most important things to do today, in order. Six at most.</p>
      <button class="button primary" data-action="edit-today">Write today’s list</button>
    </div>`;
}

function ageNote(nth) {
  if (nth >= 3) {
    return `<p class="age stuck">Day ${nth} on the list. Split it into smaller steps, or drop it if it no longer matters.</p>`;
  }
  if (nth === 2) return '<p class="age">Carried over</p>';
  return '';
}

function focusBlock(items, current) {
  const rank = items.indexOf(current) + 1;
  return `
    <section class="focus${entering ? ' entering' : ''}" aria-labelledby="focus-task">
      <div class="focus-rank" aria-hidden="true"><span>${rank}</span></div>
      <div class="focus-body">
        <h2 class="focus-task" id="focus-task">
          <span class="sr-only">Task ${rank} of ${items.length}: </span><span class="strike">${esc(current.text)}</span>
        </h2>
        ${ageNote(L.daysOnList(state, current.id, today))}
        <button class="button primary" data-action="complete" data-id="${esc(current.id)}">Mark done</button>
      </div>
    </section>`;
}

function finishedBlock(items) {
  return `
    <section class="focus finished${entering ? ' entering' : ''}">
      <div class="focus-rank check" aria-hidden="true">${icons.check}</div>
      <div class="focus-body">
        <h2 class="focus-task">${items.length === 1 ? 'Done for today.' : `All ${items.length} done.`}</h2>
        <p class="quiet">That’s the whole list.</p>
      </div>
    </section>`;
}

function restOfList(items, current) {
  const rows = items
    .map((task, i) => ({ task, rank: i + 1 }))
    .filter(({ task }) => task !== current)
    .map(
      ({ task, rank }) => `
        <li class="${task.doneThatDay ? 'is-done' : ''}">
          <span class="rank">${rank}</span>
          <span class="text">${task.doneThatDay ? '<span class="sr-only">Done: </span>' : ''}${esc(task.text)}</span>
        </li>`,
    )
    .join('');
  return rows ? `<ol class="ruled tasks" aria-label="The rest of today’s list">${rows}</ol>` : '';
}

function eveningBlock(items, current, tomorrowPlanned, streak) {
  if (tomorrowPlanned) {
    return `<p class="ready">Tomorrow’s list is ready. <button class="link" data-action="go" data-view="plan">Edit it</button></p>`;
  }
  const allDone = items.length && !current;
  if (!isEvening() && !allDone) return '';
  const line = streak.count
    ? `Write tomorrow’s list tonight to make it ${streak.count + 1} nights in a row.`
    : 'Before the day ends, write down tomorrow’s six.';
  return `
    <section class="evening">
      <p>${line}</p>
      <button class="button" data-action="go" data-view="plan">Plan tomorrow</button>
    </section>`;
}

function complete(id, button) {
  const task = state.tasks[id];
  if (!task || task.done) return;
  button.disabled = true;

  const items = L.dayItems(state, today);
  const rank = items.findIndex((t) => t.id === id) + 1;
  L.completeTask(state, id, today);
  persist();

  const allDone = !L.currentTask(state, today);
  let message = 'Done.';
  if (allDone) message = items.length === 1 ? 'Done for today.' : `All ${items.length} done.`;
  else if (rank === 1) message = 'Your most important task is done.';

  const finish = () => {
    entering = !reduceMotion.matches;
    render();
    entering = false;
    showToast(message, { undoId: id });
  };
  const card = app.querySelector('.focus');
  if (card && !reduceMotion.matches) {
    card.classList.add('completing');
    setTimeout(finish, 540);
  } else {
    finish();
  }
}

// ---------- Planner ----------

function planView() {
  const date = planDate;
  const isToday = date === today;
  const fresh = L.planDraft(state, date);
  const draft = (drafts[date] ??= { open: fresh.open.map((item) => ({ ...item })) });

  // Tasks finished since this draft was started don't belong in it anymore.
  draft.open = draft.open.filter((item) => !(item.id && state.tasks[item.id]?.done));
  const done = fresh.done;
  const slots = L.MAX_TASKS - done.length;
  while (draft.open.length < slots) draft.open.push({ text: '' });
  draft.open.length = slots;

  const title = isToday ? 'Today' : date === tomorrow() ? 'Tomorrow' : weekday(date);
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
  const hint = done.length
    ? `${done.length} already done. Room for ${words[slots]} more, most important first.`
    : 'Write up to six tasks, most important first.';

  const doneRows = done
    .map(
      (task, i) => `
        <li class="is-done"><span class="rank">${i + 1}</span><span class="text"><span class="sr-only">Done: </span>${esc(task.text)}</span></li>`,
    )
    .join('');

  const rows = draft.open
    .map((item, i) => {
      const rank = done.length + i + 1;
      const onList = item.id ? L.daysOnList(state, item.id, today) : 0;
      const nth = isToday ? onList : onList + 1;
      return `
        <li class="slot${rank === 1 ? ' first' : ''}">
          <span class="rank">${rank}</span>
          <div class="slot-field">
            <textarea class="slot-input" data-index="${i}" rows="1"
              aria-label="Task ${rank}" placeholder="${rank === 1 ? 'Most important task' : ''}"
              maxlength="140" autocomplete="off" autocapitalize="sentences"
              enterkeyhint="${i === slots - 1 ? 'done' : 'next'}">${esc(item.text)}</textarea>
            ${item.id ? ageNote(nth) : ''}
          </div>
          <div class="slot-move">
            <button type="button" class="icon-button" data-action="move" data-index="${i}" data-dir="-1" aria-label="Move task ${rank} up">${icons.up}</button>
            <button type="button" class="icon-button" data-action="move" data-index="${i}" data-dir="1" aria-label="Move task ${rank} down">${icons.down}</button>
          </div>
        </li>`;
    })
    .join('');

  return `
    <section class="plan">
      <header class="masthead">
        <div>
          <h1 class="title" tabindex="-1">${title}</h1>
          <p class="subtitle">${fullDate(date)}</p>
        </div>
      </header>
      <p class="hint">${hint}</p>
      ${doneRows ? `<ol class="ruled tasks planner-done" aria-label="Already done">${doneRows}</ol>` : ''}
      <ol class="ruled planner">${rows}</ol>
      <div class="actions">
        <button class="button primary" data-action="save-plan">Save ${isToday ? 'today' : 'tomorrow'}’s list</button>
        <button class="link" data-action="cancel-plan">Cancel</button>
      </div>
    </section>`;
}

// Grows a task field so long tasks wrap instead of getting cut off.
function fitToText(field) {
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight}px`;
}

// Shows the move buttons only on rows with text, without re-rendering while typing.
function updateMoveButtons() {
  const open = drafts[planDate]?.open ?? [];
  const filled = open.map((item) => item.text.trim() !== '');
  const lastFilled = filled.lastIndexOf(true);
  app.querySelectorAll('.slot').forEach((row, i) => {
    row.querySelector('.slot-move').classList.toggle('is-empty', !filled[i]);
    const [up, down] = row.querySelectorAll('.icon-button');
    up.disabled = i === 0;
    down.disabled = i >= lastFilled;
  });
}

function move(index, dir) {
  const open = drafts[planDate]?.open;
  const target = index + dir;
  if (!open || target < 0 || target >= open.length) return;
  [open[index], open[target]] = [open[target], open[index]];
  render();
  const same = app.querySelector(`.icon-button[data-index="${target}"][data-dir="${dir}"]`);
  const other = app.querySelector(`.icon-button[data-index="${target}"][data-dir="${-dir}"]`);
  (same && !same.disabled ? same : other)?.focus();
}

function savePlanFromDraft() {
  const date = planDate;
  const draft = drafts[date];
  if (!draft) return;
  const hasTasks = draft.open.some((item) => item.text.trim());
  if (!hasTasks && !state.plans[date]) {
    showToast('Write at least one task first.');
    app.querySelector('.slot-input')?.focus();
    return;
  }

  L.savePlan(state, date, today, draft.open, makeId);
  delete drafts[date];
  persist();
  requestPersistence();

  let message;
  if (!state.plans[date]) message = 'List cleared.';
  else if (date === today) message = 'Today’s list is saved.';
  else {
    const { count } = L.streakInfo(state, today);
    message = `Tomorrow’s list is saved. ${count > 1 ? `That’s ${count} nights in a row.` : 'Your streak has started.'}`;
  }
  go('today');
  showToast(message);
}

// ---------- Progress ----------

function progressView() {
  const streak = L.streakInfo(state, today);
  const weeks = 15;
  const days = L.historyDays(state, today, weeks);
  const top = L.topTaskStats(state, today, 30);
  const listDays = Object.keys(state.plans).filter((d) => d <= today).length;
  const activeDays = days.filter((d) => d.level > 0).length;

  const headline = streak.count
    ? `${streak.count} ${plural(streak.count, 'night', 'nights')} in a row`
    : 'No streak yet';
  const detail = streak.count
    ? `That’s how many nights in a row you’ve written the next day’s list.${streak.plannedTonight ? ' Tonight already counts.' : ''}`
    : 'Write tomorrow’s list tonight to start one.';
  const levelText = ['No list', 'Started', 'About half done', 'Mostly done', 'All done'];

  const cells = days
    .map((d) => {
      const classes = ['cell', `l${d.level}`, d.date === today ? 'today' : '', d.future ? 'future' : '']
        .filter(Boolean)
        .join(' ');
      return `<span class="${classes}" title="${esc(`${monthDay(d.date)}: ${levelText[d.level]}`)}"></span>`;
    })
    .join('');

  return `
    <section class="progress">
      <header class="masthead">
        <div><h1 class="title" tabindex="-1">Progress</h1></div>
      </header>

      <div class="streak-head">
        <p class="display">${headline}</p>
        <p>${detail}</p>
        <p class="quiet">${streak.freezesLeft} of ${L.FREEZES_PER_MONTH} streak freezes left this month. A freeze covers a night you forget, so one slip doesn’t reset your streak.</p>
      </div>

      <section class="block" aria-labelledby="history-title">
        <h2 class="section-title" id="history-title">Last ${weeks} weeks</h2>
        <div class="heatmap" role="img" aria-label="${activeDays} ${plural(activeDays, 'day', 'days')} with a list in the last ${weeks} weeks">${cells}</div>
        <div class="legend" aria-hidden="true">
          <span>No list</span>
          ${[0, 1, 2, 3, 4].map((level) => `<span class="cell l${level}"></span>`).join('')}
          <span>All done</span>
        </div>
      </section>

      <section class="block" aria-labelledby="stats-title">
        <h2 class="section-title" id="stats-title">Totals</h2>
        <dl class="stats">
          <div><dt>Finished #1, last 30 days</dt><dd>${top.days ? `${top.hits} of ${top.days} days` : 'None yet'}</dd></div>
          <div><dt>Tasks done</dt><dd>${L.totalDone(state)}</dd></div>
          <div><dt>Days with a list</dt><dd>${listDays}</dd></div>
        </dl>
      </section>

      <section class="block" aria-labelledby="reminders-title">
        <h2 class="section-title" id="reminders-title">Reminders</h2>
        <p class="quiet">Evening reminders to write tomorrow’s list are coming soon.</p>
      </section>

      <section class="block" aria-labelledby="data-title">
        <h2 class="section-title" id="data-title">Your data</h2>
        <p class="quiet">Your lists are saved only on this device. Export a backup now and then so you can restore them on a new phone.</p>
        <div class="button-row">
          <button class="button" data-action="export">Export backup</button>
          <button class="button" data-action="import">Restore backup</button>
        </div>
      </section>

      <section class="block" aria-labelledby="about-title">
        <h2 class="section-title" id="about-title">About</h2>
        <p><button class="link" data-action="how">How the Ivy Lee method works</button></p>
        <p><a href="https://github.com/asood8/ivylee">Source code on GitHub</a></p>
      </section>
    </section>`;
}

async function exportBackup() {
  const name = `ivylee-backup-${today}.json`;
  const file = new File([JSON.stringify(state, null, 2)], name, { type: 'application/json' });
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch {
      // Share sheet closed without saving.
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Backup exported.');
}

async function restoreBackup(file) {
  let data = null;
  try {
    data = JSON.parse(await file.text());
  } catch {
    // handled below
  }
  if (!L.isValidState(data)) {
    showToast('That file isn’t an Ivy Lee backup.');
    return;
  }
  if (!confirm('Replace the lists on this device with the ones in this backup?')) return;
  state = { ...L.emptyState(), ...data, welcomed: true };
  Object.keys(drafts).forEach((key) => delete drafts[key]);
  persist();
  refreshDay();
  render();
  showToast('Backup restored.');
}

// ---------- Toast ----------

let toastTimer;

function showToast(message, { undoId } = {}) {
  toastEl.innerHTML = `<span>${esc(message)}</span>${
    undoId ? `<button class="toast-action" data-undo="${esc(undoId)}">Undo</button>` : ''
  }`;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undoId ? 6000 : 3200);
}

function hideToast() {
  toastEl.classList.remove('show');
}

// ---------- Events ----------

app.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  switch (el.dataset.action) {
    case 'start':
      state.welcomed = true;
      persist();
      go('plan', { date: isEvening() ? tomorrow() : today });
      break;
    case 'go':
      go(el.dataset.view);
      break;
    case 'how':
      go('welcome');
      break;
    case 'edit-today':
      go('plan', { date: today });
      break;
    case 'dismiss-install':
      state.installHintDismissed = true;
      persist();
      render();
      break;
    case 'complete':
      complete(el.dataset.id, el);
      break;
    case 'move':
      move(Number(el.dataset.index), Number(el.dataset.dir));
      break;
    case 'save-plan':
      savePlanFromDraft();
      break;
    case 'cancel-plan':
      delete drafts[planDate];
      go('today');
      break;
    case 'export':
      exportBackup();
      break;
    case 'import':
      importInput.click();
      break;
  }
});

app.addEventListener('input', (event) => {
  const input = event.target.closest('.slot-input');
  const item = input && drafts[planDate]?.open[Number(input.dataset.index)];
  if (!item) return;
  // Each task is one line; pasted line breaks become spaces.
  if (input.value.includes('\n')) input.value = input.value.replace(/\s*\n\s*/g, ' ');
  item.text = input.value;
  fitToText(input);
  // Clearing a carried task and typing something else makes a new task.
  if (!input.value.trim()) delete item.id;
  updateMoveButtons();
});

app.addEventListener('keydown', (event) => {
  const input = event.target.closest('.slot-input');
  if (!input || event.key !== 'Enter') return;
  event.preventDefault();
  const next = app.querySelector(`.slot-input[data-index="${Number(input.dataset.index) + 1}"]`);
  if (next) next.focus();
  else input.blur();
});

tabs.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-view]');
  if (button) go(button.dataset.view);
});

toastEl.addEventListener('click', (event) => {
  const button = event.target.closest('[data-undo]');
  if (!button) return;
  L.undoTask(state, button.dataset.undo);
  persist();
  hideToast();
  render();
});

importInput.addEventListener('change', () => {
  const file = importInput.files?.[0];
  importInput.value = '';
  if (file) restoreBackup(file);
});

// Catch the 4am rollover and the start of the evening, whether the app comes back to the
// foreground or just stays open. The planner is left alone mid-typing unless the day changed.
let wasEvening = isEvening();
function checkClock({ returning = false } = {}) {
  if (document.visibilityState !== 'visible') return;
  const before = today;
  refreshDay();
  const eveningChanged = isEvening() !== wasEvening;
  wasEvening = isEvening();
  if (today !== before || (view !== 'plan' && (returning || eveningChanged))) render();
}
document.addEventListener('visibilitychange', () => checkClock({ returning: true }));
setInterval(checkClock, 60_000);

// ---------- Start ----------

refreshDay();
render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
