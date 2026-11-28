// Where the reminder server (worker/) runs. Running the app from localhost uses a local copy
// started with `npx wrangler dev`. Set it to '' to hide reminders, for example in a fork that
// doesn't have its own server yet.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);

export const REMINDER_SERVER = local ? 'http://127.0.0.1:8787' : 'https://ivylee-reminders.asood.workers.dev';
