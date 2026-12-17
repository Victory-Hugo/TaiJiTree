import { placePopup, swatchCss } from "./selectmenu.js";
import { insertStop, levelPaletteOf, matchLevels, startPalette, validHex } from "./palettecustom.js";
import { colorValue, setColorValue } from "./colorpicker.js";

const ROW = 30;
const VIEW_ROWS = 8;
const MIN_STOPS = 2;

const el = (tag, cls, props) => Object.assign(Object.assign(document.createElement(tag), cls ? { className: cls } : {}), props);

// Popover for editing the colours of one mapping: one colour per category (searchable, only the visible rows are built),
// or the control points of a gradient. Every edit is passed to `apply` as a patch of the mapping spec ({ palette } / { naColor }).
export function installColorEditor(root, body, { t, library = null }) {
  const pop = el("div", "pal-edit glass");
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  body.append(pop);

  let s = null;
  let queued = 0;

  const send = () => s.opts.apply({ palette: s.kind === "continuous" ? [...s.draft] : { ...s.draft } });
  // Colour drags fire an input event per pointer move; the mapping is recomputed at most once per frame.
  const schedule = () => {
    queued ||= requestAnimationFrame(() => ((queued = 0), s && send()));
  };
  const commit = () => {
    cancelAnimationFrame(queued);
    queued = 0;
    send();
  };
  const flush = () => queued && commit();

  // One line: [label] colour swatch, HEX field, restore button. `get` / `set` / `restore` are bound by the caller.
  // Gradient stops stay opaque: R's colorRampPalette() drops the alpha of its colours.
  function colorLine({ label, title, get, restoreTo, set, restoreTip, opaque = false }) {
    const line = el("div", "pe-row");
    const name = el("span", "pe-name", { textContent: label, title: title ?? label });
    const sw = el("input", "pe-sw", { type: "color" });
    if (opaque) sw.dataset.opaque = "";
    sw.setAttribute("aria-label", label);
    const hex = el("input", "pe-hex", { type: "text", value: get().toUpperCase(), maxLength: opaque ? 7 : 9, spellcheck: false, autocomplete: "off" });
    hex.setAttribute("aria-label", `${label} HEX`);
    const undo = el("button", "pe-undo", { type: "button", textContent: "↺", title: restoreTip ?? t("pal.restore") });
    undo.setAttribute("aria-label", restoreTip ?? t("pal.restore"));
    const sync = () => {
      const now = get();
      setColorValue(sw, now);
      if (document.activeElement !== hex && root.activeElement !== hex) hex.value = now.toUpperCase();
      hex.classList.remove("invalid");
      hex.removeAttribute("title");
      undo.hidden = restoreTo() === now.toUpperCase();
    };
    sw.addEventListener("input", () => (set(colorValue(sw)), sync()));
    hex.addEventListener("input", () => {
      const read = validHex(hex.value);
      const v = read && (!opaque || read.length === 7) ? read : null;
      hex.classList.toggle("invalid", !v);
      if (v) (set(v), sync());
      else hex.title = t("pal.invalidHex");
    });
    hex.addEventListener("blur", () => {
      if (!s) return;
      hex.value = get().toUpperCase();
      hex.classList.remove("invalid");
    });
    hex.addEventListener("keydown", (e) => e.key === "Enter" && hex.blur());
    undo.addEventListener("click", () => (set(restoreTo()), sync(), (hex.value = get().toUpperCase())));
    sync();
    line.append(name, sw, hex, undo);
    return line;
  }

  function naLine() {
    const { opts } = s;
    return colorLine({
      label: t("pal.na"),
      get: () => s.na,
      restoreTo: () => opts.naDefault.toUpperCase(),
      set: (c) => {
        s.na = c;
        opts.apply({ naColor: c });
      },
    });
  }

  function header(count, text = s.opts.title ?? t(s.kind === "continuous" ? "pal.titleGradient" : "pal.titleLevels")) {
    const bar = el("div", "pe-head");
    if (s.opts.back) {
      const back = el("button", "pe-back", { type: "button", textContent: "‹", title: t("pal.back") });
      back.setAttribute("aria-label", t("pal.back"));
      const to = s.opts.back;
      back.addEventListener("click", () => to());
      bar.append(back);
    }
    const title = el("strong", "", { textContent: text, title: text });
    const close = el("button", "pe-close", { type: "button", textContent: "×", title: t("pal.close") });
    close.setAttribute("aria-label", t("pal.close"));
    close.addEventListener("click", () => closePop(true));
    bar.append(title, count == null ? "" : el("span", "pe-count", { textContent: count }), close);
    return bar;
  }

  function renderDiscrete() {
    const { levels } = s.opts;
    const head = header(String(levels.length));
    if (!levels.length) {
      pop.replaceChildren(head, el("p", "pe-empty", { textContent: t("pal.noLevels") }), naLine());
      return;
    }
    const search = el("input", "pe-search", { type: "search", placeholder: t("pal.search"), spellcheck: false, autocomplete: "off" });
    search.setAttribute("aria-label", t("pal.search"));
    const list = el("div", "pe-list");
    const spacer = el("div", "pe-spacer");
    list.append(spacer);
    let shown = levels;
    let first = -1;
    let last = -1;
    const lineOf = (l) =>
      colorLine({
        label: l.label,
        get: () => s.draft[l.label] ?? "#000000",
        restoreTo: () => (s.baseline[l.label] ?? "#000000").toUpperCase(),
        set: (c) => {
          s.draft[l.label] = c;
          schedule();
        },
      });
    function paint(force) {
      const top = Math.floor(list.scrollTop / ROW);
      const a = Math.max(0, top - 2);
      const b = Math.min(shown.length, top + VIEW_ROWS + 3);
      if (!force && a === first && b === last) return;
      first = a;
      last = b;
      for (const r of list.querySelectorAll(".pe-row")) r.remove();
      for (let i = a; i < b; i++) {
        const line = lineOf(shown[i]);
        line.style.top = `${i * ROW}px`;
        list.append(line);
      }
    }
    function filter() {
      shown = matchLevels(levels, search.value);
      spacer.style.height = `${shown.length * ROW}px`;
      list.style.height = `${Math.max(1, Math.min(shown.length, VIEW_ROWS)) * ROW}px`;
      list.scrollTop = 0;
      list.toggleAttribute("data-empty", !shown.length);
      paint(true);
    }
    search.addEventListener("input", filter);
    list.addEventListener("scroll", () => paint(false));
    const foot = el("div", "pe-foot");
    const restoreAll = el("button", "pe-restore-all", { type: "button", textContent: t("pal.restoreAll") });
    restoreAll.addEventListener("click", () => {
      s.draft = Object.assign(Object.create(null), s.baseline);
      commit();
      paint(true);
    });
    foot.append(restoreAll, ...saveAs(foot));
    pop.replaceChildren(head, search, naLine(), list, foot);
    filter();
  }

  function renderContinuous() {
    const head = header(null);
    const bar = el("div", "pe-bar");
    const list = el("div", "pe-stops");
    const paintBar = () => (bar.style.background = swatchCss(s.draft, "continuous"));
    const edited = () => {
      paintBar();
      schedule();
    };
    function build() {
      list.replaceChildren();
      s.draft.forEach((_, i) => {
        const line = colorLine({
          label: t("pal.stop", { n: i + 1 }),
          opaque: true,
          get: () => s.draft[i],
          restoreTo: () => (s.baseline[i] ?? s.draft[i]).toUpperCase(),
          set: (c) => {
            s.draft[i] = c;
            edited();
          },
        });
        const add = el("button", "pe-add", { type: "button", textContent: "+", title: t("pal.addStop") });
        add.setAttribute("aria-label", t("pal.addStop"));
        add.addEventListener("click", () => {
          s.draft = insertStop(s.draft, i);
          commit();
          paintBar();
          build();
        });
        const del = el("button", "pe-del", { type: "button", textContent: "−", title: t("pal.removeStop"), disabled: s.draft.length <= MIN_STOPS });
        del.setAttribute("aria-label", t("pal.removeStop"));
        del.addEventListener("click", () => {
          s.draft.splice(i, 1);
          s.baseline = s.draft.slice();
          commit();
          paintBar();
          build();
        });
        line.append(add, del);
        list.append(line);
      });
    }
    const foot = el("div", "pe-foot");
    const restoreAll = el("button", "pe-restore-all", { type: "button", textContent: t("pal.restoreAll") });
    restoreAll.addEventListener("click", () => {
      s.draft = s.baseline.slice();
      commit();
      paintBar();
      build();
    });
    foot.append(restoreAll, ...saveAs(foot));
    pop.replaceChildren(head, bar, list, naLine(), foot);
    paintBar();
    build();
  }

  // "Save as palette": the colours being edited, of every listed level and the missing values, become a named palette of the library.
  function saveAs(foot) {
    if (!library || s.opts.libraryId) return [];
    const btn = el("button", "pe-save", { type: "button", textContent: t("pal.saveAs") });
    const note = el("span", "pe-note", { role: "status" });
    btn.addEventListener("click", () => {
      const kind = s.kind === "continuous" ? "continuous" : "discrete";
      const name = el("input", "pe-name-input", { type: "text", value: library.freeName(t("pal.defaultName")), spellcheck: false, autocomplete: "off" });
      name.setAttribute("aria-label", t("pal.name"));
      const ok = el("button", "pe-save-ok", { type: "button", textContent: t("pal.save") });
      const cancel = el("button", "pe-save-cancel", { type: "button", textContent: t("pal.cancel") });
      const restore = () => foot.replaceChildren(...keep, note);
      const keep = [...foot.children].filter((c) => c !== note);
      const save = () => {
        flush();
        const e = library.add({ name: name.value, kind, palette: s.draft, naColor: s.na });
        restore();
        note.textContent = t("pal.savedAs", { name: e.name });
      };
      ok.addEventListener("click", save);
      cancel.addEventListener("click", restore);
      name.addEventListener("keydown", (e) => e.key === "Enter" && save());
      foot.replaceChildren(name, ok, cancel);
      name.focus();
      name.select();
    });
    return [btn, note];
  }

  // The palettes of the library of one kind: rename in place, edit, copy, delete. Edits change the library only.
  function renderLibrary() {
    const { kind } = s.opts;
    const head = header(null, t("pal.library"));
    const list = el("div", "pe-lib");
    const entries = library.list(kind);
    if (!entries.length) list.append(el("p", "pe-empty", { textContent: t("pal.libraryEmpty") }));
    for (const e of entries) {
      const row = el("div", "pe-lib-row");
      row.dataset.id = e.id;
      const sw = el("span", "pe-lib-sw");
      sw.style.background = swatchCss(kind === "continuous" ? e.palette : Object.values(e.palette), kind);
      const name = el("input", "pe-lib-name", { type: "text", value: e.name, spellcheck: false, autocomplete: "off" });
      name.setAttribute("aria-label", t("pal.name"));
      name.addEventListener("change", () => library.update(e.id, { name: name.value }));
      name.addEventListener("keydown", (ev) => ev.key === "Enter" && name.blur());
      const button = (cls, text, f) => {
        const b = el("button", cls, { type: "button", textContent: text });
        b.addEventListener("click", f);
        return b;
      };
      const edit = button("pe-lib-edit", t("pal.libEdit"), () => editEntry(e.id));
      const copy = button("pe-lib-copy", t("pal.libCopy"), () => (library.copy(e.id, t("pal.copyName", { name: library.get(e.id).name })), renderLibrary()));
      // Deleting asks for a second click on the same button.
      const del = button("pe-lib-del", t("pal.libDelete"), () => {
        if (del.dataset.armed) return (library.remove(e.id), renderLibrary());
        del.dataset.armed = "1";
        del.textContent = t("pal.libConfirm");
      });
      row.append(sw, name, edit, copy, del);
      list.append(row);
    }
    pop.replaceChildren(head, list);
    place();
  }

  function editEntry(id) {
    const e = library.get(id);
    if (!e) return;
    const lib = s.opts;
    const own = e.kind === "discrete" ? Object.keys(e.palette).map((label) => ({ label })) : [];
    const levels = [...own, ...(lib.levels ?? []).filter((l) => !Object.hasOwn(e.palette, l.label))];
    open({
      anchor: lib.anchor,
      kind: e.kind,
      mode: "edit",
      palette: e.palette,
      naColor: e.naColor,
      levels,
      title: e.name,
      libraryId: id,
      back: () => openLibrary(lib),
      apply: (patch) => library.update(id, patch),
    });
  }

  function openLibrary(opts) {
    closePop(false);
    s = { opts, kind: "library" };
    pop.hidden = false;
    pop.classList.remove("pe-gradient");
    renderLibrary();
    pop.querySelector(".pe-lib-name, .pe-close")?.focus({ preventScroll: true });
  }

  function render() {
    if (s.kind === "continuous") renderContinuous();
    else renderDiscrete();
    pop.classList.toggle("pe-gradient", s.kind === "continuous");
    place();
  }

  function place() {
    if (s) placePopup(pop, s.opts.anchor, body, { maxHeight: Math.min(480, innerHeight - 24), minWidth: s.kind === "library" ? 380 : 300 });
  }

  // opts: { anchor, onClose, kind: "discrete" | "continuous", mode: "new" | "edit", palette, naColor, naDefault, naReset, levels, apply,
  // title?, back? (a button in the header), libraryId? (editing a palette of the library) }
  function open(opts) {
    closePop(false);
    const draft = startPalette(opts.mode, opts.kind, opts.palette, opts.levels ?? []);
    const continuous = opts.kind === "continuous";
    s = {
      opts: { ...opts, naDefault: opts.naDefault ?? "#7F7F7F" },
      kind: opts.kind,
      draft: continuous ? draft : Object.assign(Object.create(null), draft),
      baseline: continuous ? [...draft] : levelPaletteOf(opts.mode === "edit" && !(opts.palette && typeof opts.palette === "object") ? opts.palette : null, opts.levels ?? []),
      na: (opts.naColor ?? opts.naDefault ?? "#7F7F7F").toUpperCase(),
    };
    pop.hidden = false;
    render();
    // A new custom palette replaces the palette in use at once; editing the current palette changes nothing until the first edit.
    if (opts.mode === "new") send();
    pop.querySelector(".pe-search, .pe-sw")?.focus({ preventScroll: true });
  }

  function closePop(refocus) {
    if (!s) return;
    flush();
    const { anchor, onClose } = s.opts;
    s = null;
    pop.hidden = true;
    pop.replaceChildren();
    onClose?.();
    if (refocus) anchor?.focus?.();
  }

  const inside = (e) => e.target instanceof Element && e.target.closest(".pal-edit, .color-pop, .select-menu");
  const outside = (e) => {
    if (s && !inside(e) && e.target !== s.opts.anchor && !s.opts.anchor?.contains?.(e.target)) closePop(false);
  };
  const escape = (e) => {
    if (s && e.key === "Escape" && !body.querySelector(".color-pop:not([hidden]), .select-menu")) {
      e.stopPropagation();
      closePop(true);
    }
  };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  const resize = () => place();
  window.addEventListener("resize", resize);

  return {
    open,
    openLibrary: (opts) => library && openLibrary(opts),
    close: () => closePop(false),
    isOpen: () => !!s,
    dispose() {
      closePop(false);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", resize);
      pop.remove();
    },
  };
}
