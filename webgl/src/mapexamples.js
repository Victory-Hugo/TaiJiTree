// Simulated sampling data for the map panel examples (fixed seed, so every load and the copies in inst/extdata are the
// same; tools/make-map-examples.mjs writes those copies). Coordinates are real places; samples and haplogroups are made up.
const SITES = [
  ["Beijing", 116.4, 39.9], ["Chengdu", 104.07, 30.67], ["Kunming", 102.71, 25.04], ["Lhasa", 91.11, 29.65], ["Urumqi", 87.62, 43.83],
  ["Tokyo", 139.69, 35.69], ["Seoul", 126.98, 37.57], ["Hanoi", 105.85, 21.03], ["Jakarta", 106.85, -6.21], ["Delhi", 77.21, 28.61],
  ["Tehran", 51.39, 35.69], ["Istanbul", 28.98, 41.01], ["Moscow", 37.62, 55.76], ["Berlin", 13.4, 52.52], ["Madrid", -3.7, 40.42],
  ["Cairo", 31.24, 30.04], ["Lagos", 3.38, 6.52], ["Nairobi", 36.82, -1.29], ["Cape Town", 18.42, -33.92], ["Sydney", 151.21, -33.87],
  ["Anchorage", -149.9, 61.22], ["Mexico City", -99.13, 19.43], ["Lima", -77.04, -12.05], ["Sao Paulo", -46.63, -23.55],
];
const GROUPS = ["A", "B", "C", "D", "E"];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

// Haplogroup weights drift with longitude, so neighbouring sites have similar mixes.
function weights(lon) {
  const t = (lon + 180) / 360;
  return GROUPS.map((_, k) => Math.exp(-(((t - k / 4) * 3) ** 2)) + 0.05);
}

function build() {
  const r = rng(20261022);
  const points = ["site_id,longitude,latitude", ...SITES.map(([s, x, y]) => `${s},${x},${y}`)];
  const bubbles = ["sample_id,site_id,longitude,latitude"];
  const pies = ["sample_id,site_id,longitude,latitude,haplogroup"];
  let id = 0;
  for (const [s, x, y] of SITES) {
    const n = 1 + Math.floor(r() * 24);
    const w = weights(x);
    const sum = w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < n; i++) {
      const sid = `S${String(++id).padStart(3, "0")}`;
      bubbles.push(`${sid},${s},${x},${y}`);
      let u = r() * sum;
      let g = 0;
      while (u > w[g] && g < GROUPS.length - 1) u -= w[g++];
      pies.push(`${sid},${s},${x},${y},${GROUPS[g]}`);
    }
  }
  const spec = { mode: "raw", site: "site_id", lon: "longitude", lat: "latitude", sample: null, category: null, count: null, categories: [], value: null };
  return {
    points: { file: "map_points.csv", glyph: "point", text: points.join("\n") + "\n", spec },
    bubbles: { file: "map_bubbles.csv", glyph: "bubble", text: bubbles.join("\n") + "\n", spec: { ...spec, sample: "sample_id" } },
    pies: { file: "map_pies.csv", glyph: "pie", text: pies.join("\n") + "\n", spec: { ...spec, sample: "sample_id", category: "haplogroup" } },
  };
}

export const MAP_EXAMPLES = build();

// Phylogeography example: two samples per site of the points example, a tree whose clades follow longitude, and the
// relation table that links each tip (sample_id) to its site (site_id).
function buildPhylogeo() {
  const r = rng(20261023);
  const samples = SITES.flatMap(([site, lon]) => [0, 1].map(() => ({ site, lon })))
    .sort((a, b) => a.lon - b.lon || a.site.localeCompare(b.site))
    .map((x, i) => ({ ...x, id: `P${String(i + 1).padStart(2, "0")}` }));
  const len = () => (0.05 + r() * 0.25).toFixed(3);
  const split = (list) => {
    if (list.length === 1) return `${list[0].id}:${len()}`;
    const cut = 1 + Math.floor(r() * (list.length - 1));
    return `(${split(list.slice(0, cut))},${split(list.slice(cut))}):${len()}`;
  };
  const links = ["sample_id,site_id", ...samples.map((x) => `${x.id},${x.site}`)];
  return {
    tree: { file: "phylogeo_tree.nwk", text: split(samples).replace(/:[\d.]+$/, "") + ";\n" },
    links: { file: "phylogeo_links.csv", text: links.join("\n") + "\n" },
  };
}

export const PHYLOGEO = buildPhylogeo();
