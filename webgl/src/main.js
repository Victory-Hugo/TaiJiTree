import { installBench } from "./bench.js";
import { startGui, NEW_PROJECT_KEY } from "./gui.js";
import { loadDemo } from "./demo.js";
import { loadShowcase } from "./showcase.js";
import { getLang, onLang } from "./i18n.js";

document.documentElement.lang = getLang();
onLang((lang) => (document.documentElement.lang = lang));
const gui = startGui(document, { body: document.body });
window.taijitree = gui.app;
window.taijitreeViewer = gui.viewer;
window.taijitreeGui = gui;
installBench(gui.app);
let blank = false;
try {
  blank = sessionStorage.getItem(NEW_PROJECT_KEY) === "1";
  sessionStorage.removeItem(NEW_PROJECT_KEY);
} catch {}
if (!blank) gui.run(() => new URLSearchParams(location.search).has("legacyFixture") ? loadDemo(gui.app) : loadShowcase(gui.app));
