![WalletWise](logo.png)

# Using WalletWise

A walk through every feature, in the order a new student would meet them.

## 1. Install it

Every device and its requirements are listed on the [Platforms](platforms.md) page.

WalletWise is a web app you install, so there is no app store. Open the site and pick your device on the **Get WalletWise** section. Each device has a step by step guide.

| Device | How |
| --- | --- |
| iPhone and iPad | Open the site in **Safari**, tap Share, choose **Add to Home Screen**, tap Add. Open it from the new icon |
| Mac | In Safari 17 or newer, File menu, **Add to Dock**. In Chrome or Edge, click the install icon in the address bar |
| Windows and Linux | In Chrome or Edge, click the install icon at the end of the address bar, then Install |
| Android | In Chrome, menu, **Install app**. For SMS capture, use the APK below instead |

Installed apps open on the dashboard, not the landing page. Press and hold the icon on Android, or right click it in Chrome or Edge on a computer, for an **Add expense** shortcut.

## 2. First launch

The setup takes about a minute.

1. Enter your **name**.
2. Enter your **monthly allowance** in rupees.
3. Pick the **day your allowance lands**. This starts your cycle. If it lands on the 5th, your month runs from the 5th to the 4th.

A name is needed, because it is shown on your home screen. You can change the allowance and the day later in More, under **Allowance and cycle**, and the name and photo in Settings.

Want to look around first? In More, choose **Fill with sample data** to see a month of example spending. Erase it whenever you like.

## 3. Home: your daily number

The home screen answers one question: what can I spend today?

- **Safe to spend today** is your budget left divided by the days left in the cycle.
- **Budget used** shows how far through the budget you are.
- **Runway** shows the date your money would run out at the current pace.
- **Spending by category and by day** shows where it goes and which weekdays cost the most.
- A comparison with the previous cycle tells you if you are spending more or less than last time.

## 4. Add an entry

Tap **Add** (the button on Home, or the plus in the bar).

1. Choose **Expense** or **Income**.
2. Type the amount.
3. Tap a category. Hostel categories come first: Mess, Recharge, Canteen, Laundry, Travel home, plus Printouts, Books, Shopping, Health, Fun and Other. Income has Allowance, Stipend and Other income.
4. Pick how you paid: UPI, Cash, Bank or Wallet.
5. Change the date and time if needed, and add a short note if you want.
6. Tap **Save**.

The app remembers your last category and account, so repeat spends take a few seconds. After saving you get an **Undo** for a moment.

## 5. Activity

Every transaction in one list. Search by merchant, note or category, and filter by spending or income. On a wide screen it becomes a table. Tap an entry to open it and delete it. Deleting gives you an **Undo** for a moment. Editing an existing entry in the app is not built yet, so for now delete it and add it again.

## 6. Budgets and goals

**Budgets** put a limit on a category, and one on the whole cycle.

- Open Budgets, choose **New budget**, pick a category or the overall budget, and set an amount.
- You get **one alert each at 50, 80 and 100 percent**, then it stays quiet until the next cycle (see Budget alerts below).

**Goals** are for things you save towards, like a trip home or a gadget.

- Choose **New goal**, give it a name, a target and an optional date.
- Add money to it as you save, or **subtract** if you took some out. You cannot subtract more than you saved.
- Tap **Edit goal** to change the name, target or date. With a date set, the app shows how much to put aside each day.

## 7. The review list

Whenever the app is not sure, it asks instead of guessing. Open **Review** to see:

- Captures it could not fully understand.
- Payments that look like a duplicate of another entry (same amount within five minutes, no matching reference).

When a payment looks like one you already have, the card says **Possible duplicate** and shows the entry it matches (same amount, close in time, and the same merchant or card). Nothing is changed for you. You choose **Accept**, optionally pick a category, or **Reject**. Items in review do not count in your totals until you accept them.

A small number on the Review tab, and on More on a phone, tells you how many are waiting.

## 8. SMS capture on Android

This is the feature that makes entries log themselves. It needs the Android APK.

**Install the APK**

1. Open the Android install guide on the site and download the APK.
2. Android asks once to allow installs from your browser. Allow it, then install.
3. On **Android 13 and later**, open Settings, Apps, WalletWise, tap the three dots at the top right and choose **Allow restricted settings**. Android blocks SMS access for apps installed this way until you do this.

**Turn it on**

1. Open **More** and choose **SMS capture**.
2. Allow the SMS permission when asked.
3. The app imports your last 30 days of bank messages once, then listens for new ones, even when the app is closed.

**What it reads.** Only messages from known bank sender IDs. One time passwords and personal chats are filtered out on the phone and never reach the app. The message text is never uploaded. Only the amount, merchant, last 4 digits and reference are sent.

To stop, turn **SMS capture** off in More, or remove the permission in your phone settings.

## 9. Gmail capture

For iPhone, where apps cannot read SMS, and for anyone who gets bank alerts by email.

1. Sign in to WalletWise, open **More**, choose **Gmail**.
2. Sign in with Google and allow read only access.
3. WalletWise checks for new bank alert emails every 30 minutes and adds them as entries.

It only looks at mail from known bank domains. It never stores the email, only the amount, merchant, last 4 digits and reference. Unclear emails go to the review list.

While the app is in testing mode, only listed test accounts can connect, and the connection expires every 7 days. When it does, More shows **Connection expired**. Tap it to connect again. Choose **Disconnect Gmail** to stop and cancel the access. Entries already added stay.

Connect Gmail from the web app or a computer. It then syncs to your phone.

## 10. Budget alerts

1. Sign in, open **More**, and turn on **Budget alerts**.
2. Allow notifications when your browser asks.

You get one notice at 50, 80 and 100 percent of a budget, once per cycle. On iPhone, notifications only work after you add the app to the Home Screen. The alerts are checked every 15 minutes.

## 11. Sync and working offline

Everything is saved on your device first, so the app works with no internet. Sign in from **More** and your wallet follows you to every device.

- Changes you make offline wait and send when you are back online. Sending twice never creates duplicates.
- If two devices edit the same entry, the server's version wins.
- **More** shows the state: syncing, offline with the number of waiting changes, or the time of the last sync.

## 12. Application PIN

An optional lock for this device.

1. Sign in and let the first sync finish, then open **More** and choose **Application PIN**.
2. Choose a six digit PIN. Pick how long it waits before locking: 1, 5, 10, 15 or 30 minutes.

How it behaves:

- It locks after that long without use, and also if you come back after being away for that long. A quick trip to another app, the camera or the photo picker does **not** lock it, and the screen you were on is still there when you unlock.
- Wrong guesses make you wait longer each time, up to five minutes.
- **Lock WalletWise** in More locks it right now.
- **Forgot the PIN?** On the lock screen, sign in with the account email and password to set a new one. This needs internet.
- Changing or turning off the PIN asks for the current PIN.

The PIN keeps casual visitors out of the app. It does not encrypt your data, so it is not protection against someone with full access to your device. Use your phone's own screen lock for that.

## 13. Profile and settings

In **Settings** you can change your **name** and your **profile photo**. The photo is resized on your device and kept small.

In **More**:

| Row | What it does |
| --- | --- |
| Allowance and cycle | Change your allowance and the day it lands |
| Review list | Jump to items waiting for you |
| Application PIN | Set, change or turn off the lock for this device |
| Lock WalletWise | Locks the app now. Shown once a PIN is set |
| SMS capture | Android only. Turn the SMS feature on or off |
| Gmail | Connect, check for new alerts, or reconnect |
| Budget alerts | Turn notifications on or off. On iPhone it asks you to add the app to the Home Screen first |
| Export as CSV | Download all your transactions to open in Excel or Google Sheets |
| Install the app | Opens the install guide for your device |
| Fill with sample data | Adds a month of example spending |
| Delete account | Removes your account and all your data everywhere. Asks for your password |
| Erase all data | When not signed in, clears everything stored on this device |

## Forgot your password?

An account is optional, but if you made one and forgot the password:

1. On the sign in page, tap **Forgot password?** and enter your account email.
2. Open the email from WalletWise (check spam if it is not there in a minute or two) and tap the link. It works **once** and only for **30 minutes**.
3. Choose a new password of at least 10 characters.

Every device is signed out when the password changes, and you get an email saying it was changed. If you did not ask for it, ignore the email and nothing changes. You can ask for at most 3 links an hour.

The page gives the same answer whether or not an email has an account, so it cannot be used to find out who is registered. Your entries stay on each device, so a reset never deletes any.

## Privacy in short

- Bank SMS is read on your phone and never uploaded.
- Email text is read once and thrown away.
- Your password is hashed with Argon2id and never stored.
- You can export or delete everything yourself.

The full text is on the site's Privacy Policy page.

## Which feature works where

| Capability | Web and laptop | iPhone | Android |
| --- | --- | --- | --- |
| Manual entry, budgets, goals, dashboard | Yes | Yes | Yes |
| Install as an app | Yes | Add to Home Screen | Yes |
| Offline use and sync | Yes | Yes | Yes |
| SMS capture | No | Not possible on iOS | Yes, with the APK |
| Gmail capture | Yes | Yes | Connect on the web, syncs to the phone |
| Application PIN | Yes | Yes | Yes |
| Budget alerts | Yes | After Add to Home Screen | Yes, in the browser app |
| Bill scanning | Planned | Planned | Planned |
