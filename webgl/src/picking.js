export function buildPickIndex(tree, lay) {
  const { N } = tree;
  const { y, hidden, rows } = lay;
  const size = Math.ceil(rows) + 1;
  const start = new Int32Array(size + 1);
  const row = new Int32Array(N);
  for (let v = 0; v < N; v++) {
    if (hidden[v]) {
      row[v] = -1;
      continue;
    }
    const r = Math.min(size - 1, Math.max(0, Math.floor(y[v])));
    row[v] = r;
    start[r + 1]++;
  }
  for (let r = 0; r < size; r++) start[r + 1] += start[r];
  const fill = start.slice(0, size);
  const ids = new Int32Array(start[size]);
  for (let v = 0; v < N; v++) if (row[v] >= 0) ids[fill[row[v]]++] = v;
  return { start, ids, size };
}

export function pick(index, tree, lay, view, px, py, radius) {
  const { start, ids, size } = index;
  const w = view.toWorld(px, py);
  const dy = radius / view.sy;
  const r0 = Math.max(0, Math.floor(w.y - dy) - 1);
  const r1 = Math.min(size - 1, Math.ceil(w.y + dy));
  let best = -1;
  let bestD = radius * radius;
  for (let r = r0; r <= r1; r++) {
    for (let i = start[r]; i < start[r + 1]; i++) {
      const v = ids[i];
      const ddx = (tree.x[v] - w.x) * view.sx;
      const ddy = (lay.y[v] - w.y) * view.sy;
      const d = ddx * ddx + ddy * ddy;
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
  }
  return best;
}

export function visibleTips(index, tree, view, limit) {
  const { start, ids, size } = index;
  const y0 = view.cy - view.h / 2 / view.sy;
  const y1 = view.cy + view.h / 2 / view.sy;
  const out = [];
  const r0 = Math.max(0, Math.floor(y0));
  const r1 = Math.min(size - 1, Math.ceil(y1));
  for (let r = r0; r <= r1 && out.length < limit; r++) {
    for (let i = start[r]; i < start[r + 1]; i++) if (ids[i] < tree.n) out.push(ids[i]);
  }
  return out;
}
