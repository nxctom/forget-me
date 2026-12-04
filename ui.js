// Shared bits for the extension pages (settings page with its tabs, paused popup).
import { dotSVG } from "./dotfont.js";

export const $ = (id) => document.getElementById(id);
export const IN_EXTENSION = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);

// Outside the extension (page preview) use sample data.
export const api = IN_EXTENSION
  ? (cmd, extra = {}) => chrome.runtime.sendMessage({ cmd, ...extra })
  : (await import("./tools/mock.js")).mockApi;

export function logo(el) {
  el.replaceChildren(dotSVG("FORGET ME", { pitch: 5 }));
}

let toastTimer;
export function toast(text) {
  const t = $("toast");
  $("toastText").textContent = text;
  t.hidden = false;
  t.classList.remove("out");
  t.style.animation = "none";
  void t.offsetWidth;
  t.style.animation = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.add("out");
    setTimeout(() => (t.hidden = true), 170);
  }, 2400);
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// Shortcut row: shows the current shortcut and opens the browser's shortcut page.
export function renderShortcut(root, shortcut) {
  const kbd = root.querySelector(".kbd");
  kbd.textContent = shortcut ? shortcut.replace(/\+/g, " + ") : "Not set";
  kbd.classList.toggle("unset", !shortcut);
  root.querySelector("button").onclick = () => api("openShortcuts");
}

// Whitelist editor (Sites tab + guide): the list, and an "Add site" button that opens a dialog
// with a field and the sites open in tabs (kept up to date while the dialog is open).
// root holds ul.list and button.add-open. Returns refresh().
export function mountKeepEditor(root, onChange = () => {}) {
  const ul = root.querySelector("ul.list");
  const openBtn = root.querySelector(".add-open");

  const dlg = el("dialog", "sheet");
  dlg.setAttribute("aria-label", "Add a site");
  const head = el("div", "row head");
  const close = el("button", "x", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  head.append(el("div", "label", "Add a site"), close);
  const form = el("form", "add");
  const input = el("input");
  Object.assign(input, { type: "text", placeholder: "reddit.com", autocomplete: "off", spellcheck: false });
  input.setAttribute("aria-label", "Site address");
  const addBtn = el("button", "btn primary", "Add");
  addBtn.type = "submit";
  form.append(input, addBtn);
  const picksLabel = el("div", "label sub", "Open tabs");
  const picks = el("ul", "picks");
  const done = el("button", "btn", "Done");
  done.type = "button";
  const foot = el("div", "finish");
  foot.append(done);
  dlg.append(head, form, picksLabel, picks, foot);
  document.body.append(dlg);

  let keep = [];
  let open = []; // open sites not whitelisted yet

  const save = async (next) => {
    await api("save", { patch: { keep: next } });
    await refresh();
    onChange();
  };

  function renderList() {
    ul.replaceChildren();
    if (!keep.length) {
      ul.append(el("li", "empty", "None yet. Use Add site, or click the icon while you're on a site."));
      return;
    }
    for (const site of keep) {
      const li = el("li");
      const rm = el("button", "rm", "Remove");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${site}`);
      rm.onclick = async () => {
        await save(keep.filter((s) => s !== site));
        toast(`Will forget ${site}`);
      };
      li.append(el("span", "dot"), el("span", "site", site), rm);
      ul.append(li);
    }
  }

  function renderPicks() {
    const q = input.value.trim().toLowerCase();
    const shown = open.filter((s) => s.includes(q));
    picks.replaceChildren();
    if (!shown.length) {
      picks.append(el("li", "empty", open.length ? "No open tab matches." : "No other sites are open."));
      return;
    }
    for (const site of shown) {
      const b = el("button", "pick");
      b.type = "button";
      const i = q ? site.indexOf(q) : -1;
      const name = el("span", "site");
      if (i >= 0) name.append(site.slice(0, i), el("mark", "", site.slice(i, i + q.length)), site.slice(i + q.length));
      else name.textContent = site;
      b.append(name, el("span", "plus", "+"));
      b.setAttribute("aria-label", `Add ${site}`);
      b.onclick = () => add(site);
      const li = el("li");
      li.append(b);
      picks.append(li);
    }
  }

  async function loadOpen() {
    open = (await api("openSites")).filter((o) => !o.kept && !keep.includes(o.site)).map((o) => o.site);
    renderPicks();
  }

  async function add(site) {
    if (!site) return;
    const before = keep;
    await save([...keep, site]);
    const added = keep.find((s) => !before.includes(s));
    if (added) input.value = "";
    renderPicks();
    toast(added ? `Whitelisted ${added}` : "Already whitelisted or not a site");
  }

  async function refresh() {
    keep = (await api("state")).settings.keep;
    renderList();
    await loadOpen();
  }

  // keep the open-tabs list current while the dialog is open
  let timer;
  const onTabs = () => {
    clearTimeout(timer);
    timer = setTimeout(() => dlg.open && loadOpen(), 250);
  };
  if (IN_EXTENSION) {
    chrome.tabs.onCreated.addListener(onTabs);
    chrome.tabs.onUpdated.addListener((id, info) => (info.url || info.status === "complete") && onTabs());
    chrome.tabs.onRemoved.addListener(onTabs);
  }

  openBtn.onclick = async () => {
    input.value = "";
    await loadOpen();
    dlg.showModal();
    input.focus();
  };
  close.onclick = done.onclick = () => dlg.close();
  dlg.addEventListener("click", (e) => e.target === dlg && dlg.close()); // click on the backdrop
  input.addEventListener("input", renderPicks);
  form.onsubmit = (e) => {
    e.preventDefault();
    add(input.value.trim());
  };

  refresh();
  return refresh;
}
