# ivylee

A personal productivity app built on the Ivy Lee method: every evening, pick the six most important things to do tomorrow, then work through them one at a time.

**Try it:** [asood8.github.io/ivylee](https://asood8.github.io/ivylee/). On iPhone, open it in Safari and add it to your Home Screen: tap **Share** (in the three-dot menu on iOS 26), then **Add to Home Screen**. The app walks you through it, and reminders only work once it's added.

> **Status:** early version. Planning, the focus screen, streaks, progress and evening reminders work.

## The Ivy Lee method

In 1918, Charles M. Schwab, president of Bethlehem Steel, asked productivity consultant Ivy Lee how his company could get more done. Lee taught Schwab's executives a simple daily routine. After three months, Schwab sent Lee a check for $25,000.

The routine:

1. At the end of each workday, write down the six most important things you need to do tomorrow. No more than six.
2. Rank them in order of importance.
3. The next morning, work on the first task until it's done before moving on to the second.
4. Work through the rest of the list the same way. At the end of the day, move anything unfinished to a new list of six for the following day.
5. Repeat every working day.

Why it works:

- **Six is a hard limit**, which forces you to decide what actually matters.
- **Planning the night before** means you start the day knowing exactly what to do first.
- **One task at a time** avoids the cost of switching back and forth.
- **It's simple**, so it's easy to keep doing.

## What the app does

ivylee is a web app you add to your phone's home screen, built to turn the method into a daily habit. It's designed to still be worth opening months from now, not just in the first few weeks.

What works now:

- **Three is a full day.** The planner shows three slots. Bonus tasks, up to six in all, are there only if there's really time, and they're shown apart from the top 3. Move tasks up or down to rank them.
- **Leftovers don't pile up.** Tomorrow's list starts with today's top 3 unfinished tasks. Other leftovers are offered to add back, and the rest go to Later.
- **Later.** A list of things to do someday, not necessarily tomorrow, like Google Tasks. Pull them into a day's list when you plan, or check them off directly.
- **Repeating tasks.** Studying for a test all week? Tap "Repeat daily" under a task and pick its last day. It comes back on every day's list through that day, and each day you mark it done counts on its own. Done with it early? "Done for good" finishes it and stops it from coming back.
- **Focus screen.** Your current task is shown big, with its rank. The rest of the list sits underneath.
- **Satisfying check-offs.** Finishing a task crosses it out and rolls the number to the next one. Finishing #1 gets its own message. Mis-tapped? Undo.
- **Out of order is fine.** Did #4 before #2? Swipe it right in the list, or tap it, to mark it done.
- **Automatic carry-over.** If you skip a night, yesterday's top 3 unfinished tasks become today's list, and the rest go to Later.
- **A forgiving streak.** The streak counts the nights you wrote the next day's list, which is always in your control. Two streak freezes a month cover forgotten nights, so one slip doesn't reset months of progress.
- **Progress heatmap.** One square per day for the last 15 weeks, like GitHub's contribution graph.
- **A game you can win every day.**
  - Finished tasks earn XP: more for #1, and more for finishing early.
  - Finishing #1–#3 wins the day, and wins build a streak. Finishing your whole list earns a bonus too, so a short list you finish beats a long one you don't.
  - A task stuck on the list for three days becomes a boss, worth extra.
  - Leveling up unlocks color themes. Levels never go down.
- **Reminders about today's top 3.** They start at a time you pick, come every few hours at first, and come more often toward evening, until #1–#3 are done. Busy? Pause them for an hour, for three hours, or until evening.
- **Evening reminders that don't let you forget.** A notification at the time you choose, then every 15 minutes, 30 minutes or hour until tomorrow's list is written. They stop the moment you save it. Tapping one opens tomorrow's list.
- **A look back when you plan.** Writing tomorrow's list starts with how today went. If you've been finishing fewer than three tasks a day, it suggests keeping the top 3 to what matters most.
- **Works offline,** and your lists never leave your device. Export a backup file any time.

The day ends at 4am by default, so planning after midnight still counts as tonight. Night owls can move it anywhere from midnight to 6am. Times follow your phone's clock and time zone.

Reminders on iPhone need iOS 16.4 or later, and only work from the home-screen app. They're sent by a [small server](worker/) that stores only where and when to send them, never your tasks. Reminders about a task show its name, but your phone fills that in itself from its own copy of the list.

Coming next:

- **Weekly fresh start and challenges.** Every Monday brings a new small challenge, like "Finish #1 before noon three times", so a bad week ends instead of hanging over you.
- **Weekly summary.** For example: "Finished #1 on 6 of 7 days."

## Design principles

- **Six is a limit, not a target.** Planning more than you can do makes the next day feel behind before it starts, so the app plans for three.
- **Don't punish missed days.** Missing one day barely affects a habit. Quitting after a missed day does.
- **Reminders that stop when you act.** Reminders keep coming until the thing is done (today's top 3, or tomorrow's list), then stop. Nothing nags about what you've already done.
- **No guilt trips.** Encouragement, not shame. Levels never go down, and days without a list don't break the win streak.
- **Points for real work only.** XP comes from finishing tasks, weighted toward what matters most and toward finishing early. Opening the app earns nothing, and padding the list with small tasks doesn't win the day.

## Roadmap

- [x] Choose platform: a home-screen web app, hosted on GitHub Pages
- [x] Planning screen
- [x] Focus screen
- [x] Check-off celebration
- [x] Planning streak with freezes, and progress heatmap
- [x] Stuck task warnings
- [x] Evening reminders (web push, sent from a small Cloudflare Worker)
- [x] A day end you can set, and repeat reminders
- [x] Reminders about today's top 3, with pausing
- [x] XP, levels, winning the day, bosses and unlockable themes
- [x] A look back at today when planning tomorrow
- [x] Three-task days with bonus tasks, leftovers that don't pile up, and a Later list
- [x] Repeating tasks with a last day, and finishing them early
- [ ] Weekly fresh start, challenges and summary

## Running it locally

No build step: it's plain HTML, CSS and JavaScript.

```sh
python -m http.server 8000   # then open http://localhost:8000
npm test                     # runs all the tests (Node 20+)
```

To try reminders locally, also run the reminder server. [`worker/README.md`](worker/README.md) explains how.

| Path | What's in it |
| --- | --- |
| `index.html`, `css/styles.css` | The page and its styles |
| `js/logic.js` | The rules: lists, carry-over, streaks, stats. No DOM, so it's easy to test. |
| `js/store.js` | Saving to the device |
| `js/app.js` | Screens and interactions |
| `js/reminders.js`, `js/config.js` | Turning reminders on and off, and where the reminder server is |
| `sw.js`, `manifest.webmanifest` | What makes it installable, work offline and show reminders |
| `worker/` | The reminder server, a Cloudflare Worker |
| `tests/` | Tests for `logic.js` (the server's tests are in `worker/test/`) |

The typeface is [Archivo](https://github.com/Omnibus-Type/Archivo), included under the SIL Open Font License (`fonts/OFL.txt`).

## Further reading

- [The Ivy Lee Method](https://jamesclear.com/ivy-lee) by James Clear

## License

[MIT](LICENSE)
