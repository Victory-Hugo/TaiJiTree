// Browser-side helpers for the e2e tests: `window.tt` reads and edits layers of the app in `window.taijitree` by type.
export const HELPERS = `(() => {
  const app = () => window.taijitree;
  const KEYS = { tipLabels: "tip_labels", tipPoints: "tip_points", nodePoints: "node_points", tipPointLines: "tip_point_lines", nodeLabels: "node_labels", branchLengths: "branch_lengths", rootPoint: "root_point", rootEdge: "root_edge" };
  const typeOf = (key) => KEYS[key] ?? key;
  const first = (key) => app().layers.find((l) => l.type === typeOf(key));
  window.tt = {
    layer: first,
    params: (key) => first(key)?.params,
    on: (key) => !!first(key)?.visible,
    // style("tipPoints", { on, ...params }): on = false hides the first layer of the type, on = true shows it or adds one.
    style(key, { on, ...patch }) {
      const a = app();
      let l = first(key);
      if (!l && on !== false) l = a.addLayer(typeOf(key), patch);
      else if (l && Object.keys(patch).length) a.setLayerParams(l.id, patch);
      if (l && on !== undefined && l.visible !== on) a.setLayerVisible(l.id, on);
      return first(key)?.id;
    },
    // What the screen shows: the GL canvas with the overlay on top, at device resolution.
    composite() {
      const a = app();
      const c = document.createElement("canvas");
      c.width = a.canvas.width;
      c.height = a.canvas.height;
      const g = c.getContext("2d");
      g.drawImage(a.canvas, 0, 0);
      g.drawImage(a.overlay, 0, 0, c.width, c.height);
      return { canvas: c, g };
    },
    keyName: (k) => (k === "branch" ? "branch" : app().layers.find((l) => l.id === k)?.type),
    nodeLayers: () => app().layers.filter((l) => l.type === "highlight" || l.type === "clade_label"),
    highlights: () => app().layers.filter((l) => l.type === "highlight"),
    groups: () => app().layers.filter((l) => l.visible && app().built.get(l.id)?.group).map((l) => app().built.get(l.id).group),
    draws: () => app().layers.filter((l) => l.visible).flatMap((l) => app().built.get(l.id)?.draws ?? []),
    texts: () => app().layers.filter((l) => l.visible).flatMap((l) => app().built.get(l.id)?.texts ?? []),
  };
})()`;

export const installHelpers = (page) => page.evaluate(HELPERS);
