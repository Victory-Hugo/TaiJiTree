export const FULL_HEIGHT = { rel: 1 };

function collapsedSpan(tree, v, height) {
  const full = tree.tipCount[v] - 1;
  if (height.rows != null) return Math.max(0, height.rows);
  return Math.max(0, full * height.rel);
}

// A centred collapsed clade sits at the middle of its rows; otherwise at the relative position of its node among its tips.
export function layoutY(tree, collapsed, height = FULL_HEIGHT, centered = false) {
  const { n, N, root, parent, firstChild, nextSibling } = tree;
  const hidden = new Uint8Array(N);
  for (let v = n; v < N; v++) {
    if (v === root) continue;
    const p = parent[v];
    hidden[v] = hidden[p] | collapsed[p];
  }
  for (let v = 0; v < n; v++) {
    const p = parent[v];
    if (p >= 0) hidden[v] = hidden[p] | collapsed[p];
  }

  const alloc = new Float64Array(N);
  for (let v = 0; v < n; v++) {
    if (hidden[v]) continue;
    alloc[v] = 1;
    if (parent[v] >= 0) alloc[parent[v]] += 1;
  }
  for (let v = N - 1; v >= n; v--) {
    if (hidden[v]) continue;
    if (collapsed[v]) alloc[v] = collapsedSpan(tree, v, height) + 1;
    if (v !== root) alloc[parent[v]] += alloc[v];
  }

  const start = new Float64Array(N);
  for (let v = n; v < N; v++) {
    if (hidden[v] || collapsed[v]) continue;
    let off = start[v];
    for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) {
      start[c] = off;
      off += alloc[c];
    }
  }

  const y = new Float32Array(N);
  const ySum = new Float64Array(N);
  const cnt = new Int32Array(N);
  for (let v = 0; v < n; v++) {
    if (hidden[v]) continue;
    y[v] = start[v];
    const p = parent[v];
    if (p >= 0) {
      ySum[p] += y[v];
      cnt[p]++;
    }
  }
  for (let v = N - 1; v >= n; v--) {
    if (hidden[v]) continue;
    if (collapsed[v]) {
      const full = tree.tipCount[v] - 1;
      const frac = centered ? 0.5 : full > 0 ? (tree.yFull[v] - tree.tipLo[v]) / full : 0;
      y[v] = start[v] + frac * (alloc[v] - 1);
    } else {
      y[v] = ySum[v] / cnt[v];
    }
    if (v !== root) {
      ySum[parent[v]] += y[v];
      cnt[parent[v]]++;
    }
  }
  return { y, hidden, collapsed, start, alloc, rows: alloc[root] || 1 };
}
