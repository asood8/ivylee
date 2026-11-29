// The app's screens and interactions. The rules themselves live in logic.js.
import * as L from './logic.js';
import { load, save, requestPersistence, makeId } from './store.js';
import * as R from './reminders.js';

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
const isAndroid = /Android/i.test(navigator.userAgent);

let state = load();
let today = L.logicalToday();
let view = state.welcomed ? 'today' : 'welcome';
let planDate = today; // the day the planner is editing
let entering = false; // animate the current task in on the next render
let installPrompt = null; // Chrome and Edge's "install this app" prompt, once offered
let reminderBusy = false; // waiting on the reminder server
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
const dayEnd = () => L.dayStartHour(state);
const isEvening = () => {
  const hour = new Date().getHours();
  return hour >= 17 || hour < dayEnd();
};
// Between midnight and the end of the day, the calendar has moved on but the day hasn't.
const pastMidnight = () => L.dateKey(new Date()) !== today;
const clock = (ms) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));

// The game: XP and level, worked out fresh from the lists.
function game() {
  const xp = L.totalXp(state, today, dayEnd());
  return { xp, ...L.levelFor(xp) };
}
const levelPercent = (g) => Math.round(((g.xp - g.start) / (g.next - g.start)) * 100);
function currentTheme(level) {
  const theme = L.THEMES.find((t) => t.id === state.theme);
  return theme && theme.level <= level ? theme.id : 'card';
}

const icons = {
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  check: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 25l11 11L40 13"/></svg>',
};

function persist() {
  if (!save(state)) showToast('Couldn’t save. Storage on this device may be full.');
  R.mirror(mirrorData());
  R.syncStatus();
}

// Moves to a new day when the clock passes the end of the day (4am unless changed),
// carrying over unfinished tasks.
function refreshDay() {
  today = L.logicalToday(new Date(), dayEnd());
  if (L.rollOver(state, today)) persist();
}

// ---------- Rendering ----------

const views = {
  welcome: welcomeView,
  install: installView,
  today: todayView,
  plan: planView,
  progress: progressView,
};

function currentTab() {
  if (view === 'plan') return planDate === today ? 'today' : 'plan';
  return view;
}

function render({ focusHeading = false } = {}) {
  document.documentElement.dataset.theme = currentTheme(game().level);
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

const ruledSteps = (steps) => `
  <ol class="ruled steps">
    ${steps.map((step, i) => `<li><span class="rank">${i + 1}</span><span>${step}</span></li>`).join('')}
  </ol>`;

function welcomeView() {
  const masthead = `
    <header class="masthead">
      <h1 class="display" tabindex="-1">Six things.<br>One at a time.</h1>
    </header>
    <p class="lede">The Ivy Lee method is a daily routine from 1918. It takes a few minutes each evening.</p>`;

  // New on iPhone, in Safari: adding it to the Home Screen comes first. Only the Home Screen
  // app can send reminders, and it keeps its own lists, separate from Safari's.
  if (!state.welcomed && isIOS && !isStandalone) {
    return `
      <section class="welcome">
        ${masthead}
        ${installSteps()}
        <div class="actions"><button class="link" data-action="start">Use it in Safari instead</button></div>
      </section>`;
  }

  const steps = [
    'Each evening, write down the six most important things to do tomorrow.',
    'Put them in order of importance.',
    'The next day, work on the first task until it’s done. Then start the second.',
    'Anything you don’t finish moves to the next day’s list.',
  ];
  let action = '<button class="button" data-action="go" data-view="progress">Back</button>';
  if (!state.welcomed) {
    action = `<button class="button primary" data-action="start">Write ${isEvening() ? 'tomorrow' : 'today'}’s list</button>`;
  }
  // Moving from Safari to the Home Screen app, or to a new phone.
  const restore = state.welcomed
    ? ''
    : `${isStandalone ? '' : `<p class="aside">${installMessage()}</p>`}
       <p class="aside"><button class="link" data-action="import">Restore a backup</button></p>`;
  return `
    <section class="welcome">
      ${masthead}
      ${ruledSteps(steps)}
      <div class="actions">${action}</div>
      ${restore}
    </section>`;
}

// A gentle nudge for anyone using the website instead of the installed app, worded for
// their device. People can dismiss it and keep using the website.
function installMessage() {
  const lead = 'Ivy Lee is built to be a phone app.';
  if (isIOS) {
    return `${lead} Add it to your Home Screen to get reminders. <button class="link" data-action="go" data-view="install">How to add it</button>`;
  }
  if (isAndroid) {
    return installPrompt
      ? `${lead} Install it to get reminders and open it like any other app. <button class="link" data-action="install">Install</button>`
      : `${lead} To install it, open your browser’s menu and tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.`;
  }
  const address = esc(`${location.host}${location.pathname.replace(/index\.html$/, '')}`);
  return `${lead} Open <strong>${address}</strong> on your phone and add it to your Home Screen.${
    installPrompt ? ' <button class="link" data-action="install">Or install it on this computer</button>' : ''
  }`;
}

function installSteps() {
  return `
    <section class="block install" aria-labelledby="install-title">
      <h2 class="section-title" id="install-title">First, add it to your Home Screen</h2>
      <p>It opens full screen like an app, works offline, and can remind you to plan and to finish your top 3. In Safari, it can’t send reminders.</p>
      ${ruledSteps([
        'Tap <strong>Share</strong>. On iOS 26 and later, it’s in the three-dot menu next to the address bar.',
        'Scroll down and tap <strong>Add to Home Screen</strong>.',
        'Leave <strong>Open as Web App</strong> on, then tap <strong>Add</strong>.',
        'Open Ivy Lee from your Home Screen.',
      ])}
      <p class="fine">The Home Screen app keeps its own lists, separate from Safari’s, so it’s best to add it before you start.</p>
    </section>`;
}

// For people already using it in Safari: how to add it, and how to bring their lists along.
function installView() {
  const hasLists = Object.keys(state.plans).length > 0;
  return `
    <section class="welcome">
      <header class="masthead">
        <h1 class="title" tabindex="-1">Add to Home Screen</h1>
      </header>
      ${installSteps()}
      ${
        hasLists
          ? `<p>To bring your lists along, tap <strong>Export backup</strong> to save them to a file. Then open the Home Screen app, tap <strong>Restore a backup</strong>, and choose that file.</p>
             <div class="button-row"><button class="button" data-action="export">Export backup</button></div>`
          : ''
      }
      <div class="actions"><button class="button" data-action="go" data-view="today">Back</button></div>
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
  if (!isStandalone && !state.installHintDismissed) {
    notes.push(`
      <div class="note">
        <p>${installMessage()}</p>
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
          <p class="subtitle">${monthDay(today)}${pastMidnight() ? `, until ${dayEndText()}` : ''}</p>
        </div>
        ${streak.count ? `<button class="chip" data-action="go" data-view="progress">${streak.count}-night streak</button>` : ''}
      </header>
      ${notes.join('')}
      ${levelRow()}
      ${main}
      ${winLine(items)}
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
  if (nth >= L.BOSS_DAYS) {
    return `<p class="age boss"><strong>Boss:</strong> day ${nth} on the list. Beat it for 50 extra XP, or split it into smaller steps.</p>`;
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
        ${snoozeRow(rank)}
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
    .map(({ task, rank }) => {
      if (task.doneThatDay) {
        return `
          <li class="is-done">
            <span class="rank">${rank}</span>
            <span class="text"><span class="sr-only">Done: </span>${esc(task.text)}</span>
          </li>`;
      }
      // Not done yet: swipe it right, or tap it and then "Mark done", to finish it out of order.
      const boss = L.isBoss(state, task.id, today) ? ' <span class="boss-tag">Boss</span>' : '';
      return `
        <li class="swipe-row" data-id="${esc(task.id)}">
          <span class="swipe-reveal" aria-hidden="true">${icons.check}Done</span>
          <div class="swipe-content">
            <button type="button" class="row-toggle" aria-expanded="false">
              <span class="rank">${rank}</span><span class="text">${esc(task.text)}${boss}</span>
            </button>
            <button type="button" class="row-done" data-action="complete" data-id="${esc(task.id)}">Mark done</button>
          </div>
        </li>`;
    })
    .join('');
  if (!rows) return '';
  const open = items.some((t) => t !== current && !t.doneThatDay);
  const hint =
    open && !state.swipeHintSeen
      ? '<p class="list-hint">Did one out of order? Swipe it right, or tap it, to mark it done.</p>'
      : '';
  return `<ol class="ruled tasks" aria-label="The rest of today’s list">${rows}</ol>${hint}`;
}

function levelRow() {
  const g = game();
  return `
    <button class="level-row" data-action="go" data-view="progress" aria-label="Level ${g.level}, ${g.next - g.xp} XP to level ${g.level + 1}. See progress.">
      <span class="level-name">Level ${g.level}</span>
      <span class="level-bar" aria-hidden="true"><span style="width: ${levelPercent(g)}%"></span></span>
      <span class="level-left">${g.next - g.xp} XP to go</span>
    </button>`;
}

// Progress toward winning the day: #1-#3 done.
function winLine(items) {
  if (!items.length) return '';
  if (items.length < L.TOP) return '<p class="win-line quiet">Lists with three or more tasks can win the day.</p>';
  const top = items.slice(0, L.TOP);
  const left = top.filter((t) => !t.doneThatDay).length;
  const pips = top
    .map((t, i) => `<span class="pip${t.doneThatDay ? ' done' : ''}" aria-hidden="true">${i + 1}</span>`)
    .join('');
  const streak = L.winStreak(state, today);
  const text = left
    ? `Finish #1–#3 to win the day. ${left} to go.`
    : `Day won${streak > 1 ? `, ${streak} in a row` : ''}. Anything else is a bonus.`;
  return `<p class="win-line${left ? '' : ' won'}"><span class="pips">${pips}</span><span>${text}</span></p>`;
}

// "Busy?" buttons that pause task reminders, while they're running.
function snoozeRow(rank) {
  const s = R.getSettings();
  if (!R.supported || !s.on || !s.taskTime || rank > L.TOP || !inTaskWindow(s)) return '';
  const now = Date.now();
  if (s.snoozeUntil > now) {
    return `<p class="snooze">Reminders paused until ${clock(s.snoozeUntil)}. <button class="link" data-action="resume">Resume</button></p>`;
  }
  const hour = 60 * 60 * 1000;
  const evening = nextClockTime(s.time) - 3 * hour; // when they start coming every 30 minutes
  const options = [
    [now + hour, '1 hour'],
    [now + 3 * hour, '3 hours'],
    ...(evening > now + 3 * hour ? [[evening, `Until ${clock(evening)}`]] : []),
  ];
  return `
    <div class="snooze">
      <span>Busy? Pause reminders:</span>
      ${options.map(([until, label]) => `<button class="chip" data-action="snooze" data-until="${until}">${label}</button>`).join('')}
    </div>`;
}

// The next time the clock reads `time` ('HH:MM').
function nextClockTime(time) {
  const [hour, minute] = time.split(':').map(Number);
  const at = new Date();
  at.setHours(hour, minute, 0, 0);
  if (at <= new Date()) at.setDate(at.getDate() + 1);
  return at.getTime();
}

// Task reminders run from their start time until the evening reminder.
function inTaskWindow(s) {
  const minutes = (time) => time.split(':').map(Number).reduce((h, m) => h * 60 + m);
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const start = minutes(s.taskTime);
  const end = minutes(s.time);
  return end > start ? current >= start && current < end : current >= start || current < end;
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

// Marks a task done, from the big "Mark done" button or from a row in the rest of the list
// (swiped, or tapped and then "Mark done").
function complete(id, source) {
  const task = state.tasks[id];
  if (!task || task.done) return;
  if (source?.tagName === 'BUTTON') source.disabled = true;
  const row = source?.closest('.swipe-row');

  const items = L.dayItems(state, today);
  const rank = items.findIndex((t) => t.id === id) + 1;
  const before = game();
  const wonBefore = L.isWin(state, today);
  L.completeTask(state, id, today);
  if (row) state.swipeHintSeen = true;
  persist();
  const after = game();

  const allDone = !L.currentTask(state, today);
  let message = 'Done.';
  if (!wonBefore && L.isWin(state, today)) message = 'You won the day!';
  else if (allDone) message = items.length === 1 ? 'Done for today.' : `All ${items.length} done.`;
  else if (rank === 1) message = 'Your most important task is done.';
  message += ` +${after.xp - before.xp} XP.`;
  if (after.level > before.level) {
    const unlocked = L.THEMES.find((t) => t.level === after.level);
    message += ` Level ${after.level}${unlocked ? `, and the ${unlocked.name} theme is unlocked` : ''}!`;
  }

  const finish = () => {
    entering = !row && !reduceMotion.matches; // the current task only changes from the big button
    render();
    entering = false;
    showToast(message, { undoId: id });
  };
  if (reduceMotion.matches) {
    finish();
  } else if (row) {
    row.classList.add('row-completing');
    setTimeout(finish, 300);
  } else {
    app.querySelector('.focus')?.classList.add('completing');
    setTimeout(finish, 540);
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
      ${isToday ? '' : reviewBlock()}
      <p class="hint">${hint}</p>
      ${doneRows ? `<ol class="ruled tasks planner-done" aria-label="Already done">${doneRows}</ol>` : ''}
      <ol class="ruled planner">${rows}</ol>
      <div class="actions">
        <button class="button primary" data-action="save-plan">Save ${isToday ? 'today' : 'tomorrow'}’s list</button>
        <button class="link" data-action="cancel-plan">Cancel</button>
      </div>
    </section>`;
}

// A look back at today while planning tomorrow, so tomorrow's list fits what really gets done.
function reviewBlock() {
  const items = L.dayItems(state, today);
  if (!items.length) return '';
  const done = items.filter((t) => t.doneThatDay).length;
  const won = L.isWin(state, today);
  let summary = `${done} of ${items.length} done`;
  if (won) summary += ', and the day is won.';
  else summary += items[0].doneThatDay ? ', including #1.' : ', but not #1.';

  const open = items
    .slice(0, L.TOP)
    .map((t, i) => (t.doneThatDay ? null : `#${i + 1}`))
    .filter(Boolean);
  const chase =
    !won && items.length >= L.TOP ? `Finish ${open.join(' and ')} before ${dayEndText()} to still win today.` : '';

  const pace = L.recentPace(state, today);
  let advice = '';
  if (pace !== null && pace < 1) advice = 'Lately most days end with nothing done. Make #1 something you can finish tomorrow.';
  else if (pace !== null && pace < 2.5) {
    advice = `Lately you finish about ${Math.round(pace)} a day, so put only what matters most in the top 3.`;
  }

  return `
    <section class="review" aria-label="How today went">
      <p><strong>Today:</strong> ${summary} +${L.dayXp(state, today, dayEnd())} XP.</p>
      ${chase ? `<p>${chase}</p>` : ''}
      ${advice ? `<p class="quiet">${advice}</p>` : ''}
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
  R.syncStatus();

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

      ${gameBlock()}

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

      ${dayBlock()}

      ${remindersBlock()}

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

// ---------- Reminders ----------

const formatTime = (time) => {
  const [hour, minute] = time.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hour, minute),
  );
};

const hourLabel = (hour) => (hour === 0 ? 'Midnight' : formatTime(`${hour}:00`));
const dayEndText = () => (dayEnd() === 0 ? 'midnight' : formatTime(`${dayEnd()}:00`));
const repeatLabels = { 15: 'Every 15 minutes', 30: 'Every 30 minutes', 60: 'Every hour', 0: 'Don’t repeat' };

// Once today's top 3 are done, no more reminders about them until the day ends.
function topDoneUntil() {
  const top = L.dayItems(state, today).slice(0, L.TOP);
  return top.length && top.every((t) => t.doneThatDay) ? L.nextDayStart(new Date(), dayEnd()).getTime() : 0;
}

// If tomorrow's list is written, tonight's reminders aren't needed until the day ends.
const plannedUntil = () =>
  L.plannedNight(state, today) ? L.nextDayStart(new Date(), dayEnd()).getTime() : 0;

function dayBlock() {
  const options = Array.from({ length: L.LATEST_DAY_START + 1 }, (_, hour) => hour)
    .map((hour) => `<option value="${hour}"${hour === dayEnd() ? ' selected' : ''}>${hourLabel(hour)}</option>`)
    .join('');
  return `
    <section class="block" aria-labelledby="day-title">
      <h2 class="section-title" id="day-title">Your day</h2>
      <div class="settings">
        <div class="setting">
          <label for="day-end">Day ends at</label>
          <select id="day-end" class="setting-input">${options}</select>
        </div>
      </div>
      <p class="fine">Until then, it’s still the same day, so a list you write late at night counts for tonight. Pick a time around when you usually fall asleep. Times follow your phone’s clock.</p>
    </section>`;
}

function remindersBlock() {
  if (!R.available) return '';
  let body;
  if (isIOS && !isStandalone) {
    body =
      '<p class="quiet">Reminders only work from the Home Screen app. <button class="link" data-action="go" data-view="install">How to add it</button></p>';
  } else if (!R.supported) {
    body = '<p class="quiet">This browser can’t show notifications, so reminders aren’t available here.</p>';
  } else if (R.permission() === 'denied') {
    body = `<p class="quiet">Notifications are turned off for Ivy Lee. ${
      isIOS
        ? 'To get reminders, turn them on in Settings, then Notifications, then Ivy Lee.'
        : 'To get reminders, allow notifications for this site in your browser’s settings.'
    }</p>`;
  } else {
    body = reminderSettings(R.getSettings());
  }
  return `
    <section class="block" aria-labelledby="reminders-title">
      <h2 class="section-title" id="reminders-title">Reminders</h2>
      ${body}
    </section>`;
}

function reminderSettings(s) {
  const busy = reminderBusy ? ' disabled' : '';
  let status =
    '<p class="quiet">Get reminded about today’s top 3 until they’re done, and to plan tomorrow each evening until it’s written.</p>';
  if (s.on) {
    const day = s.taskTime
      ? `From ${formatTime(s.taskTime)}, you’ll get reminders about today’s top 3, every few hours at first and more often toward evening, until they’re done. `
      : '';
    const evening = s.repeat
      ? `At ${formatTime(s.time)}, they switch to planning tomorrow, then come ${repeatLabels[s.repeat].toLowerCase()} until it’s written or your day ends at ${dayEndText()}.`
      : `At ${formatTime(s.time)}, you’ll get one reminder to plan tomorrow, unless it’s already written.`;
    status = `<p>${day}${evening}</p>`;
  }
  const taskOptions = R.TASK_TIME_CHOICES.map(
    (time) => `<option value="${time}"${time === s.taskTime ? ' selected' : ''}>${time ? formatTime(time) : 'Off'}</option>`,
  ).join('');
  const repeatOptions = R.REPEAT_CHOICES.map(
    (minutes) => `<option value="${minutes}"${minutes === s.repeat ? ' selected' : ''}>${repeatLabels[minutes]}</option>`,
  ).join('');
  const actions = s.on
    ? `<div class="button-row">
        <button class="button" data-action="reminders-test"${busy}>Send a test</button>
        <button class="button" data-action="reminders-off"${busy}>Turn off</button>
      </div>`
    : `<div class="button-row">
        <button class="button primary" data-action="reminders-on"${busy}>Turn on reminders</button>
      </div>`;
  return `
    ${status}
    <div class="settings">
      <div class="setting">
        <label for="reminder-task-time">Today’s top 3, from</label>
        <select id="reminder-task-time" class="setting-input"${busy}>${taskOptions}</select>
      </div>
      <div class="setting">
        <label for="reminder-time">Plan tomorrow at</label>
        <input type="time" id="reminder-time" class="setting-input" value="${esc(s.time)}" required${busy}>
      </div>
      <div class="setting">
        <label for="reminder-repeat">Then</label>
        <select id="reminder-repeat" class="setting-input"${busy}>${repeatOptions}</select>
      </div>
    </div>
    ${actions}
    <p class="fine">To send reminders, a small server stores this device’s notification address, your reminder settings and time zone, and when you’re busy or done for the day. It never sees your tasks: your phone fills them into the notifications itself.</p>`;
}

// Runs a reminder change. `action` starts right away, inside the tap, because iPhone only
// asks for notification permission in direct response to one.
async function runReminder(action, success) {
  reminderBusy = true;
  const pending = action();
  render();
  try {
    await pending;
    showToast(success());
  } catch (error) {
    showToast(reminderProblem(error));
  } finally {
    reminderBusy = false;
    if (view === 'progress') render();
  }
}

function reminderProblem(error) {
  switch (error?.code) {
    case 'offline':
      return 'Couldn’t reach the reminder server. Check your connection and try again.';
    case 'denied':
      return 'Notifications are blocked, so reminders can’t be turned on.';
    case 'dismissed':
      return 'Reminders stay off until you allow notifications.';
    case 'lost':
      return 'Reminders were turned off on this device. Turn them on again.';
    case 'slow-down':
      return 'Wait half a minute before sending another test.';
    case 'push-failed':
      return 'The test didn’t go through. Try again in a minute.';
    default:
      console.error(error);
      return 'Reminders didn’t update. Try again in a minute.';
  }
}

function changeReminder(changes, message) {
  if (!R.getSettings().on) {
    R.update(changes); // only saved on this device until reminders are on
    return;
  }
  runReminder(() => R.update(changes), () => message);
}

function gameBlock() {
  const g = game();
  const stats = L.gameStats(state, today, dayEnd());
  const active = currentTheme(g.level);
  const themes = L.THEMES.map((theme) => {
    const locked = theme.level > g.level;
    const note = locked ? `Level ${theme.level}` : theme.id === active ? 'In use' : '';
    return `
      <button class="theme-option" data-action="theme" data-theme="${theme.id}" aria-pressed="${theme.id === active}"${locked ? ' disabled' : ''}>
        <span class="swatch swatch-${theme.id}" aria-hidden="true"></span>
        <span class="theme-name">${theme.name}</span>
        <span class="theme-note">${note}</span>
      </button>`;
  }).join('');
  return `
    <section class="block" aria-labelledby="level-title">
      <h2 class="section-title" id="level-title">Level ${g.level}</h2>
      <div class="level-bar big" role="progressbar" aria-label="XP toward level ${g.level + 1}"
        aria-valuemin="0" aria-valuemax="${g.next - g.start}" aria-valuenow="${g.xp - g.start}">
        <span style="width: ${levelPercent(g)}%"></span>
      </div>
      <p class="level-caption"><span>${g.xp - g.start} of ${g.next - g.start} XP</span><span>${g.next - g.xp} to level ${g.level + 1}</span></p>
      <dl class="stats">
        <div><dt>Days won in a row</dt><dd>${stats.winStreak}</dd></div>
        <div><dt>Days won, last 30 days</dt><dd>${stats.winsLast30}</dd></div>
        <div><dt>Bosses beaten</dt><dd>${stats.bosses}</dd></div>
        <div><dt>Total XP</dt><dd>${stats.xp}</dd></div>
      </dl>
      <h3 class="subsection-title">Themes</h3>
      <div class="themes">${themes}</div>
      <p class="fine">How XP works: #1 is worth 50, #2 30, #3 20 and the rest 10. Finishing before noon adds half again, and before 5pm a quarter. A boss (a task on its third day) is worth 50 more. Winning the day (#1–#3 done) adds 50, and writing tomorrow’s list adds 10.</p>
    </section>`;
}

// The service worker's copy of today's and tomorrow's lists, for reminders that name the task.
function mirrorData() {
  const lists = {};
  for (const date of [today, tomorrow()]) {
    const items = L.dayItems(state, date);
    if (items.length) lists[date] = items.map((t) => ({ text: t.text, done: t.doneThatDay }));
  }
  return { dayStartHour: dayEnd(), lists };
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
  R.syncStatus();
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

// Swiping a task in the rest of the list to the right marks it done, for things that got
// finished out of order. Vertical drags are left alone so the page still scrolls.
let swipe = null;
let swipedAt = 0;
const swipeThreshold = (row) => Math.min(140, row.offsetWidth * 0.35);

app.addEventListener('pointerdown', (event) => {
  const row = event.target.closest('.swipe-row');
  if (!row || event.button !== 0 || event.target.closest('.row-done')) return;
  swipe = { row, x: event.clientX, y: event.clientY, dx: 0, active: false, pointer: event.pointerId };
});

app.addEventListener('pointermove', (event) => {
  if (!swipe || event.pointerId !== swipe.pointer) return;
  const dx = event.clientX - swipe.x;
  const dy = event.clientY - swipe.y;
  if (!swipe.active) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
      swipe = null; // scrolling, not swiping
      return;
    }
    if (dx < 10 || dx < Math.abs(dy)) return;
    swipe.active = true;
    swipe.row.classList.add('swiping');
    swipe.row.setPointerCapture?.(event.pointerId);
  }
  swipe.dx = Math.max(0, dx);
  swipe.row.style.setProperty('--swipe', `${swipe.dx}px`);
  swipe.row.classList.toggle('will-complete', swipe.dx >= swipeThreshold(swipe.row));
});

function endSwipe(event) {
  if (!swipe || event.pointerId !== swipe.pointer) return;
  const { row, active, dx } = swipe;
  swipe = null;
  if (!active) return; // a tap, handled as a click
  swipedAt = Date.now(); // so the click that follows a swipe doesn't count as a tap
  row.classList.remove('swiping');
  if (event.type === 'pointerup' && dx >= swipeThreshold(row)) {
    complete(row.dataset.id, row);
  } else {
    row.style.removeProperty('--swipe');
    row.classList.remove('will-complete');
  }
}
app.addEventListener('pointerup', endSwipe);
app.addEventListener('pointercancel', endSwipe);

app.addEventListener('click', (event) => {
  // Tapping a task in the rest of the list shows its "Mark done" button.
  const toggle = event.target.closest('.row-toggle');
  if (toggle) {
    if (Date.now() - swipedAt < 400) return;
    const row = toggle.closest('.swipe-row');
    const opening = !row.classList.contains('open');
    for (const other of app.querySelectorAll('.swipe-row.open')) {
      other.classList.remove('open');
      other.querySelector('.row-toggle').setAttribute('aria-expanded', 'false');
    }
    row.classList.toggle('open', opening);
    toggle.setAttribute('aria-expanded', String(opening));
    return;
  }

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
    case 'install':
      installPrompt?.prompt();
      installPrompt?.userChoice.finally(() => {
        installPrompt = null;
        render();
      });
      break;
    case 'export':
      exportBackup();
      break;
    case 'import':
      importInput.click();
      break;
    case 'reminders-on': {
      const time = app.querySelector('#reminder-time')?.value || R.getSettings().time;
      const repeat = Number(app.querySelector('#reminder-repeat')?.value ?? R.getSettings().repeat);
      const taskTime = app.querySelector('#reminder-task-time')?.value ?? R.getSettings().taskTime;
      runReminder(
        () => R.turnOn(time, repeat, taskTime),
        () => `Reminders are on for ${formatTime(R.getSettings().time)}.`,
      );
      break;
    }
    case 'reminders-test':
      runReminder(() => R.sendTest(), () => 'Test sent. It should arrive in a few seconds.');
      break;
    case 'reminders-off':
      runReminder(() => R.turnOff(), () => 'Reminders are off.');
      break;
    case 'snooze': {
      const until = Number(el.dataset.until);
      R.snooze(until);
      render();
      showToast(`Reminders paused until ${clock(until)}.`);
      break;
    }
    case 'resume':
      R.snooze(0);
      render();
      showToast('Reminders are back on.');
      break;
    case 'theme':
      state.theme = el.dataset.theme;
      persist();
      render();
      break;
  }
});

let timeChange;
app.addEventListener('change', (event) => {
  const { id, value } = event.target;
  if (id === 'reminder-time') {
    // Wait for the picker to settle, so one change doesn't become several server calls.
    clearTimeout(timeChange);
    if (!value) return;
    timeChange = setTimeout(() => {
      if (value !== R.getSettings().time) {
        changeReminder({ time: value }, `Reminder time changed to ${formatTime(value)}.`);
      }
    }, 600);
  } else if (id === 'reminder-repeat') {
    const repeat = Number(value);
    changeReminder(
      { repeat },
      repeat ? `Reminders will repeat ${repeatLabels[repeat].toLowerCase()}.` : 'You’ll get one reminder each evening.',
    );
  } else if (id === 'reminder-task-time') {
    changeReminder(
      { taskTime: value },
      value ? `Reminders about today’s top 3 start at ${formatTime(value)}.` : 'No more reminders about today’s tasks.',
    );
  } else if (id === 'day-end') {
    setDayEnd(Number(value));
  }
});

function setDayEnd(hour) {
  state.dayStartHour = hour;
  persist();
  refreshDay();
  wasEvening = isEvening();
  render();
  showToast(`Your day now ends at ${dayEndText()}.`);
  // Repeats stop at the end of the day, so the reminder server needs the new time too.
  R.check()
    .then(() => R.syncStatus())
    .catch(() => {});
}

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
  if (today !== before || returning) R.syncStatus();
  if (returning) R.clearShown();
}
document.addEventListener('visibilitychange', () => checkClock({ returning: true }));
setInterval(checkClock, 60_000);

// ---------- Start ----------

R.init({ until: plannedUntil, topDone: topDoneUntil, dayEndHour: dayEnd });
refreshDay();
R.mirror(mirrorData());

// Tapping a reminder opens the app at ?view=plan.
const opened = new URLSearchParams(location.search).get('view');
if (opened) history.replaceState(null, '', location.pathname);
if (opened === 'plan' && state.welcomed) {
  view = 'plan';
  planDate = tomorrow();
}
render();

// Chrome and Edge (Android, desktop) offer an install prompt; show it as a button instead of
// their banner. iPhone has no such prompt, so it gets written steps instead.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  if (view === 'welcome' || view === 'today') render();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  if (view === 'welcome' || view === 'today') render();
});

if ('serviceWorker' in navigator) {
  // Updates. iPhone keeps a home-screen app paused instead of restarting it, so look for a
  // new version each time it comes back to the foreground. When one takes over, reload into
  // it, unless a list is being written; then it waits until the next time the app opens.
  const hadController = !!navigator.serviceWorker.controller;
  let updateReady = false;
  const reloadIfIdle = () => {
    if (updateReady && view !== 'plan') location.reload();
  };
  navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        reloadIfIdle();
        registration.update().catch(() => {});
      });
    })
    .catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // the first install, not an update
    updateReady = true;
    reloadIfIdle();
  });
  // A reminder tapped while the app is already open.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'open' || !state.welcomed) return;
    refreshDay();
    if (event.data.view === 'plan') {
      if (view !== 'plan' || planDate !== tomorrow()) go('plan', { date: tomorrow() });
    } else if (view !== 'today') {
      go('today');
    }
  });
}

if (R.available && R.supported) {
  R.clearShown();
  R.check()
    .then((turnedOff) => {
      if (turnedOff && view === 'progress') render();
      return R.syncStatus();
    })
    .catch(() => {});
}
