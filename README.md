# Followthrough

[![CI](https://github.com/akrishhb-wq/followthrough/actions/workflows/ci.yml/badge.svg)](https://github.com/akrishhb-wq/followthrough/actions/workflows/ci.yml)

Creators run paid daily challenges. Followers send proof each day. Everyone who finishes gets a fixed reward, paid from the creator's own share.

![Home page with an example challenge calendar](docs/images/home.png)

## Run it

You need Node 22 or later. There's no database to install and no keys to set.

```bash
npm install
npm run seed
npm run dev
```

Open http://localhost:3000 and sign in as `sam@example.com` (in a challenge) or `maya@example.com` (running one). In demo mode the code shows on screen and no money moves. The people and photos in the seed are made up.

## How it works

1. A creator picks a template, up to three daily tasks, a price and a finisher reward. Publishing locks everything but the words, and those lock once someone joins or starts to. A finished challenge can be copied into a new one.
2. Followers pay through Stripe Checkout, or join free challenges for points.
3. Each day they take a photo in the app showing two code words that are new for each person and day, or write a short note.
4. Claude checks the proof. It can approve, but it can't reject. Anything unclear goes to three participants outside the person's friend group, or to the creator.
5. If today's proof isn't in by 6 pm where they are, they get one reminder email. They can stop these from the email without signing in.
6. They also get an email when proof is rejected, an appeal is decided or their result is final. Each one says why and what they can do next.
7. One miss in every seven days is fine.
8. After a 72 hour review, cash back goes to the finisher's card and the rest goes to the creator.
9. Appeals go to the platform, never the creator, because the creator pays the reward.
10. Anyone can download their own data from the Today page, as a zip with their photos.
11. Creators can download a CSV of the people in a challenge, with days done and rewards but no emails.
12. A creator can limit the places. An open checkout keeps one for 35 minutes, and a payment that lands after the last place went is refunded in full.
13. Anyone too late for a challenge, or who finds it full, can ask to hear about the next one. They get one email when the creator runs it again. The creator sees how many asked, not who.
14. A shared challenge link shows a picture of its calendar, and open challenges are listed in the sitemap.
15. Anyone can delete their account from the Today page. Places that haven't started are refunded, and only payment records stay, without a name or email. If a paid challenge has started, its result has to be final first.
16. It can be added to a phone's home screen, where it opens on today's proof.

| Creator dashboard | On a phone |
| --- | --- |
| ![Creator dashboard with check ins, drop off day and money](docs/images/dashboard.png) | <img src="docs/images/phone.png" alt="A participant's challenge calendar" width="260"> |

## Why it isn't a money pool

If people who drop out pay the people who finish, it looks like betting in Australia and the UK. So the code makes that impossible to express:

- `split()` in [`src/lib/money.ts`](src/lib/money.ts) takes one person's payment and whether they finished. It has no way to receive a total or anyone else's result.
- Cash back can't be more than the creator's share of that same payment, or $100. A database constraint enforces the first limit too.
- Cash back is fixed at publishing, and the wording of any other reward locks once someone joins. There are no draws, and rank never affects a reward.

## Where things are

| Path | What's there |
| --- | --- |
| `src/lib` | Rules with no side effects: grace days, points, money, time zones, screening |
| `src/server` | Sign in, challenges, proof, emails, appeals, settlement, downloads, account deletion, Stripe and Claude |
| `src/app` | Pages, server actions and API routes (Next.js) |
| `drizzle` | Database migrations |
| `tests` | Unit, server and browser tests |

Money movements are written to a ledger first and carried out second, each with a fixed key. A crash or a repeated webhook can't lose one or pay it twice. Result emails are queued the same way.

## Checks

```bash
npm run check   # lint, types, tests, production build
npm run e2e     # browser tests, after a build
```

Set `TEST_DATABASE_URL` to an empty, migrated Postgres database to include the test that runs against a real server. It clears that database.

## Going live

Payments are off until you turn them on. [docs/LAUNCH.md](docs/LAUNCH.md) has the steps, starting with legal advice.

## Known limits

- A website can't read Apple Health or Google Health Connect. People photograph their watch or tracker instead.
- The camera has no upload button, but someone technical could still send a file directly. Code words, reused photo matching and review by people are what catch that.
- The topic filter catches obvious wording, not every way of saying something. Look at new challenges yourself during a pilot.
- Every page passes automatic accessibility checks, and proof can be sent with only a keyboard. Nobody has tried it with a real screen reader yet.
- Stripe and Claude calls haven't been run against live accounts yet. Test both before launch.
