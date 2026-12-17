export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function groupings(n, nextGroup) {
  const parent = new Int32Array(2 * n).fill(-1);
  let next = n;
  let pool = Array.from({ length: n }, (_, i) => i);
  while (pool.length > 1) {
    const up = [];
    let i = 0;
    while (i < pool.length) {
      const size = Math.min(nextGroup(), pool.length - i);
      if (size === 1) {
        up.push(pool[i++]);
        continue;
      }
      for (let k = 0; k < size; k++) parent[pool[i + k]] = next;
      up.push(next++);
      i += size;
    }
    pool = up;
  }
  return { parent: parent.subarray(0, next), n };
}

const generators = {
  balanced: (n) => groupings(n, () => 2),
  polytomy: (n, r) => groupings(n, () => 2 + Math.floor(r() * 5)),
  random(n, r) {
    const parent = new Int32Array(2 * n).fill(-1);
    const pool = Array.from({ length: n }, (_, i) => i);
    let next = n;
    const take = () => {
      const i = Math.floor(r() * pool.length);
      const v = pool[i];
      pool[i] = pool[pool.length - 1];
      pool.pop();
      return v;
    };
    while (pool.length > 1) {
      parent[take()] = next;
      parent[take()] = next;
      pool.push(next++);
    }
    return { parent: parent.subarray(0, next), n };
  },
  caterpillar(n) {
    const parent = new Int32Array(2 * n).fill(-1);
    let next = n;
    let prev = 0;
    for (let t = 1; t < n; t++) {
      parent[prev] = next;
      parent[t] = next;
      prev = next++;
    }
    return { parent: parent.subarray(0, next), n };
  },
};

export const treeTypes = Object.keys(generators);

export function generate(type, n, seed = 1) {
  const r = rng(seed);
  const { parent } = generators[type](n, r);
  const N = parent.length;
  const len = new Float32Array(N);
  for (let i = 0; i < N; i++) len[i] = +(r() * 0.9 + 0.1).toFixed(4);

  const head = new Int32Array(N).fill(-1);
  const nxt = new Int32Array(N).fill(-1);
  const root = N - 1;
  for (let v = N - 2; v >= 0; v--) {
    nxt[v] = head[parent[v]];
    head[parent[v]] = v;
  }

  const out = [];
  let chunk = [];
  let tip = 0;
  const stack = [root];
  const state = new Int32Array(N).fill(-1);
  while (stack.length) {
    const v = stack[stack.length - 1];
    if (head[v] < 0) {
      stack.pop();
      chunk.push(`t${++tip}:${len[v]}`);
      continue;
    }
    if (state[v] < 0) {
      state[v] = head[v];
      chunk.push("(");
      stack.push(head[v]);
      continue;
    }
    const c = nxt[state[v]];
    if (c >= 0) {
      state[v] = c;
      chunk.push(",");
      stack.push(c);
    } else {
      stack.pop();
      chunk.push(v === root ? ")" : `):${len[v]}`);
    }
    if (chunk.length > 65536) {
      out.push(chunk.join(""));
      chunk = [];
    }
  }
  out.push(chunk.join(""), ";");
  return out.join("");
}
