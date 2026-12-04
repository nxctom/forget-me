<div align="center">

<img src="store/icon-128.png" width="88" alt="Forget Me icon">

# Forget Me

**Auto delete cookies when you close a tab.**
Whitelist the sites you want to stay signed in to. Everything else is forgotten.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-d71921?style=flat-square)
![Chromium](https://img.shields.io/badge/Chrome%20·%20Edge%20·%20Brave%20·%20Helium-111?style=flat-square)
![License: MIT](https://img.shields.io/badge/license-MIT-111?style=flat-square)

<img src="store/1-auto-delete.png" alt="Forget Me settings page with sites wiped and whitelisted sites" width="820">

</div>

## Why

Every site you visit leaves cookies and stored data behind, and keeps recognizing you the next time. Browsers let you clear it all, but then you're signed out of everything. Brave has a "Forget me when I close this site" switch per site. Forget Me brings that to every Chromium browser, the other way round: **forget by default, keep only what you choose.**

## Features

- 🧹 **Wipes on close.** Cookies, localStorage, IndexedDB, service workers and cache, once no tab has the site open.
- ✅ **One-click whitelist.** Click the toolbar icon on a site to keep it. A small popup confirms it.
- ⚙️ **Tab, browser, or both.** Wipe when a tab closes, at the next browser start, or both. Tabs the browser reopens can keep their data or start signed out.
- ⏱️ **Grace period.** Reopen a site within a few seconds and nothing is lost. Login redirects are safe.
- 🧭 **Setup guide.** Checks the browser settings that would otherwise wipe your whitelist too.
- 💾 **Backup.** Export and import your settings and whitelist.

<p align="center">
  <img src="store/2-whitelist.png" width="49%" alt="Whitelisting a site with one click">
  <img src="store/3-tab-or-browser.png" width="49%" alt="Choose when sites are wiped">
</p>

## Install

**Chrome Web Store:** coming soon.

**From source:**

1. Download this repository ([ZIP](../../archive/refs/heads/main.zip)) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder.

The setup guide opens right after install.

## Privacy

Forget Me runs entirely in your browser. No accounts, no analytics, no servers. It needs access to all sites only to delete their data.

## License

[MIT](LICENSE)
