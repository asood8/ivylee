// Evening reminders. The phone's push service delivers them; the small server in worker/
// decides when. Settings are kept apart from the lists, so a backup restored on another
// device doesn't bring this device's push address with it.
import { REMINDER_SERVER } from './config.js';

const KEY = 'ivylee:reminders';
const DEFAULTS = { on: false, time: '21:00', skipIfPlanned: true, endpoint: null, sentSkipUntil: 0 };

export const available = !!REMINDER_SERVER;
export const supported =
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let settings = read();
let plannedUntil = () => 0;

export class ReminderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// `until()` returns when tonight's planning window ends if tomorrow's list is written, else 0.
export function init({ until }) {
  plannedUntil = until;
}

export const getSettings = () => ({ ...settings });
export const permission = () => (supported ? Notification.permission : 'unsupported');

function read() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

function write() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Not saved; reminders still work until the app is closed.
  }
}

const skipUntil = () => (settings.skipIfPlanned ? plannedUntil() : 0);
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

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

async function register(subscription, skip) {
  await call('/subscribe', {
    subscription: subscription.toJSON(),
    time: settings.time,
    timeZone: timeZone(),
    skipUntil: skip,
  });
  settings.endpoint = subscription.endpoint;
  settings.sentSkipUntil = skip;
}

function markOff() {
  settings.on = false;
  settings.endpoint = null;
  settings.sentSkipUntil = 0;
  write();
}

// Call this straight from a tap, with no waiting before it: iPhone only asks for
// permission in direct response to a tap.
export async function turnOn(time, skipIfPlanned) {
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
  settings.skipIfPlanned = skipIfPlanned;
  await register(subscription, skipUntil());
  settings.on = true;
  write();
}

// Changes the time or the skip setting. With reminders off, it's only saved here.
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
    await register(subscription, skipUntil());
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
    await register(subscription, skipUntil());
    write();
    await call('/test', { endpoint: subscription.endpoint });
  }
}

// Tells the server whether tomorrow's list is written, so it can skip tonight's reminder.
// Only sends something when the answer changed. Failures are retried next time.
export async function syncPlanned() {
  if (!settings.on) return;
  const want = skipUntil();
  const sent = settings.sentSkipUntil > Date.now() ? settings.sentSkipUntil : 0;
  if (want === sent) return;
  try {
    await call('/planned', { endpoint: settings.endpoint, skipUntil: want });
    settings.sentSkipUntil = want;
    write();
  } catch (error) {
    if (error.code !== 'not-subscribed') return;
    const subscription = await currentSubscription();
    if (!subscription) return markOff();
    await register(subscription, want).then(write, () => {});
  }
}

// Reminders can stop outside the app: notifications turned off in Settings, or the push
// service replacing the subscription. Returns true if reminders were found to be off.
export async function check() {
  if (!settings.on || !supported) return false;
  const subscription = await currentSubscription();
  if (!subscription || Notification.permission !== 'granted') {
    markOff();
    return true;
  }
  if (subscription.endpoint !== settings.endpoint) {
    await register(subscription, skipUntil()).then(write, () => {});
  }
  return false;
}
