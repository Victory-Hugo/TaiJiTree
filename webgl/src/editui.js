import { restoreProject, captureProject, applyView } from "./project.js";
import { labelOf, idOf } from "./model.js";
import { onLang, getLang, applyI18n } from "./i18n.js";
import { defaultSummary } from "./wedgefill.js";
import { columnKind, isLevelPalette, rgbaHex } from "./colormap.js";
import { colorValue, setColorValue } from "./colorpicker.js";

// Controls of the topology edits and local styles: the node popover (rotate, extract, re-root, colours), the curvature
// slider, undo and redo, and the tree views a subtree is opened in. `ctx` provides the element lookup `$`, the
// translation `t`, the `app` and the interface state hooks of the main window.
export function setupEditUi(ctx) {
  const { $, t, captureUi, applyUi, root, mapping, refs } = ctx;
  let app = ctx.app;

  // ---- node popover ----
  // A colour input previews while it is dragged and is recorded in the history once, when it is committed.
  let gesture = null;
  function colorInput(id, apply, clearId, clear) {
    $(id).addEventListener("input", (e) => {
      gesture ??= app.snapshotEdit();
      apply(colorValue(e.target), { record: false });
    });
    $(id).addEventListener("change", () => {
      if (gesture) app.commitStyleEdit(gesture);
      gesture = null;
    });
    if (clearId) $(clearId).addEventListener("click", clear);
  }

  colorInput("propsCladeColor", (c, o) => app.setCladeColor(app.selected, c, o), "propsCladeClear", () => app.setCladeColor(app.selected, null));
  colorInput("propsTipColor", (c, o) => app.setTipLabelColor(app.selected, c, o), "propsTipClear", () => app.setTipLabelColor(app.selected, null));

  $("propsRotate").addEventListener("click", () => app.rotateNode(app.selected));
  $("propsRerootNode").addEventListener("click", () => app.rerootAt(app.selected));
  $("propsRerootBranch").addEventListener("click", () => {
    const share = Number($("propsRerootPos").value);
    app.rerootAt(app.selected, { branch: true, position: share > 0 && share < 1 ? share : 0.5 });
  });
  $("propsPrune").addEventListener("click", () => openSubtree(app.selected));
  $("resetRoot").addEventListener("click", () => app.resetRoot());
  $("propsRemove").addEventListener("click", () => {
    const v = app.selected;
    if (!(v >= 0)) return;
    const r = openDerived((opts) => (v < app.tree.n ? app.removeTips([v], opts) : app.removeClades([v], opts)), "view.removed", removedTitle);
    $("propsRemoveNote").hidden = r.ok;
    if (!r.ok) $("propsRemoveNote").textContent = t(`remove.err.${r.error}`);
  });

  // ---- batch removal and extraction by tip IDs ----
  // Both panels take the IDs from the box, a text file (one per line) or the search hits; `preview` and `run` are the
  // app's dry run and edit for the panel.
  function tipIdPanel(id, { preview, run, view }) {
    const box = $(`${id}Ids`);
    const labels = () => [...new Set(box.value.split(/[\n\r,;\t]+/).map((x) => x.trim()).filter(Boolean))];
    const sync = () => {
      const list = app.tree ? labels() : [];
      const note = $(`${id}Preview`);
      $(`${id}Confirm`).disabled = true;
      if (!list.length) {
        note.className = "dv-hint";
        note.textContent = t(`${id}.hint`);
        return;
      }
      const r = preview(list);
      const lines = [];
      if (r.missing?.length) lines.push(t("remove.missing", { count: r.missing.length, examples: r.missing.slice(0, 5).join(", ") }));
      if (r.error) lines.unshift(t(`remove.err.${r.error}`, { examples: (r.duplicated ?? []).slice(0, 5).join(", ") }));
      else lines.unshift(t(`${id}.preview`, r));
      note.className = r.error ? "dv-hint warn" : "dv-hint";
      note.textContent = lines.join(" ");
      $(`${id}Confirm`).disabled = !!r.error;
    };
    const add = (more) => {
      const have = new Set(labels());
      box.value = [...labels(), ...more.filter((l) => !have.has(l))].join("\n");
      sync();
    };
    box.addEventListener("input", sync);
    onLang(sync);
    $(`${id}FromSearch`).addEventListener("click", () => {
      const hits = app.search?.hits;
      if (hits?.length) add([...hits].map((v) => labelOf(app.tree, v)));
    });
    $(`${id}FromFile`).addEventListener("click", () => $(`${id}File`).click());
    $(`${id}File`).addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      const more = (await file.text()).replace(/^\uFEFF/, "").split(/[\n\r,;\t]+/).map((x) => x.trim()).filter(Boolean);
      if (more.length) add(more);
      else {
        $(`${id}Preview`).className = "dv-hint warn";
        $(`${id}Preview`).textContent = t("remove.fileEmpty");
      }
    });
    $(`${id}Clear`).addEventListener("click", () => {
      box.value = "";
      sync();
    });
    $(`${id}Confirm`).addEventListener("click", () => {
      const r = openDerived((opts) => run(labels(), { ...opts, keepCollapse: $(`${id}KeepCollapse`).checked }), view, removedTitle);
      if (r.ok) box.value = "";
      sync();
      const note = $(`${id}Inherit`);
      note.hidden = !r.dropped?.length;
      if (r.dropped?.length) note.textContent = t("collapse.inherited", { count: r.dropped.length, items: r.dropped.slice(0, 5).map((d) => t(`clade.drop.${d.reason}`, d)).join("; ") });
    });
    sync();
    return sync;
  }
  const syncPanels = [
    tipIdPanel("remove", { preview: (l) => app.previewRemoval(l), run: (l, o) => app.removeTipLabels(l, o), view: "view.removed" }),
    tipIdPanel("keep", { preview: (l) => app.previewKeep(l), run: (l, o) => app.keepTipLabels(l, o), view: "view.kept" }),
  ];
  const syncRemove = () => syncPanels.forEach((f) => f());

  const hex = (c) => (c ? c.toLowerCase() : null);

  // ---- fill of a collapsed clade: inherited from its tips, one fixed colour, or a data mapping ----
  const fillSpecOf = (v) => app.wedgeStyles.get(v)?.fillBy ?? null;
  // The mode the popover shows: a mapping whose source or column is gone stays "mapped" (and is drawn as inherited) until fixed.
  const fillModeOf = (v) => {
    const own = app.wedgeStyles.get(v);
    return own?.fill ? "fixed" : own?.fillBy ? "mapped" : app.wedgeFillMode(v);
  };

  // A field change keeps the settings that still apply: the palette belongs to the kind of the field.
  function specFor(data, field, from, old = null) {
    const col = app.columnOf({ data, field });
    if (!col) return { data, field: null, from, palette: null, naColor: old?.naColor ?? null };
    const kind = columnKind(col);
    const oldKind = old ? columnKind(app.columnOf(old) ?? { kind: "cat" }) : null;
    const spec = { data, field, from, palette: kind === oldKind && !(isLevelPalette(old.palette) && old.field !== field) ? (old.palette ?? null) : null, naColor: old?.naColor ?? null };
    if (kind === "continuous" && from === "tips") spec.summary = old?.summary && kind === oldKind ? old.summary : defaultSummary(kind);
    return spec;
  }

  // The controls for the fill and border of a collapsed clade, in the node window (suffix "") and in the layer list (one
  // copy per clade). `nodeOf()` is the clade the controls edit.
  function wedgeControls(s, nodeOf) {
    const W = (id) => $(`${id}${s}`);
    colorInput(`propsWedgeFill${s}`, (c, o) => app.setWedgeColors(nodeOf(), { fill: c.toUpperCase() }, o));
    colorInput(`propsWedgeNa${s}`, (c, o) => setFillSpec({ naColor: c.toUpperCase() }, o));
    colorInput(`propsWedgeBorder${s}`, (c, o) => app.setWedgeColors(nodeOf(), { border: c.toUpperCase() }, o), `propsWedgeBorderClear${s}`, () => app.setWedgeColors(nodeOf(), { border: null }));
    function setFillSpec(patch, opts) {
      const spec = fillSpecOf(nodeOf());
      if (spec) app.setWedgeColors(nodeOf(), { fillBy: { ...spec, ...patch } }, opts);
    }

    W("propsWedgeMode").addEventListener("change", (e) => {
      const v = nodeOf();
      const mode = e.target.value;
      if (mode === "auto") app.setWedgeColors(v, { fill: null, fillBy: null });
      else if (mode === "fixed") {
        const first = app.wedgePiecesOf(v)?.colors[0];
        app.setWedgeColors(v, { fill: first ? rgbaHex(first) : app.wedgeStyle.fill.toUpperCase() });
      } else {
        const data = refs.defaultData();
        if (data !== undefined) app.setWedgeColors(v, { fill: null, fillBy: specFor(data, refs.columns(data)[0]?.[0] ?? null, "tips") });
      }
      W("propsWedgeMode").value = fillModeOf(v);
    });
    // Another source keeps the column when it has one of the same name; otherwise the column is cleared, not guessed.
    W("propsWedgeData").addEventListener("change", (e) => {
      const spec = fillSpecOf(nodeOf());
      const data = refs.dataOf(e.target.value);
      if (spec && data !== undefined) app.setWedgeColors(nodeOf(), { fillBy: specFor(data, spec.field, spec.from ?? "tips", spec) });
    });
    W("propsWedgeBy").addEventListener("change", (e) => {
      const spec = fillSpecOf(nodeOf());
      if (spec) app.setWedgeColors(nodeOf(), { fillBy: specFor(spec.data ?? null, e.target.value || null, spec.from ?? "tips", spec) });
    });
    W("propsWedgeFrom").addEventListener("change", (e) => {
      const spec = fillSpecOf(nodeOf());
      if (spec) app.setWedgeColors(nodeOf(), { fillBy: specFor(spec.data ?? null, spec.field, e.target.value, spec) });
    });
    W("propsWedgeSummary").addEventListener("change", (e) => setFillSpec({ summary: e.target.value }));
    W("propsWedgePalette").addEventListener("change", (e) => {
      const action = e.target.value;
      const v = nodeOf();
      const spec = fillSpecOf(v);
      if (mapping.isPaletteAction(action) && spec) {
        // The edits of one session form one history step; the node is fixed when the session opens.
        const before = app.snapshotEdit();
        let touched = false;
        const field = app.columnOf(spec);
        if (!field) return;
        return mapping.paletteAction(e.target, action, {
          kind: columnKind(field),
          palette: spec.palette,
          naColor: spec.naColor,
          naDefault: "#7F7F7F",
          levels: () => mapping.legendLevels((app.piecePack?.legends ?? []).filter((l) => l.field === spec.field)),
          apply: (patch) => ((touched = true), app.setWedgeColors(v, { fillBy: { ...fillSpecOf(v), ...patch } }, { record: false })),
          onClose: () => touched && app.commitStyleEdit(before),
        });
      }
      if (action !== "__custom") setFillSpec({ palette: action || null });
    });

    let wedgeSig = "";
    function renderFill(node) {
      const on = node.collapsed;
      const mode = on ? fillModeOf(node.v) : "auto";
      const own = on ? app.wedgeStyles.get(node.v) : null;
      const spec = mode === "mapped" ? own.fillBy : null;
      W("propsWedgeFillRow").hidden = !on;
      W("propsWedgeFixedRow").hidden = !on || mode !== "fixed";
      W("propsWedgeMapOpts").hidden = !on || mode !== "mapped";
      if (!on) return;
      W("propsWedgeMode").value = mode;
      if (mode === "fixed") setColorValue(W("propsWedgeFill"), own?.fill ?? app.wedgeStyle.fill);
      if (!spec) return;
      const data = spec.data ?? null;
      const col = app.columnOf(spec);
      const kind = col ? columnKind(col) : null;
      const cols = refs.columns(data);
      const sig = [JSON.stringify(cols.map(([n, c]) => [n, c.kind])), kind, getLang(), mapping.customSig(spec.palette)].join("|");
      if (sig !== wedgeSig) {
        wedgeSig = sig;
        const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
        W("propsWedgeBy").replaceChildren(option("", t("map.chooseField")), ...cols.map(([n, c]) => option(n, `${n} (${t(c.kind === "num" ? "map.num" : "map.cat")})`)));
        mapping.fillPalette(W("propsWedgePalette"), spec, kind === "continuous" ? "continuous" : "discrete");
      }
      refs.fill(W("propsWedgeData"), data);
      W("propsWedgeBy").value = col ? spec.field : "";
      const missing = refs.hint(data, spec.field, cols.length > 0);
      W("propsWedgeDataHint").hidden = !missing;
      W("propsWedgeDataHint").textContent = missing ?? "";
      for (const id of ["propsWedgeFrom", "propsWedgePalette", "propsWedgeNa"]) $(id).closest(".field-row").hidden = !col;
      W("propsWedgeFrom").value = spec.from ?? "tips";
      const summary = !!col && kind === "continuous" && (spec.from ?? "tips") === "tips";
      W("propsWedgeSummaryRow").hidden = !summary;
      if (summary) W("propsWedgeSummary").value = spec.summary ?? "mean";
      W("propsWedgePalette").value = spec.palette != null && typeof spec.palette === "object" ? "__custom" : (spec.palette ?? "");
      mapping.paintPalette(W("propsWedgePalette"));
      setColorValue(W("propsWedgeNa"), spec.naColor ?? "#7f7f7f");
      const hint = W("propsWedgeHint");
      hint.hidden = !col || kind === "continuous" || spec.from === "node";
      hint.textContent = t("wedge.composition");
    }
    // The fill rows and the border row follow the clade `node` ({ v, collapsed }).
    function render(node) {
      renderFill(node);
      const border = node.collapsed ? app.wedgeStyles.get(node.v)?.border : null;
      W("propsWedgeBorderRow").hidden = !node.collapsed;
      if (node.collapsed) setColorValue(W("propsWedgeBorder"), border ?? app.wedgeStyle.border);
      W("propsWedgeBorderClear").disabled = !border;
    }
    return { render };
  }

  const nodeWedge = wedgeControls("", () => app.selected);

  // A copy of the fill and border controls for the collapsed clade `v`, added to `container` (the layer list).
  function mountWedgeEditor(container, v) {
    const s = `_${v}`;
    const el = $("propsWedgeBlock").cloneNode(true);
    el.id = `propsWedgeBlock${s}`;
    for (const e of el.querySelectorAll("[id]")) e.id += s;
    container.append(el);
    applyI18n(el);
    const controls = wedgeControls(s, () => v);
    return { render: () => controls.render({ v, collapsed: true }) };
  }

  // Which controls the selected node offers, and the colours they show.
  function renderEditProps(node) {
    const tree = app.tree;
    const internal = !node.isTip;
    const isRoot = node.v === tree.root;
    const show = {
      propsCollapse: internal && !isRoot,
      propsRotate: internal && app.childCount(node.v) >= 2,
      propsPrune: internal && !isRoot,
      propsRerootNode: internal && !isRoot,
      propsRerootBranchRow: !isRoot,
      propsRemove: !isRoot,
    };
    $("propsRemoveNote").hidden = true;
    $("propsRemoveText").dataset.i18n = internal ? "props.removeClade" : "props.removeTip";
    $("propsRemoveText").textContent = t($("propsRemoveText").dataset.i18n);
    for (const [id, on] of Object.entries(show)) $(id).hidden = !on;
    // A branch clicked at some point proposes that point for the new root.
    const hit = app.branchHit;
    if (hit?.v === node.v && hit.share != null && !hit.used) {
      $("propsRerootPos").value = Math.min(0.99, Math.max(0.01, hit.share)).toFixed(2);
      hit.used = true;
    }
    $("propsActions").hidden = !Object.entries(show).some(([id, on]) => on && id !== "propsCollapse");
    const cladeColor = internal ? hex(app.cladeColorOf(node.v)) : null;
    $("propsCladeColorRow").hidden = !internal;
    if (cladeColor) setColorValue($("propsCladeColor"), cladeColor);
    $("propsCladeClear").disabled = !cladeColor;
    const tipColor = hex(app.tipLabelColorOf(node.v));
    $("propsTipColorText").dataset.i18n = internal ? "props.tipColorClade" : "props.tipColor";
    $("propsTipColorText").textContent = t($("propsTipColorText").dataset.i18n);
    if (tipColor) setColorValue($("propsTipColor"), tipColor);
    $("propsTipClear").disabled = !tipColor;
    nodeWedge.render(node);
  }

  // ---- layout controls, history ----
  let curvatureBefore = null;
  let curvatureFrame = 0;
  $("curvature").addEventListener("input", (e) => {
    curvatureBefore ??= app.snapshotEdit();
    const k = Number(e.target.value);
    $("curvatureValue").textContent = k.toFixed(2);
    cancelAnimationFrame(curvatureFrame);
    curvatureFrame = requestAnimationFrame(() => app.setCurvature(k, { record: false }));
  });
  $("curvature").addEventListener("change", (e) => {
    cancelAnimationFrame(curvatureFrame);
    app.setCurvature(Number(e.target.value), { record: false });
    if (curvatureBefore) app.commitStyleEdit(curvatureBefore);
    curvatureBefore = null;
  });

  $("editUndo").addEventListener("click", () => app.undo());
  $("editRedo").addEventListener("click", () => app.redo());
  const historyKeys = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const target = e.target;
    if (target?.closest?.("input, textarea, select, [contenteditable], .dv")) return;
    const key = e.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    if (key === "y" || e.shiftKey) app.redo();
    else app.undo();
    e.preventDefault();
  };
  window.addEventListener("keydown", historyKeys);

  function syncEdits() {
    const available = app.curvatureAvailable;
    $("curvature").disabled = !available;
    $("curvatureHint").hidden = available;
    if (root.activeElement !== $("curvature")) $("curvature").value = app.curvature;
    $("curvatureValue").textContent = app.curvature.toFixed(2);
    $("resetRoot").hidden = !(app.rerooted && app.rootOrigin);
    $("editUndo").disabled = !app.canUndo;
    $("editRedo").disabled = !app.canRedo;
    syncRemove();
  }
  app.onHistory = syncEdits;

  // ---- tree views ----
  // The first view is the tree that was opened; a subtree opens in a view of its own and the tree stays as it was. A view
  // that is not shown is kept as a project snapshot.
  let views = [];
  let active = 0;
  const stacks = new WeakMap();

  function viewTitle(v) {
    return v.key ? t(v.key, { name: v.title }) : t("view.main");
  }

  function renderTabs() {
    const bar = $("viewTabs");
    bar.hidden = views.length < 2;
    bar.replaceChildren();
    views.forEach((v, i) => {
      const tab = document.createElement("div");
      tab.className = "view-tab";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(i === active));
      tab.classList.toggle("on", i === active);
      const pick = document.createElement("button");
      pick.type = "button";
      pick.textContent = viewTitle(v);
      pick.addEventListener("click", () => switchView(i));
      tab.append(pick);
      if (i > 0) {
        const close = document.createElement("button");
        close.type = "button";
        close.className = "icon-btn small";
        close.title = t("view.close");
        close.setAttribute("aria-label", t("view.close"));
        close.innerHTML = '<svg class="ic"><use href="#i-close"/></svg>';
        close.addEventListener("click", () => closeView(i));
        tab.append(close);
      }
      bar.append(tab);
    });
    bar.children[active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  onLang(renderTabs);

  function saveActive() {
    if (views[active]) views[active].project = captureProject(app, captureUi());
  }

  function show(i) {
    const project = views[i].project;
    switching = true;
    try {
      const ui = restoreProject(app, project);
      applyUi(ui);
      applyView(app, project.state?.view);
    } finally {
      switching = false;
    }
    active = i;
    renderTabs();
    syncEdits();
  }

  function switchView(i) {
    if (i === active || !views[i]) return;
    saveActive();
    show(i);
  }

  function closeView(i) {
    if (i === 0 || !views[i]) return;
    views.splice(i, 1);
    if (active === i) show(0);
    else {
      if (active > i) active--;
      renderTabs();
    }
  }

  let switching = false;
  const onTreeLoaded = () => {
    if (!switching) resetViews();
  };
  app.onTreeLoaded = onTreeLoaded;

  // Runs `derive`, which turns the active tree into a tree of its own, and opens that tree in a new view. The tree it was
  // derived from stays in its view; when `derive` fails nothing changes.
  function openDerived(derive, key, title) {
    const first = !views.length;
    if (first) views.push({ project: null, subtree: false });
    saveActive();
    const r = derive({ derive: true });
    if (!(r === true || r?.ok)) {
      if (first) views.length = 0;
      return r;
    }
    views.push({ project: null, subtree: true, key, title: title() });
    active = views.length - 1;
    renderTabs();
    syncEdits();
    return r;
  }

  const removedTitle = () => `(${app.tree.n})`;

  function openSubtree(v) {
    if (!(v >= app.tree.n)) return;
    const label = labelOf(app.tree, v) || `node ${idOf(app.tree, v)}`;
    openDerived(() => app.enterSubtree(v), "view.subtree", () => `${label} (${app.tree.n})`);
  }

  // The views of `target` (default: the panel being edited) for a project file: the active view is left out, it is the
  // project itself. null when there is only the tree that was opened.
  function exportViews(target = app) {
    const st = target === app ? { views, active } : stacks.get(target);
    if (!st || st.views.length < 2) return null;
    return { active: st.active, list: st.views.map((v, i) => ({ subtree: v.subtree, key: v.key ?? null, title: v.title ?? null, project: i === st.active ? null : v.project })) };
  }

  // The views read from a project file for `target`, whose workspace is already the active one.
  function importViews(target, saved) {
    const list = saved.list.map((v) => ({ project: v.project ?? null, subtree: !!v.subtree, ...(v.key ? { key: v.key } : {}), ...(v.title != null ? { title: v.title } : {}) }));
    if (target === app) {
      views = list;
      active = saved.active;
      renderTabs();
      syncEdits();
    } else stacks.set(target, { views: list, active: saved.active });
  }

  // A newly opened tree or project replaces every view.
  function resetViews() {
    views.length = 0;
    active = 0;
    renderTabs();
  }

  // Another panel becomes the one edited: its history and its tree views come with it.
  function setApp(next) {
    if (next === app) return;
    stacks.set(app, { views, active });
    app = next;
    app.onHistory = syncEdits;
    app.onTreeLoaded = onTreeLoaded;
    ({ views, active } = stacks.get(app) ?? { views: [], active: 0 });
    renderTabs();
    syncEdits();
  }

  return {
    setApp,
    exportViews,
    importViews,
    mountWedgeEditor,
    renderEditProps,
    syncEdits,
    resetViews,
    renderTabs,
    destroy: () => window.removeEventListener("keydown", historyKeys),
  };
}
