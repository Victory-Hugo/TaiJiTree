import { startGui, NEW_PROJECT_KEY } from "./gui.js";
import { setupHelp, hasExample } from "./help.js";
import { loadDemo, loadScientificExample } from "./demo.js";
import { loadShowcase } from "./showcase.js";
import { getLang, onLang } from "./i18n.js";

document.documentElement.lang = getLang();
onLang((lang) => (document.documentElement.lang = lang));
setupHelp();
startStudio();

function startStudio() {
  let dirty = false;
  const gui = startGui(document, { body: document.body, onChange: () => { dirty = true; } });
  if (!gui) return;
  document.getElementById("loadExample").addEventListener("click", event => {
    if (dirty && !window.confirm(getLang() === "en" ? "Replace unsaved changes with the example?" : "用示例替换未保存的修改？")) {
      event.stopImmediatePropagation();
    }
  }, true);
  window.taijitree = gui.app;
  window.taijitreeViewer = gui.viewer;
  window.taijitreeGui = gui;

  let blank = false;
  try {
    blank = sessionStorage.getItem(NEW_PROJECT_KEY) === "1";
    sessionStorage.removeItem(NEW_PROJECT_KEY);
  } catch {}
  const query = new URLSearchParams(location.search);
  const id = query.get("example");
  if (!blank) {
    gui.run(() => {
      if (id === "phylogeo") return gui.loadPhylogeo();
      if (id && hasExample(id) && id !== "showcase") return loadScientificExample(gui.app, id);
      if (id === null && query.has("legacyFixture")) return loadDemo(gui.app);
      return loadShowcase(gui.app);
    }).then(() => {
      dirty = false;
      if (id !== null && !hasExample(id)) window.alert(getLang() === "en" ? "Unknown example. Showing the default plot." : "示例不存在，已打开默认图。");
    });
  }
  window.addEventListener("beforeunload", event => {
    if (dirty && !blankRequested()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  function blankRequested() {
    try { return sessionStorage.getItem(NEW_PROJECT_KEY) === "1"; } catch { return false; }
  }
}
