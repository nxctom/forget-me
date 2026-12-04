// Sample data for previewing the extension pages outside the extension (development only).
const now = Date.now();
const state = {
  version: "1.0.0",
  allUrls: true,
  clearsOnExit: false,
  settings: {
    enabled: true,
    keep: ["github.com", "notion.so", "reddit.com", "wikipedia.org"],
    wipe: { cookies: true, storage: true, cache: true },
    wipeOn: "both",
    closeDelaySec: 2,
    forgetOnQuit: false,
  },
  stats: { sites: 1234, cookies: 238598, since: now - 86400000 * 12 },
  shortcut: "Alt+Shift+F",
  pending: { "seznam.cz": { due: now + 24000 } },
  log: [
    { t: now - 90000, ev: "service worker start", version: "1.0.0" },
    { t: now - 60000, ev: "scheduled", site: "seznam.cz", in: "30 s", trigger: "left for google.com" },
    { t: now - 40000, ev: "tab closed", site: "google.com", note: "site still has other tabs" },
    { t: now - 20000, ev: "scheduled", site: "imdb.com", in: "2 s", trigger: "site closed" },
    { t: now - 18000, ev: "wiped", site: "imdb.com", cookies: 23, origins: 6, ms: 140 },
    { t: now - 5000, ev: "remember", site: "reddit.com" },
  ],
};
const open = ["github.com", "google.com", "reddit.com", "youtube.com", "dribbble.com", "figma.com"];

export async function mockApi(cmd, extra = {}) {
  if (cmd === "state") return structuredClone(state);
  if (cmd === "openSites") return open.map((site) => ({ site, kept: state.settings.keep.includes(site) }));
  if (cmd === "setKeep") {
    const set = new Set(state.settings.keep);
    extra.kept ? set.add(extra.site) : set.delete(extra.site);
    state.settings.keep = [...set].sort();
    return extra.kept;
  }
  if (cmd === "save") {
    Object.assign(state.settings, extra.patch);
    state.settings.keep = [...new Set(state.settings.keep.map((s) => s.trim().toLowerCase()).filter(Boolean))].sort();
    return state.settings;
  }
  if (cmd === "sweep") return { sites: 3, cookies: 41 };
  if (cmd === "clearLog") state.log = [];
  return null;
}
