// Evening reminders. The phone's push service delivers them; the small server in worker/
// decides when. Settings are kept apart from the lists, so a backup restored on another
// device doesn't bring this device's push address with it.
import { REMINDER_SERVER } from './config.js';

const KEY = 'ivylee:reminders';
export const REPEAT_CHOICES = [15, 30, 60, 0]; // minutes; 0 means just once
// When reminders about today's tasks start; '' means off.
export const TASK_TIME_CHOICES = ['', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00'];
const DEFAULTS = {
  on: false,
  time: '21:00',
  repeat: 30,
  taskTime: '09:00',
  snoozeUntil: 0,
  endpoint: null,
  sentSkipUntil: 0,
  sentTaskQuiet: 0,
  sentConfig: null,
};
const MIRROR_CACHE = 'ivylee-data';
const MIRROR_URL = './__tasks.json';

export const available = !!REMINDER_SERVER;
export const supported =
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let settings = read();
let plannedUntil = () => 0;
let topDoneUntil = () => 0;
let dayEnd = () => 4;

export class ReminderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// `until()` returns when tonight ends if tomorrow's list is written, else 0.
// `topDone()` returns when today ends if today's top 3 are done, else 0.
// `dayEndHour()` returns the hour the person's day ends, which is when repeats stop.
export function init({ until, topDone, dayEndHour }) {
  plannedUntil = until;
  topDoneUntil = topDone;
  dayEnd = dayEndHour;
}

export const getSettings = () => ({ ...settings });
export const permission = () => (supported ? Notification.permission : 'unsupported');

function read() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    // Start over with the defaults.
  }
  const merged = { ...DEFAULTS, ...saved };
  if (!REPEAT_CHOICES.includes(merged.repeat)) merged.repeat = DEFAULTS.repeat;
  if (!TASK_TIME_CHOICES.includes(merged.taskTime)) merged.taskTime = DEFAULTS.taskTime;
  return merged;
}

function write() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not saved; reminders still work until the app is closed.
  }
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// Everything the server schedules by. When any of it changes, the server needs an update.
const configKey = () =>
  JSON.stringify([settings.time, settings.repeat, settings.taskTime, dayEnd(), timeZone()]);
// No task reminders while busy, or once today's top 3 are done.
const taskQuiet = () => Math.max(settings.snoozeUntil > Date.now() ? settings.snoozeUntil : 0, topDoneUntil());
const live = (until) => (until > Date.now() ? until : 0);

async function call(path, body) {
  let response;
  try {
    response = await fetch(
      `${REMINDER_SERVER}${path}`,
      body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : undefined,
    );
  } catch {
    throw new ReminderError('offline');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ReminderError(data.error ?? `http-${response.status}`);
  return data;
}

function keyBytes(base64url) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function usesKey(subscription, publicKey) {
  const current = subscription.options?.applicationServerKey;
  if (!current) return true;
  const a = new Uint8Array(current);
  const b = keyBytes(publicKey);
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

async function currentSubscription() {
  if (!supported) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

async function register(subscription) {
  const skip = plannedUntil();
  const quiet = taskQuiet();
  const config = configKey();
  await call('/subscribe', {
    subscription: subscription.toJSON(),
    time: settings.time,
    timeZone: timeZone(),
    repeatMinutes: settings.repeat,
    dayEnd: dayEnd(),
    taskTime: settings.taskTime,
    skipUntil: skip,
    taskQuietUntil: quiet,
  });
  settings.endpoint = subscription.endpoint;
  settings.sentSkipUntil = skip;
  settings.sentTaskQuiet = quiet;
  settings.sentConfig = config;
}

function markOff() {
  settings.on = false;
  settings.endpoint = null;
  settings.sentSkipUntil = 0;
  settings.sentTaskQuiet = 0;
  settings.sentConfig = null;
  write();
}

// Call this straight from a tap, with no waiting before it: iPhone only asks for
// permission in direct response to a tap.
export async function turnOn(time, repeat, taskTime) {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') throw new ReminderError(answer === 'denied' ? 'denied' : 'dismissed');

  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await call('/config');
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !usesKey(subscription, publicKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });

  settings.time = time;
  settings.repeat = repeat;
  settings.taskTime = taskTime;
  await register(subscription);
  settings.on = true;
  write();
}

// Changes the time or how often it repeats. With reminders off, it's only saved here.
export async function update(changes) {
  const before = { ...settings };
  Object.assign(settings, changes);
  if (!settings.on) {
    write();
    return;
  }
  try {
    const subscription = await currentSubscription();
    if (!subscription) {
      markOff();
      throw new ReminderError('lost');
    }
    await register(subscription);
    write();
  } catch (error) {
    if (error.code !== 'lost') settings = before;
    throw error;
  }
}

export async function turnOff() {
  const subscription = await currentSubscription();
  if (subscription) {
    // If the server can't be reached, it finds out on the next send and removes the device.
    await call('/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  }
  markOff();
}

export async function sendTest() {
  const subscription = await currentSubscription();
  if (!subscription) {
    markOff();
    throw new ReminderError('lost');
  }
  try {
    await call('/test', { endpoint: subscription.endpoint });
  } catch (error) {
    if (error.code !== 'not-subscribed') throw error;
    // The server dropped this device (for example after failed sends). Sign it up again.
    await register(subscription);
    write();
    await call('/test', { endpoint: subscription.endpoint });
  }
}

// Tells the server what only the app knows: whether tomorrow's list is written (no more
// evening reminders tonight), and whether today's top 3 are done or you're busy (no task
// reminders until then). Only sends something when that changed. Failures retry next time.
let syncing = null;
let syncAgain = false;
export function syncStatus() {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = sendStatus().finally(() => {
    syncing = null;
    if (syncAgain) {
      syncAgain = false;
      syncStatus();
    }
  });
  return syncing;
}

async function sendStatus() {
  if (!settings.on) return;
  const skip = plannedUntil();
  const quiet = taskQuiet();
  if (skip === live(settings.sentSkipUntil) && quiet === live(settings.sentTaskQuiet)) return;
  try {
    await call('/planned', { endpoint: settings.endpoint, skipUntil: skip, taskQuietUntil: quiet });
    settings.sentSkipUntil = skip;
    settings.sentTaskQuiet = quiet;
    write();
  } catch (error) {
    if (error.code !== 'not-subscribed') return;
    const subscription = await currentSubscription();
    if (!subscription) return markOff();
    await register(subscription).then(write, () => {});
  }
}

// Busy: no task reminders until `until` (0 to start them again). One comes right when it ends.
export function snooze(until) {
  settings.snoozeUntil = until;
  write();
  return syncStatus();
}

// A copy of today's and tomorrow's lists for the service worker, which can't read the app's
// storage. It's how a reminder shows the actual task without the server ever seeing it.
export async function mirror(data) {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(MIRROR_CACHE);
    await cache.put(MIRROR_URL, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    // Reminders fall back to a general message.
  }
}

// Reminders can stop outside the app: notifications turned off in Settings, or the push
// service replacing the subscription. Also brings the server up to date after a change of
// time zone or day end. Returns true if reminders were found to be off.
export async function check() {
  if (!settings.on || !supported) return false;
  const subscription = await currentSubscription();
  if (!subscription || Notification.permission !== 'granted') {
    markOff();
    return true;
  }
  if (subscription.endpoint !== settings.endpoint || settings.sentConfig !== configKey()) {
    await register(subscription).then(write, () => {});
  }
  return false;
}

// Clears reminders still showing on the lock screen, once the app is open.
export async function clearShown() {
  if (!supported) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    for (const notification of await registration.getNotifications()) notification.close();
  } catch {
    // Not supported here; they clear when tapped.
  }
}
