![WalletWise](logo.png)

# WalletWise Documentation

**Know what you can spend today.**

Everything about how WalletWise works, how it is built, how to use it, and what is still left to do.

## What WalletWise is

WalletWise is a personal finance app for hostel students. A student on a fixed allowance opens it and sees one number: **what is safe to spend today**. It tracks spending, keeps people inside a budget, and on Android it can add entries by itself from bank SMS, without the message ever leaving the phone.

It is a progressive web app (PWA). People install it from the browser on a Mac, Windows PC, iPhone or Android phone. Android users can also install an APK that adds SMS capture.

## Where to read next

| If you want to... | Read |
| --- | --- |
| Use the app | [Using WalletWise](features.md) |
| Check a device is supported | [Platforms](platforms.md) |
| Understand how it is built | [Architecture](architecture.md) |
| Call or extend the API | [API reference](api.md) |
| Run it on your laptop | [Development guide](development.md) |
| Put it on AWS | [Deployment](deployment.md) and [infra/README.md](../infra/README.md) |
| Switch on Gmail | [Gmail setup](google-setup.md) |
| Use the logo and colours | [Brand guidelines](brand.md) |
| See what is done and what is left | [Project status](status.md) |

## The idea in one minute

```mermaid
flowchart LR
  A[Allowance lands<br/>on your cycle day] --> B[Entries arrive<br/>by hand, SMS or Gmail]
  B --> C{Sure about it?}
  C -- yes --> D[Saved]
  C -- no --> E[Review list<br/>you decide]
  E --> D
  D --> F[Safe to spend today<br/>budget left / days left]
  D --> G[Budget alerts<br/>at 50, 80 and 100 percent]
```

1. You tell the app which day your allowance arrives. That starts your **cycle**, so everything follows your money and not the calendar month.
2. Entries arrive by typing, by bank SMS on Android, or by bank alert emails from Gmail.
3. Anything the app is unsure about waits in a review list. Nothing is saved on a guess and nothing is silently thrown away.
4. The home screen turns it into one number: budget left, divided by the days until the next allowance.

## Principles the project keeps

These are written into the code and the tests, not just the docs.

- **Money is whole paise.** Never floats. INR only.
- **Raw SMS never leaves the phone.** Only the amount, merchant, last 4 digits and reference are sent. Email text is read, parsed and thrown away.
- **Never guess silently.** Unclear captures go to review. A matching reference number is proof of a duplicate. A close match without one is flagged, never merged quietly.
- **Safe to run twice.** Sync, SMS import, Gmail sync and alert jobs are idempotent.
- **Cheap to run.** The backend is designed for about 7 US dollars a month.

## Status at a glance

| Area | State |
| --- | --- |
| Landing site, install guides, legal pages, SEO | Built |
| Dashboard app: Home, Activity, Budgets and goals, Review, More, Settings | Built |
| Offline first storage and sync | Built and tested |
| REST API on real PostgreSQL | Built and tested (77 tests) |
| Application PIN, goal editing, review duplicate hints | Built and tested |
| Forgot password by email | Built and tested. Real emails not sent yet (needs AWS) |
| Install on iPhone, Mac, Windows and Android | Built and tested in files and real Chrome. Not yet tapped through on real devices |
| Budget alerts by Web Push | Built and tested |
| Gmail sync | Built and tested with a fake Google. Not tried with a real account |
| Android SMS import and live listener | Built, debug APK compiles. Not tried on a real phone |
| AWS deploy setup | Written and validated. Not applied to a real account |
| Recurring entries, bill scanning, Android push, release signing, published APK | Not built |

More detail in [Project status](status.md).

---

## Made by Team G

**Undercut Engineers**, Team G, Microsoft Innovations Club, VIT Chennai.

| Name | Role |
| --- | --- |
| Prodhosh VS | Team leader |
| Ashvin K S | Senior member |
| Harsh Sharma | Senior member |
| Souptik Dam | Senior member |
| Yashwant Gokul P | Junior member |
| Yojit Arora | Junior member |

Free and open source under the MIT licence. Built by students, for students.
