// Popup shown instead of the toggle while auto-wipe is off.
import { dotSVG } from "./dotfont.js";
import { $, api } from "./ui.js";

$("title").append(dotSVG("PAUSED", { pitch: 4 }));
$("on").onclick = async () => {
  await api("save", { patch: { enabled: true } });
  window.close();
};
$("settings").onclick = () => {
  chrome.runtime.openOptionsPage();
  window.close();
};
