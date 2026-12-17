export const TIME_MODES = ["auto", "branch", "age", "calendar"];

const isNative = (app) => !app.branchMode || app.branchMode.mode === "tree";

// A time tree is recognised from its own metadata: a numeric `height` on every node that agrees (within 1% of the
// tree depth) with the deepest tip's distance minus the node's depth, which shows the branch lengths and the node
// heights share one time unit. Anything else is never assumed to be in years.
export function timeTreeDetected(app) {
  const { tree, meta } = app;
  if (!tree || !isNative(app)) return false;
  const col = meta?.columns.get("height");
  if (col?.kind !== "num") return false;
  const depth = tree.maxX[tree.root];
  if (!(depth > 0)) return false;
  for (let v = 0; v < tree.N; v++) {
    const h = col.num[v];
    if (!Number.isFinite(h) || h < 0 || Math.abs(h - (depth - tree.x[v])) > 0.01 * depth) return false;
  }
  return true;
}

// Axis value v = a + b * d for the distance d from the root:
//   branch    v = d
//   age       v = reference + (D - d)       time before the deepest tip (D = tree depth)
//   calendar  v = reference - (D - d)       the deepest tip sits at `reference`
// `reverse` mirrors the values along the tree depth (v' = v(0) + v(D) - v); no position moves.
// `context` = { native, detected, depth }. Returns { ok: true, ... } or { ok: false, error } with the i18n key.
export function resolveTimeSpec(st, { native, detected, depth }) {
  const reference = Number.isFinite(st.reference) ? st.reference : null;
  let mode = TIME_MODES.includes(st.time) ? st.time : "auto";
  if (mode === "auto") {
    if (detected) mode = "age";
    else if (reference === null) mode = "branch";
    else return { ok: false, error: "time.errNoMetadata" };
  }
  if (mode === "branch" && reference !== null) return { ok: false, error: "time.errBranchReference" };
  if (mode !== "branch" && !native) return { ok: false, error: "time.errNotNative" };
  if (mode === "calendar" && reference === null) return { ok: false, error: "time.errReference" };
  const k = mode === "age" ? 1 : -1;
  const ref = mode === "branch" ? depth : (reference ?? 0);
  const [a, b] = st.reverse ? [ref, k] : [ref + k * depth, -k];
  const unit = typeof st.unit === "string" && st.unit ? st.unit : null;
  return { ok: true, mode, detected, depth, unit, reverse: !!st.reverse, a, b, toValue: (d) => a + b * d, toDepth: (v) => (v - a) / b + 0 };
}

export const resolveTimeAxis = (app, st = {}) => resolveTimeSpec(st, { native: isNative(app), detected: timeTreeDetected(app), depth: app.tree.maxX[app.tree.root] });
