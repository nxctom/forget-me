import {
  isKept, siteOf, wiping,
  VERSION, serial, getSettings, saveSettings, normalizeList, siteOfUrl, openSites, wipesOnTabClose, wipesOnStartup,
  log, clearLog, addStats, recordOrigin, wipeSites, closedSites, browserClearsOnExit,
} from "./lib.js";
import { dotMatrix } from "./dotfont.js";
import { iconPixels } from "./icon.js";
import { showToast } from "./toast.js";

// Works like Brave's "Forget me when I close this site":
// - a site's tabs are all closed → its data is wiped after 2 s (cookies, storage, cache, service workers)
// - a tab navigates away to another site → wiped after a grace period unless the site is opened again
// - third-party data (captcha, CDNs) is never wiped mid-session; the startup cleanup takes care of it
// - remembered sites are never wiped; clicking the toolbar icon toggles a site
//
// Every state change goes through one queue, so concurrent events can't overwrite each other.

const NAV_MIN = 30000; // leaving a site in the same tab: logins often bounce through another site and back
const RESTORE_WAIT = 2000; // forgetOnQuit: tabs that exist this long after the start count as restored
const PROTECT_WAIT = 10000; // otherwise: give the browser time to restore tabs, so their sites stay protected
const GUARD_RULE = 1; // dynamic rule: no cookies sent or stored (persists across restarts)
const GUARD_OFF_RULE = 2; // session rule overriding it (gone after every browser restart)
const ALL_TYPES = ["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object", "xmlhttprequest", "ping", "csp_report", "media", "websocket", "other"];
const q = serial();
let timer = null;

// ---------- State in storage.session (survives the service worker going to sleep) ----------
// tabs: { tabId: site }, pending: { site: { due, at, reason } }, seen: { site: last visit },
// booted: set once per browser session, noSweep: skip the startup cleanup (fresh install / update / done),
// restored: ids of the tabs the browser restored from the last session

async function loadState() {
  const s = await chrome.storage.session.get(["tabs", "pending", "seen", "booted"]);
  return { tabs: s.tabs || {}, pending: s.pending || {}, seen: s.seen || {}, booted: s.booted || 0 };
}

function withState(fn) {
  return q(async () => {
    const st = await loadState();
    const r = await fn(st);
    await chrome.storage.session.set(st);
    return r;
  });
}

function arm(st) {
  clearTimeout(timer);
  const dues = Object.values(st.pending).map((p) => p.due);
  if (!dues.length) {
    chrome.alarms.clear("due");
    return;
  }
  const next = Math.min(...dues);
  timer = setTimeout(processDue, Math.max(0, next - Date.now()) + 150);
  // backup in case the browser suspends the worker first (alarms fire no sooner than 30 s)
  chrome.alarms.create("due", { when: next + 1000 });
}

function schedule(st, site, delay, reason, settings) {
  if (!settings.enabled) return log("skipped", { site, why: "auto-wipe is off", trigger: reason });
  if (isKept(site, settings.keep)) return log("skipped", { site, why: "remembered site", trigger: reason });
  const now = Date.now();
  st.pending[site] = { due: now + delay, at: now, reason };
  log("scheduled", { site, in: `${Math.round(delay / 1000)} s`, trigger: reason });
}

async function setTab(st, tabId, url) {
  const site = siteOfUrl(url);
  const old = st.tabs[tabId];
  if (site) {
    st.tabs[tabId] = site;
    st.seen[site] = Date.now();
    if (st.pending[site]) {
      delete st.pending[site];
      log("cancelled", { site, why: "site opened again" });
    }
  } else {
    delete st.tabs[tabId];
  }
  if (old && old !== site) {
    const open = await openSites();
    if (!open.has(old)) {
      const settings = await getSettings();
      if (wipesOnTabClose(settings)) schedule(st, old, Math.max(NAV_MIN, settings.closeDelaySec * 1000), site ? `left for ${site}` : "left the site", settings);
    }
  }
  arm(st);
}

function processDue() {
  return withState(async (st) => {
    const now = Date.now();
    const due = Object.entries(st.pending).filter(([, p]) => p.due <= now);
    if (!due.length) return arm(st);

    const settings = await getSettings();
    const open = await openSites();
    const toWipe = [];
    for (const [site, p] of due) {
      delete st.pending[site];
      let why = null;
      if (!settings.enabled) why = "auto-wipe is off";
      else if (isKept(site, settings.keep)) why = "remembered site";
      else if (open.has(site)) why = "site is still open";
      else if ((st.seen[site] || 0) > p.at) why = "site was opened again";
      if (why) log("skipped", { site, why });
      else toWipe.push(site);
    }

    if (toWipe.length) {
      const t0 = Date.now();
      const { res, error } = await wipeSites(toWipe, settings);
      let cookies = 0;
      for (const s of toWipe) {
        cookies += res[s].cookies;
        delete st.seen[s];
        log("wiped", { site: s, cookies: res[s].cookies, origins: res[s].origins, ms: Date.now() - t0, ...(error ? { error } : {}) });
      }
      await addStats(toWipe.length, cookies);
    }
    arm(st);
  });
}

// ---------- Startup guard ----------
// An extension gets no event when the browser quits, so it can only clean up on the next start, and by
// then the browser has already restored the old tabs. A dynamic declarativeNetRequest rule therefore
// strips cookies from every request (except remembered sites). Dynamic rules survive restarts and apply
// from the very first request, before this worker even runs. During a session a higher-priority session
// "allow" rule switches the guard off; session rules vanish on restart, so the guard is back on next start.
// Once the startup cleanup is done, the override goes in again.

// The whitelist plus the linked sites (youtube.com, google.<country>…) the browser holds cookies for.
async function guardDomains(keep) {
  const out = new Set(keep);
  const extra = ["youtube.com", "live.com", "microsoft.com", "microsoftonline.com", "office.com", "outlook.com", "chatgpt.com", "openai.com"];
  try {
    for (const c of await chrome.cookies.getAll({})) extra.push(siteOf(c.domain));
  } catch {
    /* ignore */
  }
  for (const s of extra) if (isKept(s, keep)) out.add(s);
  return [...out];
}

async function syncGuard(settings) {
  settings = settings || (await getSettings());
  const add = [];
  if (settings.enabled && wipesOnStartup(settings) && settings.forgetOnQuit) {
    const condition = { resourceTypes: ALL_TYPES };
    const domains = await guardDomains(settings.keep);
    if (domains.length) condition.excludedRequestDomains = domains;
    add.push({
      id: GUARD_RULE,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [{ header: "cookie", operation: "remove" }],
        responseHeaders: [{ header: "set-cookie", operation: "remove" }],
      },
      condition,
    });
  }
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [GUARD_RULE], addRules: add });
  } catch (e) {
    log("error", { where: "startup guard", error: String((e && e.message) || e) });
  }
}

async function guardOff() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [GUARD_OFF_RULE],
      addRules: [{ id: GUARD_OFF_RULE, priority: 2, action: { type: "allow" }, condition: { resourceTypes: ALL_TYPES } }],
    });
  } catch (e) {
    log("error", { where: "startup guard off", error: String((e && e.message) || e) });
  }
}

// restored: tab ids restored from the last session. Like Brave, closing the browser counts as closing
// those sites, so they are wiped too; only tabs opened since stay protected.
function sweepNow(trigger, restored = []) {
  return q(async () => {
    const settings = await getSettings();
    const restoredSet = new Set(restored);
    const tabs = await chrome.tabs.query({});
    const protect = new Set();
    const restoredSites = new Set();
    for (const t of tabs) {
      const s = siteOfUrl(t.url || t.pendingUrl);
      if (s) (restoredSet.has(t.id) ? restoredSites : protect).add(s);
    }
    const sites = await closedSites(settings, protect, [...restoredSites]);
    if (!sites.length) {
      log("cleanup", { trigger, sites: 0 });
      return { sites: 0, cookies: 0 };
    }
    const { res, error } = await wipeSites(sites, settings);
    const cookies = sites.reduce((n, s) => n + res[s].cookies, 0);
    await addStats(sites.length, cookies);
    log("cleanup", { trigger, sites: sites.length, cookies, list: sites.slice(0, 15).join(", ") + (sites.length > 15 ? " …" : ""), ...(error ? { error } : {}) });
    return { sites: sites.length, cookies };
  });
}

async function startupSweep(trigger) {
  const { noSweep, restored = [] } = await chrome.storage.session.get(["noSweep", "restored"]);
  if (noSweep) return guardOff();
  await chrome.storage.session.set({ noSweep: true }); // once per session (timer + backup alarm)
  try {
    if (wipesOnStartup(await getSettings())) await sweepNow(trigger, restored);
  } finally {
    await guardOff(); // cookies work normally from here on, whatever happened
    log("startup guard off");
  }
}

// ---------- Toolbar icon ----------

const iconCache = {};
function icon(state) {
  if (!iconCache[state]) {
    iconCache[state] = {};
    for (const size of [16, 32]) iconCache[state][size] = new ImageData(iconPixels(size, state), size, size);
  }
  return iconCache[state];
}

function iconState(url, settings) {
  const site = siteOfUrl(url);
  if (!site) return { state: "none", title: "Forget Me – nothing to wipe here" };
  if (!settings.enabled) return { state: "off", title: `${site} – auto-wipe is off` };
  if (settings.keep.includes(site)) return { state: "keep", title: `${site} – whitelisted (click to forget)` };
  if (isKept(site, settings.keep)) return { state: "keep", title: `${site} – kept with a linked whitelisted site` };
  return { state: "forget", title: `${site} – wiped when closed (click to remember)` };
}

async function refreshIcon(tabId, url, settings) {
  settings = settings || (await getSettings());
  const { state, title } = iconState(url, settings);
  try {
    await chrome.action.setIcon({ tabId, imageData: icon(state) });
    await chrome.action.setTitle({ tabId, title });
  } catch {
    /* tab is gone */
  }
}

// While auto-wipe is off, clicking the icon opens a popup (with a "Turn on" button) instead of toggling.
async function syncPopup(settings) {
  settings = settings || (await getSettings());
  await chrome.action.setPopup({ popup: settings.enabled ? "" : "paused.html" });
}

async function refreshAllIcons() {
  const settings = await getSettings();
  syncPopup(settings);
  await Promise.all((await chrome.tabs.query({})).map((t) => refreshIcon(t.id, t.url, settings)));
}

// ---------- Toast ----------

async function toast(tabId, o) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: showToast, args: [o] });
    return true;
  } catch {
    // pages we can't script (web store, internal pages): fall back to the badge
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: o.tone === "keep" ? "#34c759" : "#d71921" });
      await chrome.action.setBadgeTextColor?.({ tabId, color: "#ffffff" });
      await chrome.action.setBadgeText({ tabId, text: o.tone === "keep" ? "✓" : "×" });
      setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}), 2500);
    } catch {
      /* ignore */
    }
  }
}

function waitForLoad(tabId, ms = 8000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(on);
      clearTimeout(t);
      resolve();
    };
    const on = (id, info) => id === tabId && info.status === "complete" && done();
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
  });
}

// ---------- User actions ----------

// kept: true / false, or undefined to toggle
function setKeep(site, kept) {
  return q(async () => {
    const s = await getSettings();
    const set = new Set(s.keep);
    if (kept === undefined) kept = !set.has(site);
    kept ? set.add(site) : set.delete(site);
    s.keep = [...set].sort();
    await saveSettings(s);
    log(kept ? "remember" : "forget", { site });
    return { kept, settings: s };
  });
}

// ---------- Rating prompt ----------
// Asked inside the icon-click toast, never out of the blue, while the extension is fresh and in use:
// on days 1, 3, 7 and 30 after the first wipe (one ask per step, steps at least their gap apart), only once
// RATE.cookies have been wiped, only for store installs. "Rate it" ends it (the store can't tell us whether a
// review was left). After the last step it never asks again. About has a permanent link.
const RATE = { cookies: 100, steps: [1, 3, 7, 30] };
const DAY = 864e5;
const REVIEW_URL = () => `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;

async function rateAsk() {
  const { rate = {}, stats } = await chrome.storage.local.get(["rate", "stats"]);
  const n = rate.asks || 0;
  if (rate.done || n >= RATE.steps.length || !stats || stats.cookies < RATE.cookies) return null;
  const now = Date.now();
  if (now - stats.since < RATE.steps[n] * DAY) return null;
  if (n && now - (rate.last || 0) < (RATE.steps[n] - RATE.steps[n - 1]) * DAY) return null;
  if (!rate.force && (await chrome.management.getSelf()).installType !== "normal") return null;
  const k = stats.cookies >= 1000 ? Math.floor(stats.cookies / 1000) + "K" : String(stats.cookies);
  return { title: "Enjoying Forget Me?", text: `${k} cookies wiped so far. A quick rating helps others find it.`, yes: "Rate it", no: "Later" };
}

// counted only once the toast was really shown (some pages can't be scripted)
async function rateAsked() {
  const { rate = {} } = await chrome.storage.local.get("rate");
  const asks = (rate.asks || 0) + 1;
  await chrome.storage.local.set({ rate: { ...rate, asks, last: Date.now() } });
  log("rating asked", { asks });
}

async function onIconClick(tab) {
  const site = siteOfUrl(tab.url);
  if (!site) {
    chrome.runtime.openOptionsPage();
    return;
  }
  const { kept, settings } = await setKeep(site);
  refreshAllIcons();
  const note = !settings.enabled
    ? " Auto-wipe is turned off, though."
    : kept && (await browserClearsOnExit())
      ? " Heads up: your browser deletes site data on exit, see Settings."
      : "";
  const ask = await rateAsk();
  const shown = await toast(tab.id, kept
    ? { tone: "keep", label: "Whitelisted", text: site, matrix: dotMatrix(site), sub: "Its data stays after you close it." + note, ask }
    : { tone: "forget", label: "Will forget", text: site, matrix: dotMatrix(site), sub: "Its data is wiped when you close it." + note, ask });
  if (ask && shown) await rateAsked();
}
chrome.action.onClicked.addListener(onIconClick);
self.onIconClick = onIconClick; // for E2E tests (CDP can't click the toolbar)

// ---------- Toolbar icon context menu ----------

function createMenus(settings) {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "wipe-now", title: "Wipe this site's data now", contexts: ["action"] });
    chrome.contextMenus.create({ id: "sweep", title: "Clean up all closed sites", contexts: ["action"] });
    chrome.contextMenus.create({ id: "enabled", type: "checkbox", checked: settings.enabled, title: "Wipe sites when closed", contexts: ["action"] });
    chrome.contextMenus.create({ id: "welcome", title: "Setup guide", contexts: ["action"] });
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "wipe-now") {
    const site = siteOfUrl(tab && tab.url);
    if (!site) return;
    const { res } = await q(async () => wipeSites([site], await getSettings()));
    log("wiped", { site, cookies: res[site].cookies, trigger: "manual, from menu" });
    await addStats(1, res[site].cookies);
    await chrome.tabs.reload(tab.id);
    await waitForLoad(tab.id);
    toast(tab.id, { tone: "forget", label: "Wiped", text: site, matrix: dotMatrix(site), sub: `${res[site].cookies} cookies and site storage removed. Page reloaded.` });
  } else if (info.menuItemId === "sweep") {
    const r = await sweepNow("manual");
    if (tab) toast(tab.id, { tone: "forget", label: "Cleaned up", text: `${r.sites} sites`, matrix: dotMatrix(String(r.sites)), sub: `Closed sites: ${r.sites}, cookies: ${r.cookies}.` });
  } else if (info.menuItemId === "enabled") {
    await q(async () => {
      const s = await getSettings();
      s.enabled = info.checked;
      await saveSettings(s);
      log(s.enabled ? "turned on" : "turned off");
    });
  } else if (info.menuItemId === "welcome") {
    chrome.tabs.create({ url: chrome.runtime.getURL("options.html#guide") });
  }
});

// ---------- Messages from the extension pages ----------

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg).then(reply, (e) => reply({ error: String((e && e.message) || e) }));
  return true;
});

async function handle(msg) {
  switch (msg.cmd) {
    case "state": {
      const { stats = { sites: 0, cookies: 0 }, log: entries = [] } = await chrome.storage.local.get(["stats", "log"]);
      const { pending } = await loadState();
      return {
        version: VERSION,
        settings: await getSettings(),
        stats,
        log: entries,
        pending,
        allUrls: await chrome.permissions.contains({ origins: ["<all_urls>"] }),
        shortcut: ((await chrome.commands.getAll()).find((c) => c.name === "_execute_action") || {}).shortcut || "",
        clearsOnExit: await browserClearsOnExit(),
      };
    }
    case "openSites": {
      const keep = new Set((await getSettings()).keep);
      return [...(await openSites())].sort().map((site) => ({ site, kept: keep.has(site) }));
    }
    case "setKeep": {
      const r = await setKeep(msg.site, msg.kept);
      refreshAllIcons();
      return r.kept;
    }
    case "save":
      return q(async () => {
        const s = { ...(await getSettings()), ...msg.patch };
        s.keep = normalizeList(s.keep);
        await saveSettings(s);
        if ("enabled" in msg.patch) log(s.enabled ? "turned on" : "turned off");
        return s;
      });
    case "sweep":
      return sweepNow("manual");
    case "clearLog":
      return clearLog();
    case "openBrowserSettings":
      return chrome.tabs.create({ url: msg.page === "clear" ? "chrome://settings/clearBrowserData" : "chrome://settings/content/siteData" });
    case "rate": {
      if (msg.answer === "yes") {
        const { rate = {} } = await chrome.storage.local.get("rate");
        await chrome.storage.local.set({ rate: { ...rate, done: true } });
        chrome.tabs.create({ url: REVIEW_URL() });
      }
      log("rating answer", { answer: msg.answer });
      return true;
    }
    case "openShortcuts":
      return chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    case "openExtensionDetails":
      return chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  }
  return null;
}

// ---------- Browser events ----------

chrome.tabs.onCreated.addListener((tab) => {
  const url = tab.pendingUrl || tab.url;
  if (siteOfUrl(url)) withState((st) => setTab(st, tab.id, url));
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url) withState((st) => setTab(st, tabId, info.url));
  if (info.url || info.status) refreshIcon(tabId, tab.url);
});

chrome.tabs.onReplaced.addListener((added, removed) =>
  withState((st) => {
    if (st.tabs[removed]) st.tabs[added] = st.tabs[removed];
    delete st.tabs[removed];
  })
);

chrome.tabs.onRemoved.addListener((tabId, info) =>
  withState(async (st) => {
    const site = st.tabs[tabId];
    delete st.tabs[tabId];
    if (!site) return log("tab closed", { tabId, site: "unknown" });
    const open = await openSites(tabId);
    if (open.has(site)) return log("tab closed", { site, note: "site still has other tabs" });
    const settings = await getSettings();
    if (!wipesOnTabClose(settings)) return log("tab closed", { site, note: "wiped at the next browser start" });
    schedule(st, site, settings.closeDelaySec * 1000, info.isWindowClosing ? "window closed" : "site closed", settings);
    arm(st);
  })
);

chrome.webNavigation.onCommitted.addListener((d) => {
  q(() => recordOrigin(d.url));
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "due") processDue();
  if (a.name === "startup-sweep") startupSweep("browser start (backup)");
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  refreshAllIcons();
  syncGuard(); // remembered sites are excluded from the guard
  const enabled = changes.settings.newValue && changes.settings.newValue.enabled;
  chrome.contextMenus.update("enabled", { checked: enabled !== false }, () => void chrome.runtime.lastError);
});

chrome.runtime.onStartup.addListener(async () => {
  createMenus(await getSettings());
  refreshAllIcons(); // the startup cleanup is handled in the wake-up block below
});

chrome.runtime.onInstalled.addListener(async (d) => {
  // Never wipe everything right after install or update: that would sign the user out everywhere.
  await chrome.storage.session.set({ noSweep: true });
  chrome.alarms.clear("startup-sweep");
  const s = await getSettings();
  await q(() => saveSettings(s)); // migrate settings from v1.x
  await chrome.storage.session.remove("tabSites");
  await guardOff();
  await syncGuard(s);
  log(d.reason === "install" ? "installed" : "updated", { version: VERSION, note: "no startup cleanup this session" });
  chrome.contentSettings.cookies.clear({ scope: "regular" }).catch(() => {}); // leftovers from earlier builds
  createMenus(s);
  refreshAllIcons();
  if (d.reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("options.html#guide") });
});

// ---------- Every service worker wake-up ----------
// Only add missing tabs to the map, never overwrite it: the event that woke the worker
// (a closed tab, say) still needs to know which site that tab was on.

log("service worker start", { version: VERSION });
syncPopup();
withState(async (st) => {
  for (const t of await chrome.tabs.query({})) {
    const s = siteOfUrl(t.url || t.pendingUrl);
    if (s && !(t.id in st.tabs)) st.tabs[t.id] = s;
  }
  // storage.session is empty after a browser start (and after an extension reload);
  // more reliable than onStartup, which doesn't always fire
  if (!st.booted) {
    st.booted = Date.now();
    const settings = await getSettings();
    log("browser start", { version: VERSION, wipeOn: settings.wipeOn, browserClearsOnExit: await browserClearsOnExit() });
    if (!wipesOnStartup(settings) || !settings.enabled) {
      guardOff();
    } else {
      // let the browser restore last session's tabs, then clean up; with forgetOnQuit the restored
      // tabs' sites are wiped too, otherwise they stay protected. The alarm is a backup if the worker sleeps.
      setTimeout(async () => {
        const restored = settings.forgetOnQuit ? (await chrome.tabs.query({})).map((t) => t.id) : [];
        await chrome.storage.session.set({ restored });
        startupSweep("browser start");
      }, settings.forgetOnQuit ? RESTORE_WAIT : PROTECT_WAIT);
      chrome.alarms.create("startup-sweep", { delayInMinutes: 0.5 });
    }
  } else {
    // a later wake-up: make sure the guard is off if the cleanup already ran
    const { noSweep } = await chrome.storage.session.get("noSweep");
    if (noSweep) guardOff();
  }
  arm(st);
});
processDue();

// ---------- Diagnostics: whitelisted cookies that get deleted ----------
// Logs (grouped per site) when a whitelisted site's own cookies are deleted, and by whom: Forget Me (a wipe was
// running) or the browser / another extension. Expiry, sites updating their own cookies and third-party
// partitioned cookies (wiped with the site they were embedded in) are normal and not logged.
const lost = {};
let lostTimer = null;
chrome.cookies.onChanged.addListener(async ({ removed, cookie, cause }) => {
  if (!removed || cookie.partitionKey || !["explicit", "evicted"].includes(cause)) return;
  const site = siteOf(cookie.domain);
  if (!isKept(site, (await getSettings()).keep)) return;
  const by = cause === "evicted" ? "browser (too many cookies)" : wiping.now ? "Forget Me" : "browser or another extension";
  const k = `${site}|${by}`;
  const e = (lost[k] = lost[k] || { site, by, count: 0, names: new Set() });
  e.count++;
  e.names.add(cookie.name);
  clearTimeout(lostTimer);
  lostTimer = setTimeout(() => {
    for (const [key, v] of Object.entries(lost)) {
      delete lost[key];
      log("whitelisted cookies deleted", { site: v.site, by: v.by, count: v.count, names: [...v.names].slice(0, 8).join(", ") });
    }
  }, 1500);
});
