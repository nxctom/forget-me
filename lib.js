// Shared logic. Only the background writes to storage (through its queue); pages ask it by message.

export const VERSION = chrome.runtime.getManifest().version;

// Queue: tasks run one at a time, so "read, modify, write" sequences never overwrite each other.
export function serial() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}

// ---------- Settings ----------

import { DEFAULTS } from "./defaults.js";
export { DEFAULTS };

export async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  const { types, syncBrowser, navGraceSec, sweepOnStartup, ...s } = settings; // v1.x used "types"
  // up to 2.10: sweepOnStartup on/off → wipeOn
  if (!s.wipeOn) s.wipeOn = sweepOnStartup === false ? "tab" : "both";
  const fromOld = types
    ? { cookies: types.cookies !== false, storage: types.localStorage !== false, cache: types.cache !== false }
    : {};
  return {
    ...DEFAULTS,
    ...s,
    keep: normalizeList(s.keep || []),
    wipe: { ...DEFAULTS.wipe, ...fromOld, ...(s.wipe || {}) },
  };
}

export const wipesOnTabClose = (s) => s.wipeOn !== "browser";
export const wipesOnStartup = (s) => s.wipeOn !== "tab";

export async function saveSettings(s) {
  await chrome.storage.local.set({ settings: s });
}

// ---------- Sites ----------

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go", "gob", "nom", "ltd", "plc", "sch"]);

// Rough guess of the registrable domain (eTLD+1) without the public suffix list.
export function siteOf(host) {
  host = (host || "").trim().toLowerCase().replace(/^\./, "").replace(/\.$/, "");
  if (!host) return "";
  if (host.includes(":") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes(".")) return host;
  const p = host.split(".");
  if (p.length >= 3 && p[p.length - 1].length === 2 && SECOND_LEVEL.has(p[p.length - 2])) {
    return p.slice(-3).join(".");
  }
  return p.slice(-2).join(".");
}

// Sites that share one sign-in. Whitelisting one of them keeps the whole group, because wiping
// any member (e.g. youtube.com or a country domain like google.ch) can end the shared session.
const LINKED = [
  (s) => s === "youtube.com" || /^google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(s),
  (s) => ["live.com", "microsoft.com", "microsoftonline.com", "office.com", "outlook.com"].includes(s),
  (s) => ["chatgpt.com", "openai.com"].includes(s),
];

function groupOf(site) {
  return LINKED.findIndex((t) => t(site));
}

// Is the site whitelisted, directly or through a linked site?
export function isKept(site, keep) {
  if (keep.includes(site)) return true;
  const g = groupOf(site);
  return g >= 0 && keep.some((k) => groupOf(k) === g);
}

export function parseUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

export function siteOfUrl(url) {
  const u = parseUrl(url || "");
  return u ? siteOf(u.hostname) : "";
}

export function normalizeEntry(entry) {
  entry = (entry || "").trim();
  if (!entry) return "";
  if (entry.includes("://")) return siteOfUrl(entry);
  return siteOf(entry.replace(/\/.*$/, ""));
}

export function normalizeList(list) {
  return [...new Set(list.map(normalizeEntry).filter(Boolean))].sort();
}

// excludeTabId: the tab being closed (in case the query still returns it)
export async function openSites(excludeTabId) {
  const sites = new Set();
  for (const t of await chrome.tabs.query({})) {
    if (t.id === excludeTabId) continue;
    for (const u of [t.url, t.pendingUrl]) {
      const s = siteOfUrl(u);
      if (s) sites.add(s);
    }
  }
  return sites;
}

// ---------- Log ----------

const logQ = serial();
const LOG_MAX = 200;

export function log(ev, data = {}) {
  return logQ(async () => {
    const { log = [] } = await chrome.storage.local.get("log");
    log.push({ t: Date.now(), ev, ...data });
    await chrome.storage.local.set({ log: log.slice(-LOG_MAX) });
  }).catch(() => {});
}

export function clearLog() {
  return logQ(() => chrome.storage.local.set({ log: [] }));
}

// ---------- Stats ----------

export async function addStats(sites, cookies) {
  const { stats = { sites: 0, cookies: 0, since: Date.now() } } = await chrome.storage.local.get("stats");
  stats.sites += sites;
  stats.cookies += cookies;
  await chrome.storage.local.set({ stats });
}

// ---------- Visited origins (for localStorage, IndexedDB, cache) ----------

const MAX_ORIGINS_PER_SITE = 80;

export async function recordOrigin(url) {
  const u = parseUrl(url);
  if (!u) return;
  const site = siteOf(u.hostname);
  const { origins = {} } = await chrome.storage.local.get("origins");
  const list = origins[site] || [];
  if (list.includes(u.origin)) return;
  list.push(u.origin);
  origins[site] = list.slice(-MAX_ORIGINS_PER_SITE);
  await chrome.storage.local.set({ origins });
}

function originsFor(site, recorded) {
  const set = new Set(recorded || []);
  const hosts = site.includes(".") && !/^\d+\.\d+\.\d+\.\d+$/.test(site) ? [site, "www." + site] : [site];
  for (const h of hosts) {
    set.add("https://" + h);
    set.add("http://" + h);
  }
  return [...set];
}

// ---------- Cookies ----------

async function allCookies() {
  let ids = [];
  try {
    ids = (await chrome.cookies.getAllCookieStores()).map((s) => s.id);
  } catch {
    /* ignore */
  }
  if (!ids.length) ids = [undefined];
  const out = [];
  for (const storeId of ids) {
    const q = storeId ? { storeId } : {};
    try {
      out.push(...(await chrome.cookies.getAll({ ...q, partitionKey: {} }))); // partitioned ones too
    } catch {
      out.push(...(await chrome.cookies.getAll(q)));
    }
  }
  return out;
}

// The cookie's own site, plus the top-level site it is partitioned under (third-party partitioned cookies).
function cookieSites(c) {
  const out = [siteOf(c.domain)];
  const top = c.partitionKey && c.partitionKey.topLevelSite;
  if (top) out.push(siteOfUrl(top));
  return out;
}

export async function removeCookie(c) {
  const url = (c.secure ? "https://" : "http://") + c.domain.replace(/^\./, "") + c.path;
  const details = { url, name: c.name, storeId: c.storeId };
  if (c.partitionKey) details.partitionKey = c.partitionKey;
  try {
    await chrome.cookies.remove(details);
    return true;
  } catch {
    return false;
  }
}

// ---------- Wiping ----------

function dataTypes(wipe) {
  const t = {};
  if (wipe.cookies) t.cookies = true;
  if (wipe.storage) Object.assign(t, { localStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true, fileSystems: true });
  if (wipe.cache) t.cache = true;
  return t;
}

// Wipes the data of the given sites (no open-tab or whitelist checks).
// True while Forget Me itself is deleting data (used to tell who removed a cookie).
export const wiping = { now: 0 };

export async function wipeSites(sites, settings) {
  wiping.now++;
  try {
    return await wipeSitesNow(sites, settings);
  } finally {
    setTimeout(() => wiping.now--, 800);
  }
}

async function wipeSitesNow(sites, settings) {
  const target = new Set(sites);
  const res = {};
  for (const s of sites) res[s] = { cookies: 0, origins: 0 };
  const errors = [];

  if (settings.wipe.cookies) {
    for (const c of await allCookies()) {
      const hit = cookieSites(c).find((s) => target.has(s));
      if (hit && (await removeCookie(c))) res[hit].cookies++;
    }
  }

  const { origins = {} } = await chrome.storage.local.get("origins");
  const types = dataTypes(settings.wipe);
  for (const s of sites) {
    const list = originsFor(s, origins[s]);
    res[s].origins = list.length;
    if (Object.keys(types).length) {
      try {
        await chrome.browsingData.remove({ origins: list }, types);
      } catch (e) {
        errors.push(`${s}: ${(e && e.message) || e}`);
      }
    }
    delete origins[s];
  }
  await chrome.storage.local.set({ origins });
  return { res, error: errors.join("; ") || null };
}

// Sites we hold data for (cookies or visited origins) that are neither open nor remembered.
// open: sites to protect (default: every open tab); extra: sites to include even without known data.
export async function closedSites(settings, open, extra = []) {
  open = open || (await openSites());
  const known = new Set(extra);
  for (const c of await allCookies()) for (const s of cookieSites(c)) if (s) known.add(s);
  const { origins = {} } = await chrome.storage.local.get("origins");
  for (const s of Object.keys(origins)) known.add(s);
  return [...known].filter((s) => !isKept(s, settings.keep) && !open.has(s)).sort();
}

// ---------- Browser deleting site data on exit ----------
// With "Delete data sites have saved when you close all windows" on, the browser also wipes
// remembered sites on exit. Exceptions set by an extension don't help (Helium ignores them on
// exit, verified by a test); only an exception added in the browser's own settings does.

export async function browserClearsOnExit() {
  if (!chrome.contentSettings || !chrome.contentSettings.cookies) return false;
  try {
    const r = await chrome.contentSettings.cookies.get({ primaryUrl: "https://forget-me-probe.invalid/" });
    return !!r && r.setting === "session_only";
  } catch {
    return false;
  }
}
