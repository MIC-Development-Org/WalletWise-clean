![WalletWise](logo.png)

# Platforms

WalletWise runs on iPhone, Mac, Windows and Android. This page says exactly what works where, what each device needs, and how we checked it.

## The short version

| Device | How it runs | What you need | What is different |
| --- | --- | --- | --- |
| **iPhone and iPad** | Installed web app from Safari | iOS 16.4 or newer | No SMS capture (iOS does not allow it). Alerts only after Add to Home Screen |
| **Mac** | Installed web app | Safari 17 on macOS Sonoma or newer, or Chrome or Edge 111 or newer | Opens in its own window from the Dock |
| **Windows** | Installed web app | Chrome or Edge 111 or newer | Opens in its own window from the Start menu |
| **Linux** | Installed web app | Chrome, Chromium or Edge 111 or newer | Firefox cannot install web apps, so use a tab or Chrome |
| **Android phone** | Installed web app, or the APK | Android 7.0 or newer with Chrome 111 or newer | The APK adds SMS capture. Alerts work in the browser app |

All of them use the same account, and your entries sync between them.

## iPhone and iPad

- **Install:** open the site in **Safari** (other iPhone browsers cannot add apps to the Home Screen), tap Share, then **Add to Home Screen**. Step by step guides for every device are on the site, under Get WalletWise.
- **It behaves like an app.** Full screen, dark status bar, its own icon (a 180 px icon made for iPhone), and it opens on the dashboard.
- **No SMS.** iOS does not let any app read messages. iPhone users add entries with quick add or Gmail.
- **Alerts need the Home Screen app.** Safari only offers notifications to apps added to the Home Screen. Before that, More shows a "Budget alerts" row that says so and links to the install guide.
- **Keep your data safe.** Use the Home Screen app, not a Safari tab. Safari can clear storage for sites you have not opened for a week, but not for apps on the Home Screen. The app also asks the browser to keep its storage.
- **Amounts stay amounts.** The page turns off iOS phone number detection, so a figure like 12500 never becomes a call link.
- **Notch and home bar.** Screens leave room for the notch and the home bar (the app uses `viewport-fit=cover` and safe area padding).
- **Text fields do not zoom.** Inputs are 16 px on phones, which stops Safari zooming in when you tap one.

## Mac

- **Safari 17 or newer (macOS Sonoma):** File menu, **Add to Dock**.
- **Chrome or Edge:** click the install icon at the end of the address bar, then Install.
- The installed app shows the screen name in the window title, for example "Budgets & goals | WalletWise".
- Notifications work in Chrome and Edge, and in Safari after the app is in the Dock.

## Windows and Linux

- **Chrome or Edge:** click the install icon at the end of the address bar, then Install. The app gets a Start menu entry and can be pinned to the taskbar.
- If there is no install icon, use the browser menu: **Cast, save and share, Install page as app** in Chrome, or **Apps, Install this site as an app** in Edge.
- **Firefox on desktop** cannot install web apps. You can still use WalletWise in a tab, or install it from Chrome or Edge.

## Android phone

Two ways, and you can use both:

1. **Web app (easiest).** In Chrome, menu, **Install app**. The icon is built to be cropped to a circle or a rounded square without cutting the logo. Long press the icon for the **Add expense** shortcut.
2. **APK (adds SMS capture).** Download the APK from the install guide, allow installs from your browser once, then on **Android 13 or newer** open Settings, Apps, WalletWise, the three dots, and choose **Allow restricted settings**. Without that step Android blocks SMS access for apps installed this way.

About the APK:

- It is called **WalletWise**, with the WalletWise icon, a dark splash screen and dark status and navigation bars.
- **Android backup is off.** The phone's backup could otherwise copy the small private queue of bank messages to Google. Raw SMS text must never leave the phone.
- **Alerts:** web push does not work inside the APK (the Android web view does not offer it). Use the browser app for budget alerts until Android push through Firebase is built.
- **Gmail:** Google blocks sign in inside an app's embedded browser, so connect Gmail in the web app and it syncs to the phone.

## What works where

| Capability | iPhone | Mac | Windows and Linux | Android web app | Android APK |
| --- | --- | --- | --- | --- | --- |
| Dashboard, budgets, goals, review | Yes | Yes | Yes | Yes | Yes |
| Install as an app | Safari | Safari, Chrome, Edge | Chrome, Edge | Chrome | APK |
| Works offline and syncs | Yes | Yes | Yes | Yes | Yes |
| Application PIN | Yes | Yes | Yes | Yes | Yes |
| SMS capture | Not possible | No | No | No | Yes |
| Gmail capture | Yes | Yes | Yes | Yes | Connect on the web |
| Budget alerts | After Add to Home Screen | Yes | Yes | Yes | Use the browser app |
| Home screen shortcut "Add expense" | No | Chrome and Edge | Chrome and Edge | Yes | No |
| CSV export | Yes | Yes | Yes | Yes | Yes |

## How we check it

These run on every pull request, so a typo cannot quietly break an install:

- The icons exist at the right sizes (192, 512, a separate maskable 512, and 180 for iPhone), and the iPhone web app settings are in the page.
- The sitemap is valid and lists every public page once.
- The Android app is named WalletWise, has launcher icons and splash screens at every density, keeps backup off, and uses a protected SMS receiver.
- Every one of the 16 pages was checked for sideways scrolling at 360, 820 and 1440 px wide, and the app screens again at 390.
- A real Chrome confirmed the service worker installs, the icons and the app shell are saved for offline use, and the manifest reads standalone.

Not yet checked on real hardware: an iPhone, a Mac running Safari, and an Android phone with real bank messages. [Project status](status.md) lists these as the first things to test.
