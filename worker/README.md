# Reminder server

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) that sends Ivy Lee's evening reminders as web push notifications. It fits comfortably in Cloudflare's free plan.

## What it stores

One row per device with reminders turned on:

- the device's push address and encryption keys
- the reminder time, time zone, how often it repeats, and when the person's day ends
- how long to stay quiet because tomorrow's list is already written

No tasks, names or email addresses.

## How it works

1. The app subscribes through the browser's Push API and sends the subscription, time and time zone to `POST /subscribe`.
2. Every 5 minutes a cron trigger finds the reminders that are due.
3. After the first reminder of the night, repeats (every 15, 30 or 60 minutes) follow until the app reports that tomorrow's list is written, or until the person's day ends (at most 6 hours). The one before the day ends is labeled the last.
4. Each message is encrypted for its device ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)) and signed with this server's VAPID key ([RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)). This uses only Web Crypto, with no dependencies.
5. When a push service reports a device as gone (404 or 410), the device is removed. It's also removed after three refused sends in a row.
6. A reminder more than two hours late, for example after an outage, is skipped rather than sent at the wrong time.

| Route | What it does |
| --- | --- |
| `GET /config` | The public key the app subscribes with |
| `POST /subscribe` | Saves or updates a device: `{ subscription, time, timeZone, repeatMinutes, dayEnd, skipUntil }` |
| `POST /planned` | `{ endpoint, skipUntil }`: no reminders until then; `0` stops skipping |
| `POST /unsubscribe` | `{ endpoint }` |
| `POST /test` | `{ endpoint }`: sends a test reminder now, at most once every 30 seconds |

Two checks apply to every `POST`:

- It must come from a site listed in `ALLOWED_ORIGINS`.
- Its push endpoint must belong to a known push service (Apple, Google, Mozilla or Microsoft).

## Files

| Path | What's in it |
| --- | --- |
| `src/index.js` | Routes, the cron job and input checks |
| `src/webpush.js` | Message encryption and VAPID signing |
| `src/schedule.js` | When each reminder is due: the next one in a time zone (across daylight saving changes), and tonight's repeats |
| `migrations/` | The database table |
| `scripts/make-vapid-key.mjs` | Makes the signing key |
| `test/` | Tests, including the RFC 8291 worked example. Run `npm test` from the repo root. |

## Setting up your own

From this folder:

```sh
npx wrangler login
npx wrangler d1 create ivylee-reminders            # put the printed database_id in wrangler.jsonc
npx wrangler d1 migrations apply ivylee-reminders --remote
npx wrangler deploy                                # prints the Worker's URL
node scripts/make-vapid-key.mjs | npx wrangler secret put VAPID_PRIVATE_KEY
```

Then:

1. Set `REMINDER_SERVER` in `js/config.js` to the Worker's URL.
2. Add your site's origin to `ALLOWED_ORIGINS` in `wrangler.jsonc`.
3. Deploy again.

The private key goes straight into Cloudflare's secret storage. Keep it out of files and the repo. If it's ever replaced, each device has to turn reminders on again.

## Running it locally

Create `worker/.dev.vars`. It's gitignored, and the key in it is for local use only:

```sh
VAPID_PRIVATE_KEY='<paste the output of: node scripts/make-vapid-key.mjs>'
ALLOWED_ORIGINS=http://localhost:8000,http://127.0.0.1:8000
```

```sh
npx wrangler d1 migrations apply ivylee-reminders --local
npx wrangler dev --test-scheduled   # serves http://127.0.0.1:8787; GET /__scheduled runs the cron job
```

When the app is opened from `localhost`, it uses the local server automatically.
