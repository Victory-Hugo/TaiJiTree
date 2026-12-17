// Inverse map projections (projected position → longitude/latitude relative to the central meridian) for the projections
// of map.js, and the Web Mercator metres of raster files. A position outside the projection's outline gives NaN.
const RAD = Math.PI / 180;
const R_MERC = 6378137;
export const MERCATOR_LAT = 85.0511287798066;

const EE = [1.340264, -0.081106, 0.000893, 0.003796];
const EE_M = Math.sqrt(3) / 2;
const NE_Y = [1.007226, 0.015085, -0.044475, 0.028874, -0.005916];

function inverseEqualEarth(x, y) {
  const lMax = Math.asin(EE_M);
  const yMax = lMax * (EE[0] + EE[1] * lMax ** 2 + lMax ** 6 * (EE[2] + EE[3] * lMax ** 2));
  if (!(Math.abs(y) <= yMax)) return [NaN, NaN];
  let l = y;
  for (let i = 0; i < 20; i++) {
    const l2 = l * l;
    const l6 = l2 * l2 * l2;
    const f = l * (EE[0] + EE[1] * l2 + l6 * (EE[2] + EE[3] * l2)) - y;
    const d = EE[0] + 3 * EE[1] * l2 + l6 * (7 * EE[2] + 9 * EE[3] * l2);
    const step = f / d;
    l -= step;
    if (Math.abs(step) < 1e-12) break;
  }
  const l2 = l * l;
  const l6 = l2 * l2 * l2;
  const d = EE[0] + 3 * EE[1] * l2 + l6 * (7 * EE[2] + 9 * EE[3] * l2);
  const lon = (x * EE_M * d) / Math.cos(l) / RAD;
  const lat = Math.asin(Math.sin(l) / EE_M) / RAD;
  return Math.abs(lon) <= 180 + 1e-9 ? [lon, lat] : [NaN, NaN];
}

function inverseNaturalEarth(x, y) {
  const yy = (p) => { const p2 = p * p; return p * (NE_Y[0] + p2 * (NE_Y[1] + p2 * p2 * (NE_Y[2] + NE_Y[3] * p2 + NE_Y[4] * p2 * p2))); };
  const half = Math.PI / 2;
  if (!(Math.abs(y) <= yy(half))) return [NaN, NaN];
  let p = y;
  for (let i = 0; i < 30; i++) {
    const p2 = p * p;
    const p6 = p2 * p2 * p2;
    const d = NE_Y[0] + 3 * NE_Y[1] * p2 + p6 * (7 * NE_Y[2] + 9 * NE_Y[3] * p2 + 11 * NE_Y[4] * p2 * p2);
    const step = (yy(p) - y) / d;
    p -= step;
    if (Math.abs(step) < 1e-12) break;
  }
  const p2 = p * p;
  const p4 = p2 * p2;
  const fx = 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4));
  const lon = x / fx / RAD;
  return Math.abs(lon) <= 180 + 1e-9 && Math.abs(p) <= half + 1e-9 ? [lon, p / RAD] : [NaN, NaN];
}

export const INVERSE_PROJECTIONS = {
  equirectangular: (x, y) => (Math.abs(x) <= Math.PI + 1e-12 && Math.abs(y) <= Math.PI / 2 + 1e-12 ? [x / RAD, y / RAD] : [NaN, NaN]),
  mercator: (x, y) => (Math.abs(x) <= Math.PI + 1e-12 ? [x / RAD, (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD] : [NaN, NaN]),
  equal_earth: inverseEqualEarth,
  natural_earth: inverseNaturalEarth,
};

// Web Mercator (EPSG:3857) metres of a longitude and latitude, and back.
export const toWebMercator = (lon, lat) => {
  const p = Math.max(-MERCATOR_LAT, Math.min(MERCATOR_LAT, lat)) * RAD;
  return [R_MERC * lon * RAD, R_MERC * Math.log(Math.tan(Math.PI / 4 + p / 2))];
};
export const fromWebMercator = (x, y) => [(x / R_MERC) / RAD, (2 * Math.atan(Math.exp(y / R_MERC)) - Math.PI / 2) / RAD];
export const WEB_MERCATOR_EXTENT = R_MERC * Math.PI;
