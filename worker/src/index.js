// The Ivy Lee reminder server. It stores where and when to send each evening reminder, and a
// cron trigger sends the ones that are due. It never sees anyone's tasks: only a push address,
// a time, a time zone and, when someone has already planned tonight, how long to stay quiet.

import {
  TOO_LATE_MS,
  afterDue,
  isValidTime,
  isValidTimeZone,
  nextReminder,
  nextTaskReminder,
  taskPhase,
} from './schedule.js';
import { b64urlDecode, importVapidKey, sendPush } from './webpush.js';

// The push services browsers use. Subscriptions pointing anywhere else are refused.
const PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];
const MAX_SUBSCRIPTIONS = 5000;
const MAX_BODY_BYTES = 4096;
const SENDS_PER_RUN = 20; // the free plan allows 50 outgoing requests per run
const MAX_SKIP_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 3;
const TEST_COOLDOWN_MS = 30 * 1000;
const REPEAT_CHOICES = [0, 15, 30, 60]; // minutes; 0 means just once
const DEFAULT_DAY_END = 4;
const LATEST_DAY_END = 6;

const MESSAGES = {
  first: {
    title: 'Plan tomorrow',
    body: 'Write down the most important things to do tomorrow, in order. Three is a full day.',
    view: 'plan',
  },
  repeat: {
    title: 'Tomorrow’s list isn’t written yet',
    body: 'Write it now and these reminders stop for tonight.',
    view: 'plan',
  },
  last: {
    title: 'Last reminder tonight',
    body: 'Tomorrow’s list still isn’t written. Write it before your day ends.',
    view: 'plan',
  },
  test: {
    title: 'Test reminder',
    body: 'Reminders are working. You’ll get one each evening at the time you chose.',
    view: 'plan',
  },
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    let response;
    try {
      response = await handle(request, env, cors);
    } catch (error) {
      if (error instanceof HttpError) {
        response = json({ error: error.message }, error.status);
      } else {
        console.error('Request failed:', error);
        response = json({ error: 'server-error' }, 500);
      }
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    response.headers.set('Vary', 'Origin');
    return response;
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendDue(env, Date.now()));
  },
};

async function handle(request, env, cors) {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET') {
    if (pathname === '/') return new Response('Ivy Lee reminder server. See github.com/asood8/ivylee\n');
    if (pathname === '/config') return json({ publicKey: (await vapidKey(env)).publicKey });
    throw new HttpError(404, 'not-found');
  }
  if (request.method !== 'POST') throw new HttpError(405, 'method-not-allowed');
  if (!cors['Access-Control-Allow-Origin']) throw new HttpError(403, 'origin-not-allowed');

  const body = await readJson(request);
  const now = Date.now();
  switch (pathname) {
    case '/subscribe':
      return subscribe(env, body, now);
    case '/planned':
      return planned(env, body, now);
    case '/unsubscribe':
      return unsubscribe(env, body);
    case '/test':
      return test(env, body, now);
    default:
      throw new HttpError(404, 'not-found');
  }
}

// ---------- Routes ----------

// Saves a subscription, or updates its time and time zone. Safe to call again.
async function subscribe(env, body, now) {
  const subscription = body.subscription ?? {};
  const endpoint = checkEndpoint(subscription.endpoint, env);
  const p256dh = checkKey(subscription.keys?.p256dh, 65);
  const auth = checkKey(subscription.keys?.auth, 16);
  if (!isValidTime(body.time)) throw new HttpError(400, 'bad-time');
  if (!isValidTimeZone(body.timeZone)) throw new HttpError(400, 'bad-time-zone');
  const repeat = body.repeatMinutes ?? 0;
  if (!REPEAT_CHOICES.includes(repeat)) throw new HttpError(400, 'bad-repeat');
  const dayEnd = body.dayEnd ?? DEFAULT_DAY_END;
  if (!Number.isInteger(dayEnd) || dayEnd < 0 || dayEnd > LATEST_DAY_END) throw new HttpError(400, 'bad-day-end');
  const taskTime = body.taskTime ?? '';
  if (taskTime !== '' && !isValidTime(taskTime)) throw new HttpError(400, 'bad-task-time');
  const skipUntil = checkSkip(body.skipUntil, now);
  const taskQuiet = checkSkip(body.taskQuietUntil, now);
  const id = await idFor(endpoint);

  const known = await env.DB.prepare('SELECT 1 FROM subscriptions WHERE id = ?').bind(id).first();
  if (!known) {
    const { count } = await env.DB.prepare('SELECT COUNT(*) AS count FROM subscriptions').first();
    if (count >= MAX_SUBSCRIPTIONS) throw new HttpError(503, 'full');
  }

  // A settings change in the middle of tonight's repeats keeps them going, unless the
  // reminder time itself changed.
  const nextAt = nextReminder(body.time, body.timeZone, now);
  const taskNext = nextTaskReminder(
    { time: body.time, time_zone: body.timeZone, task_time: taskTime, task_quiet_until: taskQuiet },
    now,
  );
  await env.DB.prepare(
    `INSERT INTO subscriptions
       (id, endpoint, p256dh, auth, time, time_zone, next_at, skip_until, created_at, repeat_minutes, day_end,
        task_time, task_quiet_until, task_next_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT (id) DO UPDATE SET
       p256dh = excluded.p256dh, auth = excluded.auth, time = excluded.time,
       time_zone = excluded.time_zone, skip_until = excluded.skip_until, failures = 0,
       repeat_minutes = excluded.repeat_minutes, day_end = excluded.day_end,
       task_time = excluded.task_time, task_quiet_until = excluded.task_quiet_until,
       task_next_at = excluded.task_next_at,
       next_at = CASE WHEN night_end > ?9 AND time = excluded.time THEN next_at ELSE excluded.next_at END,
       night_end = CASE WHEN night_end > ?9 AND time = excluded.time THEN night_end ELSE 0 END`,
  )
    .bind(id, endpoint, p256dh, auth, body.time, body.timeZone, nextAt, skipUntil, now, repeat, dayEnd, taskTime, taskQuiet, taskNext)
    .run();
  return json({ ok: true, nextAt, taskNextAt: taskNext });
}

// What the app knows that the server doesn't. `skipUntil`: tomorrow's list is written, so no
// evening reminders until then. `taskQuietUntil`: busy, or today's top 3 are done, so no task
// reminders until then. Either can be left out; 0 clears it.
async function planned(env, body, now) {
  const id = await idFor(checkEndpoint(body.endpoint, env));
  const row = await env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'not-subscribed');
  const skipUntil = body.skipUntil === undefined ? row.skip_until : checkSkip(body.skipUntil, now);
  const taskQuiet =
    body.taskQuietUntil === undefined ? row.task_quiet_until : checkSkip(body.taskQuietUntil, now);
  const taskNext = nextTaskReminder({ ...row, task_quiet_until: taskQuiet }, now);
  await env.DB.prepare(
    'UPDATE subscriptions SET skip_until = ?, task_quiet_until = ?, task_next_at = ? WHERE id = ?',
  )
    .bind(skipUntil, taskQuiet, taskNext, id)
    .run();
  return json({ ok: true, taskNextAt: taskNext });
}

async function unsubscribe(env, body) {
  const id = await idFor(checkEndpoint(body.endpoint, env));
  await env.DB.prepare('DELETE FROM subscriptions WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

async function test(env, body, now) {
  const id = await idFor(checkEndpoint(body.endpoint, env));
  const row = await env.DB.prepare('SELECT * FROM subscriptions WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'not-subscribed');
  if (now - row.last_test < TEST_COOLDOWN_MS) throw new HttpError(429, 'slow-down');
  await env.DB.prepare('UPDATE subscriptions SET last_test = ? WHERE id = ?').bind(now, id).run();

  const result = await deliver(row, MESSAGES.test, env);
  if (result === 'gone') {
    await env.DB.prepare('DELETE FROM subscriptions WHERE id = ?').bind(id).run();
    throw new HttpError(404, 'not-subscribed');
  }
  if (result !== 'sent') throw new HttpError(502, 'push-failed');
  return json({ ok: true });
}

// ---------- Sending ----------

// Runs every few minutes: sends the reminders that are due and schedules each one's next.
export async function sendDue(env, now) {
  if (!env.VAPID_PRIVATE_KEY) {
    console.error('VAPID_PRIVATE_KEY is not set, so no reminders can be sent.');
    return;
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM subscriptions
     WHERE next_at <= ?1 OR (task_next_at > 0 AND task_next_at <= ?1)
     ORDER BY MIN(next_at, CASE WHEN task_next_at > 0 THEN task_next_at ELSE next_at END)
     LIMIT ?2`,
  )
    .bind(now, SENDS_PER_RUN)
    .all();
  if (!results.length) return;

  const outcomes = await Promise.all(results.map((row) => sendForRow(row, env, now)));
  const counts = {};
  const statements = outcomes.map(({ row, sent, update }) => {
    for (const result of sent) counts[result] = (counts[result] ?? 0) + 1;
    let failures = row.failures + sent.filter((r) => r === 'failed').length;
    if (sent.includes('sent')) failures = 0;
    if (sent.includes('gone') || failures >= MAX_FAILURES) {
      return env.DB.prepare('DELETE FROM subscriptions WHERE id = ?').bind(row.id);
    }
    return env.DB.prepare(
      'UPDATE subscriptions SET next_at = ?, night_end = ?, task_next_at = ?, failures = ? WHERE id = ?',
    ).bind(update.next_at, update.night_end, update.task_next_at, failures, row.id);
  });
  await env.DB.batch(statements);
  console.log('Reminders:', JSON.stringify(counts));
}

// One device's due reminders: the evening "plan tomorrow" ones, and the daytime ones about
// today's tasks. The daytime message only says how pressing it is; the phone fills in the
// task from its own copy of the list, so the task never comes through here.
async function sendForRow(row, env, now) {
  const update = { next_at: row.next_at, night_end: row.night_end, task_next_at: row.task_next_at };
  const sent = [];
  try {
    if (row.next_at <= now) {
      const plan = afterDue(row, now);
      update.next_at = plan.nextAt;
      update.night_end = plan.nightEnd;
      // An undelivered repeat is pointless once the next one is due.
      const ttl = row.repeat_minutes ? row.repeat_minutes * 60 : 4 * 3600;
      sent.push(plan.message ? await deliver(row, MESSAGES[plan.message], env, ttl) : 'skipped');
    }
    if (row.task_next_at > 0 && row.task_next_at <= now) {
      update.task_next_at = nextTaskReminder(row, now);
      const wanted = row.task_time && row.task_quiet_until <= now && now - row.task_next_at <= TOO_LATE_MS;
      if (wanted) {
        const phase = taskPhase(row, now);
        const ttl = [0, 3 * 3600, 3600, 1800][phase];
        sent.push(await deliver(row, { kind: 'task', phase, view: 'today' }, env, ttl));
      } else {
        sent.push('skipped');
      }
    }
  } catch (error) {
    console.error('Could not schedule a device:', error);
    sent.push('gone');
  }
  return { row, sent, update };
}

// 'sent', 'gone' (the device unsubscribed), 'failed' (refused) or 'error' (try again next time).
async function deliver(row, message, env, ttl) {
  const host = new URL(row.endpoint).hostname;
  let response;
  try {
    response = await sendPush(row, JSON.stringify(message), await vapidKey(env), env.VAPID_SUBJECT, { ttl });
  } catch (error) {
    console.error(`Push to ${host} failed:`, error);
    return 'error';
  }
  if (response.ok) return 'sent';
  const detail = await response.text().catch(() => '');
  console.warn(`Push to ${host} refused: ${response.status} ${detail.slice(0, 200)}`);
  if (response.status === 404 || response.status === 410) return 'gone';
  if (response.status === 429 || response.status >= 500) return 'error';
  return 'failed';
}

let vapidCache = null;
async function vapidKey(env) {
  if (!env.VAPID_PRIVATE_KEY) throw new HttpError(503, 'not-configured');
  if (vapidCache?.source !== env.VAPID_PRIVATE_KEY) {
    vapidCache = { source: env.VAPID_PRIVATE_KEY, key: await importVapidKey(env.VAPID_PRIVATE_KEY) };
  }
  return vapidCache.key;
}

// ---------- Checks and helpers ----------

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'too-large');
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object') return data;
  } catch {
    // handled below
  }
  throw new HttpError(400, 'bad-json');
}

function checkEndpoint(endpoint, env) {
  let url = null;
  try {
    if (typeof endpoint === 'string' && endpoint.length <= 1024) url = new URL(endpoint);
  } catch {
    // handled below
  }
  // EXTRA_PUSH_ORIGINS is only for local testing against a fake push service.
  const extra = (env.EXTRA_PUSH_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  const known = url?.protocol === 'https:' && PUSH_HOSTS.some((host) => host.test(url.hostname));
  if (!url || !(known || extra.includes(url.origin))) throw new HttpError(400, 'bad-endpoint');
  return endpoint;
}

function checkKey(value, length) {
  try {
    if (typeof value === 'string' && value.length < 200 && b64urlDecode(value).length === length) return value;
  } catch {
    // handled below
  }
  throw new HttpError(400, 'bad-keys');
}

function checkSkip(value, now) {
  if (value === undefined || value === null) return 0;
  if (!Number.isSafeInteger(value) || value < 0 || value > now + MAX_SKIP_MS) {
    throw new HttpError(400, 'bad-skip');
  }
  return value;
}

async function idFor(endpoint) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
