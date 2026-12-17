// Native <select> elements stay the form contract (value, change events, labels); their option lists are drawn in the
// GUI root, so a list is never clipped by the scrolling panel, may be wider than its control and shows full option text.
// Options may carry `data-detail` (a second line) and `data-colors` / `data-swatch` (a palette preview).
const SEARCH_MIN = 12;
const MAX_W = 420;
const GAP = 4;
const EDGE = 8;

// Places a popup below its anchor (above when there is more room there), inside the visible part of `host`.
export function placePopup(menu, anchor, host, { maxHeight = 340, minWidth = 220 } = {}) {
  const r = anchor.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  const left = Math.max(0, h.left), right = Math.min(innerWidth, h.right);
  const top = Math.max(0, h.top), bottom = Math.min(innerHeight, h.bottom);
  const room = Math.max(120, right - left - 2 * EDGE);
  menu.style.maxHeight = "";
  menu.style.width = "max-content";
  menu.style.maxWidth = `${Math.min(MAX_W, room)}px`;
  const width = Math.min(room, Math.max(r.width, minWidth, Math.ceil(menu.getBoundingClientRect().width)));
  menu.style.width = `${width}px`;
  menu.style.maxWidth = "";
  const below = bottom - r.bottom - GAP - EDGE;
  const above = r.top - top - GAP - EDGE;
  const need = Math.min(menu.scrollHeight, maxHeight);
  const down = below >= need || below >= above;
  menu.style.maxHeight = `${Math.max(64, Math.min(maxHeight, down ? below : above))}px`;
  menu.style.left = `${Math.max(left + EDGE, Math.min(r.left, right - width - EDGE))}px`;
  menu.style.top = `${down ? r.bottom + GAP : r.top - GAP - menu.offsetHeight}px`;
  menu.dataset.side = down ? "below" : "above";
}

export function swatchElement(colors, kind) {
  const s = document.createElement("span");
  s.className = "swatch";
  s.dataset.kind = kind;
  s.style.background = swatchCss(colors, kind);
  return s;
}

// Continuous palettes are drawn as a gradient, discrete ones as adjacent blocks of their actual colours.
export function swatchCss(colors, kind) {
  if (!colors?.length) return "transparent";
  if (colors.length === 1) return colors[0];
  if (kind !== "discrete") return `linear-gradient(90deg, ${colors.join(", ")})`;
  const w = 100 / colors.length;
  return `linear-gradient(90deg, ${colors.map((c, i) => `${c} ${(i * w).toFixed(3)}% ${((i + 1) * w).toFixed(3)}%`).join(", ")})`;
}

const optionText = (o) => [o.textContent, o.dataset.detail].filter(Boolean).join(" · ");

export function installSelectMenus(root, body, text = {}) {
  let select = null;
  let menu = null;
  let tip = null;
  let measure = null;
  const close = () => {
    select?.setAttribute("aria-expanded", "false");
    menu?.remove();
    menu = select = null;
  };
  let tipFor = null;
  const hideTip = () => {
    tip?.remove();
    tip = tipFor = null;
  };
  function placeTip() {
    const r = tipFor.getBoundingClientRect();
    const w = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(EDGE, Math.min(r.left, innerWidth - w.width - EDGE))}px`;
    tip.style.top = `${r.bottom + GAP + w.height > innerHeight ? r.top - GAP - w.height : r.bottom + GAP}px`;
  }
  // Full text of a select whose closed control truncates it, shown on hover and on keyboard focus.
  function showTip(el) {
    hideTip();
    const o = el.selectedOptions[0];
    if (!o || menu) return;
    const style = getComputedStyle(el);
    measure ??= document.createElement("canvas").getContext("2d");
    measure.font = style.font;
    const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (measure.measureText(o.textContent).width <= room && !o.dataset.detail) return;
    tip = document.createElement("div");
    tip.className = "select-tip";
    tip.setAttribute("role", "tooltip");
    tip.textContent = optionText(o);
    body.append(tip);
    tipFor = el;
    placeTip();
  }

  function item(o, el) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", String(o.selected));
    b.disabled = o.disabled;
    b.tabIndex = o.selected ? 0 : -1;
    b.dataset.text = optionText(o).toLocaleLowerCase();
    const text = document.createElement("span");
    text.className = "select-menu-text";
    text.append(Object.assign(document.createElement("span"), { textContent: o.textContent }));
    if (o.dataset.detail) text.append(Object.assign(document.createElement("small"), { textContent: o.dataset.detail }));
    b.append(text);
    if (o.dataset.colors) b.append(swatchElement(o.dataset.colors.split(","), o.dataset.swatch));
    b.addEventListener("click", () => {
      el.value = o.value;
      close();
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.focus();
    });
    return b;
  }

  function filter(query) {
    const q = query.trim().toLocaleLowerCase();
    let heading = null, shown = 0;
    for (const node of menu.querySelectorAll(".select-menu-group, [role=option]")) {
      if (node.classList.contains("select-menu-group")) {
        if (heading) heading.hidden = !shown;
        heading = node;
        shown = 0;
        continue;
      }
      node.hidden = !!q && !node.dataset.text.includes(q);
      if (!node.hidden) shown++;
    }
    if (heading) heading.hidden = !shown;
    menu.querySelector(".select-menu-empty").hidden = !!menu.querySelector("[role=option]:not([hidden])");
  }

  function open(el) {
    close();
    hideTip();
    select = el;
    el.focus();
    el.setAttribute("aria-expanded", "true");
    menu = document.createElement("div");
    menu.className = "select-menu glass";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", el.getAttribute("aria-label") || el.closest("label")?.querySelector("span")?.textContent || "Options");
    const visible = [...el.options].filter((o) => !o.hidden);
    if (visible.length >= SEARCH_MIN) {
      const search = document.createElement("input");
      search.type = "search";
      search.className = "select-menu-search";
      search.placeholder = text.search?.() ?? "…";
      search.setAttribute("aria-label", search.placeholder);
      search.addEventListener("input", () => filter(search.value));
      menu.append(search);
    }
    let group = null;
    for (const o of el.options) {
      const parent = o.parentElement;
      if (parent?.tagName === "OPTGROUP" && parent !== group) {
        group = parent;
        const heading = document.createElement("div");
        heading.className = "select-menu-group";
        heading.setAttribute("role", "presentation");
        heading.textContent = parent.label;
        menu.append(heading);
      }
      if (!o.hidden) menu.append(item(o, el));
    }
    const empty = document.createElement("div");
    empty.className = "select-menu-empty";
    empty.textContent = text.empty?.() ?? "—";
    empty.hidden = true;
    menu.append(empty);
    body.append(menu);
    placePopup(menu, el, body);
    const current = menu.querySelector('[aria-selected="true"]:not(:disabled)') || menu.querySelector("[role=option]:not(:disabled)");
    current?.scrollIntoView({ block: "nearest" });
    (menu.querySelector(".select-menu-search") ?? current)?.focus();
  }
  const down = (e) => {
    const el = e.composedPath().find((n) => n?.tagName === "SELECT");
    if (el && !el.disabled && !el.multiple) {
      e.preventDefault();
      if (select === el) close(); else open(el);
    } else if (menu && !e.composedPath().includes(menu)) close();
  };
  const key = (e) => {
    const el = e.composedPath().find((n) => n?.tagName === "SELECT");
    if (!menu && el && ["ArrowDown", "ArrowUp", " ", "Enter"].includes(e.key)) {
      e.preventDefault(); open(el); return;
    }
    if (!menu) return;
    if (e.key === "Escape" || e.key === "Tab") {
      const previous = select;
      close();
      previous.focus();
      if (e.key === "Escape") e.preventDefault();
      return;
    }
    const search = menu.querySelector(".select-menu-search");
    const options = [...menu.querySelectorAll("[role=option]:not(:disabled):not([hidden])")];
    const i = options.indexOf(root.activeElement);
    if (root.activeElement === search) {
      if (e.key === "ArrowDown" && options[0]) { e.preventDefault(); options[0].focus(); }
      else if (e.key === "Enter" && options[0]) { e.preventDefault(); options[0].click(); }
      return;
    }
    let next;
    if (e.key === "ArrowDown") next = (i + 1) % options.length;
    if (e.key === "ArrowUp") {
      if (i === 0 && search) { e.preventDefault(); search.focus(); return; }
      next = (i - 1 + options.length) % options.length;
    }
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = options.length - 1;
    if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey) {
      if (search) { search.focus(); return; }
      next = options.findIndex((o, j) => j > i && o.textContent.toLocaleLowerCase().startsWith(e.key.toLocaleLowerCase()));
    }
    if (next >= 0 && options[next]) { e.preventDefault(); options[next].focus(); }
  };
  // The panel scrolled under the open list: follow the control, or close once it has left the view.
  const gone = (el) => {
    const r = el.getBoundingClientRect();
    return r.bottom < 0 || r.top > innerHeight || !el.getClientRects().length;
  };
  const scroll = (e) => {
    if (tip) gone(tipFor) ? hideTip() : placeTip();
    if (!menu || menu.contains(e.target)) return;
    if (gone(select)) close();
    else placePopup(menu, select, body);
  };
  const outside = (e) => {
    if (menu && !e.composedPath().includes(menu) && !e.composedPath().includes(select)) close();
  };
  const over = (e) => {
    const el = e.target.closest?.("select");
    if (el && !el.multiple && e.type === "pointerover") showTip(el);
    else if (el && e.type === "focusin" && el.matches(":focus-visible")) showTip(el);
  };
  const leave = (e) => e.target.closest?.("select") && hideTip();
  root.addEventListener("pointerdown", down);
  window.addEventListener("pointerdown", outside);
  root.addEventListener("keydown", key);
  root.addEventListener("scroll", scroll, true);
  root.addEventListener("pointerover", over);
  root.addEventListener("focusin", over);
  root.addEventListener("pointerout", leave);
  root.addEventListener("focusout", leave);
  root.addEventListener("change", hideTip);
  window.addEventListener("resize", close);
  return () => {
    close();
    hideTip();
    root.removeEventListener("pointerdown", down);
    window.removeEventListener("pointerdown", outside);
    root.removeEventListener("keydown", key);
    root.removeEventListener("scroll", scroll, true);
    root.removeEventListener("pointerover", over);
    root.removeEventListener("focusin", over);
    root.removeEventListener("pointerout", leave);
    root.removeEventListener("focusout", leave);
    root.removeEventListener("change", hideTip);
    window.removeEventListener("resize", close);
  };
}
