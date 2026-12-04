import { dotSVG, dotMatrix } from "./dotfont.js";
import { iconPixels } from "./icon.js";
import { DEFAULTS } from "./defaults.js";
import { $, api, IN_EXTENSION, logo, toast, mountKeepEditor, renderShortcut } from "./ui.js";

let state = null;

// ---------- Tabs (hash routing: #settings, #sites, …) ----------
const TABS = ["sites", "settings", "guide", "backup", "diagnostics", "about"];

function showTab() {
  const name = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "sites";
  for (const t of TABS) $("tab-" + t).hidden = t !== name;
  for (const a of document.querySelectorAll("[data-tab]")) {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (name === "diagnostics" && state) renderLog(state.log);
  if (name === "guide" || name === "settings") runChecks();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", showTab);

// ---------- Power button (header) ----------
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let powered = null;
function setPower(on) {
  if (on === powered) return;
  powered = on;
  document.body.classList.toggle("off", !on);
  const b = $("enabled");
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Auto-wipe is on. Click to pause." : "Auto-wipe is paused. Click to turn on.";
  const c = $("powerIcon");
  c.getContext("2d").putImageData(new ImageData(iconPixels(c.width, on ? "forget" : "off"), c.width, c.height), 0, 0);
  if (!on && !reduceMotion) sparks.start();
  else sparks.stop();
}

// While paused, red dots on a dot grid drift into the button, as if it wants to power up.
const sparks = (() => {
  const cv = $("sparks");
  const ctx = cv.getContext("2d");
  const W = cv.width, C = W / 2, GRID = 6;
  let parts = [], raf = 0, last = 0, acc = 0;
  const red = getComputedStyle(document.documentElement).getPropertyValue("--red").trim() || "#d71921";
  function frame(t) {
    const dt = Math.min(50, t - (last || t));
    last = t;
    acc += dt * ($("enabled").matches(":hover") ? 2.5 : 1);
    while (acc > 110) {
      acc -= 110;
      parts.push({ a: Math.random() * Math.PI * 2, life: 0, dur: 1400 + Math.random() * 800 });
    }
    ctx.clearRect(0, 0, W, W);
    ctx.fillStyle = red;
    parts = parts.filter((p) => (p.life += dt) < p.dur);
    for (const p of parts) {
      const k = p.life / p.dur;
      const r = 70 - 36 * (1 - (1 - k) ** 2); // from the edge into the button, slowing down
      const x = Math.round((C + Math.cos(p.a) * r) / GRID) * GRID;
      const y = Math.round((C + Math.sin(p.a) * r) / GRID) * GRID;
      ctx.globalAlpha = Math.sin(Math.PI * k) * 0.85;
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    raf = requestAnimationFrame(frame);
  }
  return {
    start() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } },
    stop() { cancelAnimationFrame(raf); raf = 0; parts = []; ctx.clearRect(0, 0, W, W); },
  };
})();

// ---------- Static rendering ----------
// browser checks: same rows in Settings and in the guide
for (const box of document.querySelectorAll(".browser-checks")) box.append($("checksTpl").content.cloneNode(true));
logo($("logo"));
// Logo doubles as the on/off display: dots light up left to right, "ME" in red while on.
{
  const meFrom = dotMatrix("FORGET ME").cols[7][0];
  for (const c of $("logo").querySelectorAll("circle")) {
    const x = (Number(c.getAttribute("cx")) - 2.5) / 5;
    c.style.setProperty("--x", x);
    if (x >= meFrom) c.classList.add("me");
  }
}
for (const el of document.querySelectorAll("[data-n]")) el.append(dotSVG(el.dataset.n, { pitch: 5 }));
for (const c of document.querySelectorAll("canvas[data-icon]")) {
  const size = c.width;
  c.getContext("2d").putImageData(new ImageData(iconPixels(size, c.dataset.icon), size, size), 0, 0);
}
// two editors (Sites tab, guide): a change in one refreshes the other
const editors = [...document.querySelectorAll(".keep-editor")].map((root, i) =>
  mountKeepEditor(root, () => editors.forEach((r, j) => j !== i && r())),
);
const refreshEditors = () => editors.forEach((r) => r());

// 999 · 1.2K · 238K · 1.2M · 24M
function compact(n) {
  const unit = (v, u) => (v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v))) + u;
  if (n < 1000) return String(n);
  if (n < 999500) return unit(n / 1000, "K");
  return unit(Math.min(n / 1e6, 999), "M");
}

function digits(el, n) {
  const s = compact(n);
  const pad = Math.max(3, s.length);
  el.replaceChildren(dotSVG(s.padStart(pad, "0"), { pitch: 6, ghost: true, dimChars: pad - s.length }));
}

const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmtSec = (s) => (s >= 60 ? `${s / 60} min` : `${s} s`);
const RED = new Set(["wiped", "cleanup", "error"]);
const MUTE = new Set(["service worker start", "tab closed", "skipped", "cancelled"]);

function renderLog(entries) {
  const ol = $("log");
  ol.replaceChildren();
  const list = entries.slice(-120).reverse();
  if (!list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Nothing yet. Close a site and come back.";
    ol.append(li);
    return;
  }
  for (const e of list) {
    const { t, ev, ...rest } = e;
    const li = document.createElement("li");
    const tm = document.createElement("span");
    tm.className = "tm";
    tm.textContent = fmtTime(t);
    const evEl = document.createElement("span");
    evEl.className = "ev" + (RED.has(ev) ? " red" : MUTE.has(ev) ? " mute" : "");
    evEl.textContent = ev;
    const d = document.createElement("span");
    d.className = "d";
    if (rest.site) {
      const b = document.createElement("b");
      b.textContent = rest.site;
      d.append(b);
      delete rest.site;
      if (Object.keys(rest).length) d.append("  ");
    }
    d.append(Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join(" · "));
    li.append(tm, evEl, d);
    ol.append(li);
  }
}

// Guide step 04: text follows the current settings
function renderHow(s) {
  const onTab = s.wipeOn !== "browser", onQuit = s.wipeOn !== "tab";
  const rows = [
    ["Close a tab", onTab ? `The site is wiped ${fmtSec(s.closeDelaySec)} later, once no other tab has it open.` : "Nothing yet. It's wiped at the next browser start."],
    ["Go to another site in the tab", onTab ? `The site you left is wiped ${fmtSec(Math.max(30, s.closeDelaySec))} later, unless you come back.` : "Nothing yet. It's wiped at the next browser start."],
    ["Close the browser", !onQuit
      ? "Nothing extra. Sites still open in tabs keep their data."
      : s.forgetOnQuit
        ? "At the next start, every site that isn't whitelisted is wiped, tabs left open too."
        : "At the next start, sites in closed tabs are wiped. Tabs left open keep their data."],
    ["Click the icon", "Whitelist or forget the site."],
    ["Right-click the icon", "Wipe now, clean up, pause."],
  ];
  if (!s.enabled) rows.unshift(["Auto-wipe is off", "Nothing below happens until you turn it on."]);
  $("how").replaceChildren(
    ...rows.map(([a, b]) => {
      const li = document.createElement("li");
      const bb = document.createElement("b");
      bb.textContent = a;
      const sp = document.createElement("span");
      sp.textContent = b;
      li.append(bb, sp);
      return li;
    }),
  );
}

function render() {
  const s = state.settings;
  $("ver").textContent = "v" + state.version;
  setPower(s.enabled);
  // Behavior: the delay only matters for tab closes, the open-tabs choice only for browser closes
  const onTab = s.wipeOn !== "browser", onQuit = s.wipeOn !== "tab";
  $("wipeOn").value = s.wipeOn;
  $("closeDelaySec").value = String(s.closeDelaySec);
  $("quitTabs").value = s.forgetOnQuit ? "all" : "closed";
  $("closeDelaySec").disabled = !onTab;
  $("quitTabs").disabled = !onQuit;
  $("rowDelay").classList.toggle("disabled", !onTab);
  $("rowQuit").classList.toggle("disabled", !onQuit);
  $("quitNote").textContent = s.forgetOnQuit
    ? "Tabs left open are wiped too, so the browser reopens them signed out. Happens at the next browser start."
    : "Tabs left open keep their data, so tabs the browser reopens stay signed in. Happens at the next browser start.";
  for (const b of document.querySelectorAll("[data-wipe]")) b.checked = !!s.wipe[b.dataset.wipe];
  $("permWarn").hidden = state.allUrls;
  $("exitWarn").hidden = !state.clearsOnExit;
  digits($("statSites"), state.stats.sites || 0);
  const since = `Since ${state.stats.since ? fmtDate(state.stats.since) : "install"}`;
  $("statSince").textContent = $("statSince2").textContent = since;
  digits($("statCookies"), state.stats.cookies || 0);
  $("keepCount").textContent = s.keep.length || "";
  const what = Object.entries({ cookies: "cookies", storage: "storage", cache: "cache" }).filter(([k]) => s.wipe[k]).map(([, v]) => v);
  $("powerHint").textContent = !s.enabled ? "Paused · Turn on" : what.length ? "Wiping " + what.join(" · ") : "Nothing selected to wipe";
  for (const row of document.querySelectorAll(".shortcut")) renderShortcut(row, state.shortcut);
  renderHow(s);
  if (!$("tab-diagnostics").hidden) renderLog(state.log);

  const pend = Object.entries(state.pending || {});
  $("pending").hidden = !pend.length;
  $("pending").textContent = pend.length
    ? "Waiting to be wiped: " + pend.map(([site, p]) => `${site} (in ${Math.max(0, Math.round((p.due - Date.now()) / 1000))} s)`).join(", ")
    : "";
}

async function load() {
  state = await api("state");
  render();
  return state;
}

async function save(patch) {
  const r = await api("save", { patch });
  if (r && r.error) return toast("Error: " + r.error);
  await load();
}

// ---------- Controls ----------
$("enabled").onclick = () => save({ enabled: !state.settings.enabled });
$("wipeOn").onchange = (e) => save({ wipeOn: e.target.value });
$("closeDelaySec").onchange = (e) => save({ closeDelaySec: Number(e.target.value) });
$("quitTabs").onchange = (e) => save({ forgetOnQuit: e.target.value === "all" });
for (const b of document.querySelectorAll("[data-wipe]")) {
  b.onchange = () => save({ wipe: { ...state.settings.wipe, [b.dataset.wipe]: b.checked } });
}
for (const b of document.querySelectorAll("[data-open]")) {
  b.onclick = (e) => {
    e.preventDefault();
    const page = b.dataset.open;
    if (page === "extension") api("openExtensionDetails");
    else api("openBrowserSettings", { page });
  };
}

$("sweep").onclick = async () => {
  const r = await api("sweep");
  await load();
  refreshEditors();
  toast(`Cleaned up ${r.sites} sites, ${r.cookies} cookies`);
};

// ---------- Guide checks ----------
function setCheck(name, ok, note) {
  for (const el of document.querySelectorAll(`[data-check="${name}"]`)) {
    el.classList.toggle("ok", ok);
    el.classList.toggle("bad", !ok);
    el.querySelector(".state").textContent = ok ? "✓" : "!";
    el.querySelector("small").textContent = note;
  }
}

async function runChecks() {
  const st = await load();
  setCheck("access", st.allUrls, st.allUrls ? "Done." : "Needed, or nothing gets wiped.");
  setCheck("siteData", !st.clearsOnExit, st.clearsOnExit ? "Set to delete on close. Switch it to Allow." : "Done.");
}
// re-check when coming back from the browser settings
const checksShown = () => !$("tab-guide").hidden || !$("tab-settings").hidden;
window.addEventListener("focus", () => checksShown() && runChecks());
document.addEventListener("visibilitychange", () => !document.hidden && checksShown() && runChecks());

// ---------- Rating (About) ----------
$("rateGo").onclick = () => api("rate", { answer: "yes" });

// ---------- Backup ----------
$("export").onclick = () => {
  const data = { app: "forget-me", version: state.version, exported: new Date().toISOString(), settings: state.settings };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = `forget-me-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Exported");
};

$("import").onclick = () => $("importFile").click();
$("importFile").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const src = data && data.app === "forget-me" ? data.settings : null;
    if (!src || typeof src !== "object") throw new Error("not a Forget Me backup");
    // take only known settings, with the right types
    const patch = {};
    for (const [k, def] of Object.entries(DEFAULTS)) {
      const v = src[k];
      if (v === undefined) continue;
      if (Array.isArray(def) ? Array.isArray(v) && v.every((x) => typeof x === "string") : typeof v === typeof def) patch[k] = v;
    }
    if (patch.wipe) patch.wipe = { ...DEFAULTS.wipe, ...Object.fromEntries(Object.entries(patch.wipe).filter(([k, v]) => k in DEFAULTS.wipe && typeof v === "boolean")) };
    if ("closeDelaySec" in patch && ![2, 30, 120].includes(patch.closeDelaySec)) delete patch.closeDelaySec;
    if ("wipeOn" in patch && !["tab", "browser", "both"].includes(patch.wipeOn)) delete patch.wipeOn;
    await save(patch);
    refreshEditors();
    toast(`Imported ${(patch.keep || []).length} whitelisted sites`);
  } catch (err) {
    toast("Import failed: " + err.message);
  }
};

// ---------- Diagnostics ----------
$("clearLog").onclick = async () => {
  await api("clearLog");
  await load();
};
$("copyLog").onclick = async () => {
  const text = state.log
    .map(({ t, ev, ...rest }) => `${new Date(t).toISOString()}  ${ev}  ${JSON.stringify(rest)}`)
    .join("\n");
  await navigator.clipboard.writeText(`Forget Me v${state.version}\n${text}`);
  toast("Log copied");
};

if (IN_EXTENSION) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.log || changes.settings || changes.stats) load();
    if (changes.settings) refreshEditors();
  });
}

await load();
showTab();
