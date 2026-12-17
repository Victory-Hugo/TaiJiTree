// Compact multi-column picker: a summary button ("2 columns · dN, dS") that opens a searchable popup list.
// The selection keeps the user's order: picking appends, unpicking removes, nothing is re-sorted. `current()` returns
// the stored selection, so quick successive clicks never work from a stale copy.
import { placePopup } from "./selectmenu.js";

export function createMultiSelect({ id, root, body, text, onChange, current }) {
  let options = [];
  let selected = [];
  let pop = null;
  let sig = "";
  const button = document.createElement("button");
  button.type = "button";
  button.id = id;
  button.className = "multi-select";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  const summary = document.createElement("span");
  summary.className = "multi-select-text";
  button.append(summary, chevron());

  const visibleOptions = () => [...pop.querySelectorAll("[role=option]:not([hidden])")];
  const enabledOptions = () => visibleOptions().filter((o) => o.getAttribute("aria-disabled") !== "true");
  function toggle(value) {
    const now = current();
    onChange(now.includes(value) ? now.filter((v) => v !== value) : [...now, value]);
  }

  function renderSummary() {
    const labels = selected.map((v) => options.find((o) => o.value === v)?.label ?? v);
    summary.textContent = text.summary(selected.length, labels);
    button.title = labels.join("\n");
    button.dataset.count = String(selected.length);
  }
  function renderItems() {
    if (!pop) return;
    const set = new Set(selected);
    for (const b of pop.querySelectorAll("[role=option]")) b.setAttribute("aria-selected", String(set.has(b.dataset.value)));
    const n = enabledOptions().filter((b) => !set.has(b.dataset.value)).length;
    pop.querySelector("[data-act=all]").disabled = !n;
    pop.querySelector("[data-act=all]").textContent = text.selectAll(n);
    pop.querySelector("[data-act=clear]").disabled = !selected.length;
  }
  function buildList() {
    const list = pop.querySelector("[role=listbox]");
    list.replaceChildren(...options.map((o) => {
      const b = document.createElement("div");
      b.setAttribute("role", "option");
      b.tabIndex = -1;
      b.dataset.value = o.value;
      b.dataset.text = `${o.label} ${o.detail ?? ""}`.toLocaleLowerCase();
      if (o.disabled) b.setAttribute("aria-disabled", "true");
      if (o.title) b.title = o.title;
      const box = document.createElement("span");
      box.className = "multi-check";
      box.setAttribute("aria-hidden", "true");
      const label = Object.assign(document.createElement("span"), { className: "multi-label", textContent: o.label });
      b.append(box, label);
      if (o.detail) b.append(Object.assign(document.createElement("small"), { textContent: o.detail }));
      return b;
    }));
    filter();
  }
  function filter() {
    const q = pop.querySelector("input").value.trim().toLocaleLowerCase();
    for (const b of pop.querySelectorAll("[role=option]")) b.hidden = !!q && !b.dataset.text.includes(q);
    pop.querySelector(".select-menu-empty").hidden = !!visibleOptions().length;
    renderItems();
  }

  function open() {
    if (pop) return;
    pop = document.createElement("div");
    pop.className = "select-menu multi-pop glass";
    pop.id = `${id}-pop`;
    const search = document.createElement("input");
    search.type = "search";
    search.className = "select-menu-search";
    search.placeholder = text.search();
    search.setAttribute("aria-label", search.placeholder);
    search.addEventListener("input", filter);
    const acts = document.createElement("div");
    acts.className = "multi-actions";
    for (const act of ["all", "clear"]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn small";
      b.dataset.act = act;
      if (act === "clear") b.textContent = text.clear();
      acts.append(b);
    }
    acts.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "clear") onChange([]);
      // Only the options currently listed (after the search) are added, in their listed order.
      const now = current();
      if (act === "all") onChange([...now, ...enabledOptions().map((b) => b.dataset.value).filter((v) => !now.includes(v))]);
    });
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-multiselectable", "true");
    list.setAttribute("aria-label", button.getAttribute("aria-label") ?? "");
    list.className = "multi-list";
    list.addEventListener("click", (e) => {
      const b = e.target.closest("[role=option]");
      if (b && b.getAttribute("aria-disabled") !== "true") {
        b.focus();
        toggle(b.dataset.value);
      }
    });
    const empty = Object.assign(document.createElement("div"), { className: "select-menu-empty", textContent: text.empty(), hidden: true });
    pop.append(search, acts, list, empty);
    body.append(pop);
    buildList();
    button.setAttribute("aria-expanded", "true");
    placePopup(pop, button, body, { maxHeight: 360 });
    search.focus();
  }
  function close(refocus = false) {
    if (!pop) return;
    pop.remove();
    pop = null;
    button.setAttribute("aria-expanded", "false");
    if (refocus) button.focus();
  }

  button.addEventListener("click", () => (pop ? close() : open()));
  button.addEventListener("keydown", (e) => {
    if (["ArrowDown", "Enter", " "].includes(e.key) && !pop) {
      e.preventDefault();
      open();
    }
  });
  const key = (e) => {
    if (!pop || !e.composedPath().includes(pop)) return;
    const items = visibleOptions();
    const i = items.indexOf(root.activeElement);
    const search = pop.querySelector("input");
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      close(true);
      return;
    }
    if (root.activeElement === search) {
      if (e.key === "ArrowDown" && items[0]) { e.preventDefault(); items[0].focus(); }
      return;
    }
    if (i < 0) return;
    let next = -1;
    if (e.key === "ArrowDown") next = Math.min(items.length - 1, i + 1);
    else if (e.key === "ArrowUp") {
      if (i === 0) { e.preventDefault(); search.focus(); return; }
      next = i - 1;
    } else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (items[i].getAttribute("aria-disabled") !== "true") toggle(items[i].dataset.value);
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      search.focus();
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      items[next].focus();
    }
  };
  const outside = (e) => {
    const path = e.composedPath();
    if (pop && !path.includes(pop) && !path.includes(button)) close();
  };
  // The panel scrolled under the open list: follow the control, or close once it has left the view.
  const scroll = (e) => {
    if (!pop || pop.contains(e.target)) return;
    const r = button.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || !button.getClientRects().length) close();
    else placePopup(pop, button, body, { maxHeight: 360 });
  };
  root.addEventListener("keydown", key);
  window.addEventListener("pointerdown", outside);
  root.addEventListener("scroll", scroll, true);
  window.addEventListener("resize", () => close());

  return {
    el: button,
    get isOpen() {
      return !!pop;
    },
    // options: [{ value, label, detail?, disabled?, title? }]; selected: values in the user's order.
    sync(nextOptions, nextSelected) {
      options = nextOptions;
      selected = [...nextSelected];
      const next = JSON.stringify(options);
      if (pop && next !== sig) buildList();
      sig = next;
      renderSummary();
      renderItems();
    },
    close,
  };
}

function chevron() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "ic chev");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-chevron");
  svg.append(use);
  return svg;
}
