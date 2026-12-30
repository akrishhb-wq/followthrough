# Launch steps

## Before any money moves

- [ ] Get advice from an Australian gambling and consumer lawyer on cash back rewards. Show them `/rules`, `/terms` and the "Why it isn't a money pool" part of the README. New Australian rules start on 1 January 2027.
- [ ] Have them review the terms and privacy pages, then remove the "Draft" notes from both.
- [ ] Apply for Stripe approval. Describe it as a paid program with fixed completion rewards and no pool.
- [ ] Ask the lawyer how long to keep payment records after someone deletes their account. The app keeps them until you remove them.
- [ ] Ask an accountant about GST on sales and platform fees.
- [ ] Check that the name and domain are free to use.

You can run free, points only challenges while this is happening.

## Put it online (free challenges)

1. Create a Postgres database in Sydney, for example on Neon. Copy the pooled connection address.
2. Create a Resend account and verify your domain, so sign in codes arrive.
3. Import this repository into Vercel and set:

| Setting | Value |
| --- | --- |
| `APP_URL` | `https://your-domain` |
| `APP_SECRET` | Output of `openssl rand -base64 32` |
| `DATABASE_URL` | The Postgres address |
| `CRON_SECRET` | Another random value |
| `RESEND_API_KEY`, `EMAIL_FROM` | From Resend |
| `ADMIN_EMAILS` | Your email |
| `SUPPORT_EMAIL` | Where people can reach you |
| `ANTHROPIC_API_KEY` | Optional. Without it, people review all proof |

Leave `DEMO` empty. It shows sign in codes on screen, so anyone could sign in as anyone.

Sign in codes are limited to 5 an hour per email and 30 an hour per internet connection. The second limit trusts the `x-forwarded-for` header. Vercel sets it safely. On any other host, make sure the proxy replaces that header instead of passing on what the visitor sent.

Reminder emails, and second tries at result emails, need a job that runs every hour, and Vercel only allows that on a paid plan. On the free plan the deploy fails until you remove the `/api/cron/reminders` line from `vercel.json`. You can then have another scheduler open that address every hour with the header `Authorization: Bearer <CRON_SECRET>`. Without it there are no reminders, and a result email that fails waits for the daily job.

Resend's free plan stops at 100 emails a day, sign in codes and results included. Move to a paid plan before you have about 50 people.

4. Deploy. Migrations run during the build. `/api/health` should say `{"ok":true}`.
5. Run one short challenge with friends from start to finish. Have someone add it to the home screen on an iPhone and on an Android phone, then sign in and send a photo from there.
6. When you want to be found, give `https://your-domain/sitemap.xml` to Google Search Console. A demo site asks search engines not to list it.

## Turn on payments

1. In Stripe test mode, turn on Connect with Express accounts.
2. Add a webhook to `https://your-domain/api/stripe/webhook` for `checkout.session.completed` and `charge.dispute.created`, and a Connect webhook for `account.updated`.

   Each webhook has its own signing secret and the app reads one, `STRIPE_WEBHOOK_SECRET`. Use the first. The Connect one is optional, because payout setup is also checked when a creator returns from Stripe.
3. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `PAYMENTS_ENABLED=1`.
4. With test cards, try a purchase, leaving before day 1, a cancelled challenge and a finished one with cash back. Check each against the Stripe dashboard.
5. Switch to live keys only after the lawyer and Stripe both say yes.

## While it's running

- The daily job settles results and retries failed payments. It returns an error if any money didn't move, and `/admin` shows what's stuck.
- The hourly job sends reminders from 6 pm in each person's time zone. Failed ones are tried again until 9 pm. It returns an error if any email failed.
- Emails about rejected proof and appeals go out straight away, and final results with the daily job. When a creator runs a challenge again, everyone who asked to hear gets one email, which can use up a daily limit quickly. Failed ones are tried again up to 24 times, then dropped. The log says which.
- People delete their own accounts at `/delete`. The decision log is never edited, so keep names and private details out of the reasons you write.
- If someone asks you to delete their Stripe details, do that in Stripe. The app doesn't.
- Check `/admin` every day. Appeals and hand checks hold up payouts until you decide.
- Watch the finish rate at the top of `/admin`. It counts paid places with a final result, and the target is 40 percent.
