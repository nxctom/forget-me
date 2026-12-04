// Toast injected into the page via chrome.scripting. The function must be self-contained
// (it gets serialized), no outside references. No innerHTML because of Trusted Types.

export function showToast(o) {
  const ID = "forget-me-toast";
  document.getElementById(ID)?.remove();

  const host = document.createElement("div");
  host.id = ID;
  host.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    .t { box-sizing: border-box; display: flex; gap: 14px; align-items: flex-start;
      min-width: 260px; max-width: 360px; padding: 14px 18px 14px 16px;
      background: #000; color: #fff; border: 1px solid #262626; border-radius: 20px;
      box-shadow: 0 12px 40px rgba(0,0,0,.35);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      transform-origin: top right; cursor: default;
      animation: in 260ms cubic-bezier(.23, 1, .32, 1) both; }
    .t.out { animation: out 160ms ease-in both; }
    .led { flex: none; width: 10px; height: 10px; margin-top: 4px; border-radius: 50%; background: #d71921; }
    .led.keep { background: #34c759; box-shadow: 0 0 0 3px rgba(52,199,89,.22); }
    .lab { font: 600 11px/1 ui-monospace, "Cascadia Mono", Consolas, monospace; letter-spacing: .14em;
      text-transform: uppercase; color: #8c8c8c; margin-bottom: 9px; }
    svg { display: block; max-width: 290px; height: auto; }
    circle { fill: #fff; }
    .sub { margin-top: 9px; color: #b3b3b3; }
    .ask { margin-top: 14px; padding-top: 14px; border-top: 1px solid #262626; }
    .ask b { display: block; font-weight: 600; color: #fff; }
    .ask p { margin: 4px 0 12px; color: #b3b3b3; }
    .btns { display: flex; gap: 8px; justify-content: flex-end; }
    button { font: 600 11px/1 ui-monospace, "Cascadia Mono", Consolas, monospace; letter-spacing: .12em;
      text-transform: uppercase; color: #fff; background: transparent; border: 1px solid #2c2c2c;
      border-radius: 99px; padding: 10px 16px; cursor: pointer; }
    button:hover { background: #1c1c1c; }
    button.primary { background: #d71921; border-color: #d71921; }
    button.primary:hover { background: #e0434a; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    @keyframes in { from { opacity: 0; transform: translateY(-8px) scale(.96); } }
    @keyframes out { to { opacity: 0; transform: translateY(-4px) scale(.98); } }
    @media (prefers-reduced-motion: reduce) {
      .t { animation: fade 160ms ease-out both; } .t.out { animation: fadeout 120ms ease-in both; }
      @keyframes fade { from { opacity: 0; } } @keyframes fadeout { to { opacity: 0; } }
    }`;

  const box = document.createElement("div");
  box.className = "t";
  box.setAttribute("role", "status");
  box.setAttribute("aria-live", "polite");

  const led = document.createElement("span");
  led.className = "led" + (o.tone === "keep" ? " keep" : "");

  const txt = document.createElement("div");
  const lab = document.createElement("div");
  lab.className = "lab";
  lab.textContent = o.label;
  txt.append(lab);

  if (o.matrix) {
    const NS = "http://www.w3.org/2000/svg";
    const p = 3;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${o.matrix.w * p} ${o.matrix.h * p}`);
    svg.setAttribute("width", o.matrix.w * p);
    svg.setAttribute("height", o.matrix.h * p);
    svg.setAttribute("aria-label", o.text || "");
    for (const [x, y] of o.matrix.on) {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", x * p + p / 2);
      c.setAttribute("cy", y * p + p / 2);
      c.setAttribute("r", p * 0.4);
      svg.append(c);
    }
    txt.append(svg);
  }
  if (o.sub) {
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = o.sub;
    txt.append(sub);
  }
  // optional question with two buttons (rating prompt); answers go to the service worker
  if (o.ask) {
    const ask = document.createElement("div");
    ask.className = "ask";
    const t = document.createElement("b");
    t.textContent = o.ask.title;
    const p = document.createElement("p");
    p.textContent = o.ask.text;
    const btns = document.createElement("div");
    btns.className = "btns";
    for (const [answer, label, cls] of [["later", o.ask.no, ""], ["yes", o.ask.yes, "primary"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        chrome.runtime.sendMessage({ cmd: "rate", answer });
        close();
      });
      btns.append(b);
    }
    ask.append(t, p, btns);
    txt.append(ask);
    box.setAttribute("role", "dialog");
    box.removeAttribute("aria-live");
  }
  box.append(led, txt);
  root.append(style, box);
  (document.body || document.documentElement).append(host);

  let timer;
  const close = () => {
    box.classList.add("out");
    box.addEventListener("animationend", () => host.remove(), { once: true });
    setTimeout(() => host.remove(), 400);
  };
  const arm = () => (timer = setTimeout(close, o.ask ? 20000 : o.duration || 2800));
  box.addEventListener("mouseenter", () => clearTimeout(timer));
  box.addEventListener("mouseleave", arm);
  if (!o.ask) box.addEventListener("click", close);
  arm();
}
