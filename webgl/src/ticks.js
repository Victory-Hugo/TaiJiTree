// Axis breaks as ggplot2 chooses them: labeling::extended() (Talbot, Lin and Hanrahan) over the panel's range, and
// the labels format() gives them (a common number of decimals).
const Q = [1, 5, 2, 2.5, 4, 3];
const W = [0.25, 0.2, 0.5, 0.05];
const EPS = Number.EPSILON * 100;

const simplicityMax = (q, j) => 1 - Q.indexOf(q) / (Q.length - 1) - j + 1;
const densityMax = (k, m) => (k >= m ? 2 - (k - 1) / (m - 1) : 1);
const coverageMax = (dmin, dmax, span) => {
  const range = dmax - dmin;
  if (span > range) {
    const half = (span - range) / 2;
    return 1 - (0.5 * (half * half + half * half)) / (0.1 * range) ** 2;
  }
  return 1;
};
const mod = (a, b) => ((a % b) + b) % b;
const simplicity = (q, j, lmin, lmax, lstep) => {
  const v = (mod(lmin, lstep) < EPS || lstep - mod(lmin, lstep) < EPS) && lmin <= 0 && lmax >= 0 ? 1 : 0;
  return 1 - Q.indexOf(q) / (Q.length - 1) - j + v;
};
const coverage = (dmin, dmax, lmin, lmax) => 1 - (0.5 * ((dmax - lmax) ** 2 + (dmin - lmin) ** 2)) / (0.1 * (dmax - dmin)) ** 2;
const density = (k, m, dmin, dmax, lmin, lmax) => {
  const r = (k - 1) / (lmax - lmin);
  const rt = (m - 1) / (Math.max(lmax, dmax) - Math.min(dmin, lmin));
  return 2 - Math.max(r / rt, rt / r);
};

export function extendedBreaks(dmin, dmax, m = 5) {
  if (dmin > dmax) [dmin, dmax] = [dmax, dmin];
  if (dmax - dmin < EPS) return Array.from({ length: m }, (_, i) => dmin + ((dmax - dmin) * i) / (m - 1));
  let best = { score: -2 };
  for (let j = 1; j < Infinity; j++) {
    let done = false;
    for (const q of Q) {
      const sm = simplicityMax(q, j);
      if (W[0] * sm + W[1] + W[2] + W[3] < best.score) {
        done = true;
        break;
      }
      for (let k = 2; k < Infinity; k++) {
        const dm = densityMax(k, m);
        if (W[0] * sm + W[1] + W[2] * dm + W[3] < best.score) break;
        const delta = (dmax - dmin) / (k + 1) / j / q;
        for (let z = Math.ceil(Math.log10(delta)); z < Infinity; z++) {
          const step = j * q * 10 ** z;
          const cm = coverageMax(dmin, dmax, step * (k - 1));
          if (W[0] * sm + W[1] * cm + W[2] * dm + W[3] < best.score) break;
          const minStart = Math.floor(dmax / step) * j - (k - 1) * j;
          const maxStart = Math.ceil(dmin / step) * j;
          if (minStart > maxStart) continue;
          for (let start = minStart; start <= maxStart; start++) {
            const lmin = start * (step / j);
            const lmax = lmin + step * (k - 1);
            const score = W[0] * simplicity(q, j, lmin, lmax, step) + W[1] * coverage(dmin, dmax, lmin, lmax) + W[2] * density(k, m, dmin, dmax, lmin, lmax) + W[3];
            if (score > best.score) best = { lmin, lmax, lstep: step, score };
          }
        }
      }
    }
    if (done) break;
  }
  const out = [];
  const count = Math.round((best.lmax - best.lmin) / best.lstep);
  for (let i = 0; i <= count; i++) out.push(best.lmin + i * best.lstep);
  return out;
}

// format() of a numeric vector as R does it with 7 significant digits: fixed notation with a common number of decimals,
// or scientific notation when that is narrower.
export function formatBreaks(breaks) {
  const info = breaks.map((x) => {
    if (x === 0) return { kp: 0, nsig: 1 };
    const [mant, exp] = Math.abs(x).toExponential(6).split("e");
    return { kp: Number(exp), nsig: mant.replace(".", "").replace(/0+$/, "").length };
  });
  const neg = breaks.some((x) => x < 0) ? 1 : 0;
  const mxsl = Math.max(...info.map((i) => (i.kp >= 0 ? i.kp + 1 : 1)));
  const rgt = Math.max(0, ...info.map((i) => Math.max(0, i.nsig - i.kp - 1)));
  const wFixed = neg + mxsl + (rgt > 0 ? rgt + 1 : 0);
  const mxns = Math.max(...info.map((i) => i.nsig));
  const wExp = Math.max(...info.map((i) => Math.abs(i.kp))) >= 100 ? 5 : 4;
  const wSci = neg + (mxns > 1 ? mxns + 1 : 1) + wExp;
  if (wFixed <= wSci) return breaks.map((x) => (Object.is(x, -0) ? 0 : x).toFixed(rgt));
  return breaks.map((x) => {
    const [mant, exp] = (Object.is(x, -0) ? 0 : x).toExponential(mxns - 1).split("e");
    const e = Number(exp);
    return `${mant}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  });
}

// The breaks ggplot2 draws for a continuous range (the panel's limits already expanded) and their labels.
export function axisTicks(lo, hi) {
  const breaks = extendedBreaks(lo, hi, 5).filter((b) => b >= lo && b <= hi);
  return { breaks, labels: formatBreaks(breaks) };
}

// Breaks of an axis `roomPx` long whose labels need `needPx` each along it: fewer breaks are taken until neighbours keep
// clear, down to the two ends and then one (as extra_breaks() in R).
export function fitTicks(lo, hi, roomPx, needPx) {
  const pick = (m) => extendedBreaks(lo, hi, m).filter((b) => b >= lo && b <= hi);
  const fits = (at) => {
    if (at.length < 2) return true;
    const s = [...at].sort((a, b) => a - b);
    let gap = Infinity;
    for (let i = 1; i < s.length; i++) gap = Math.min(gap, s[i] - s[i - 1]);
    return (gap / (hi - lo)) * roomPx >= needPx;
  };
  const all = pick(5);
  let at = all;
  if (Number.isFinite(roomPx) && hi > lo) {
    for (let m = at.length; !fits(at) && m > 2; ) {
      m--;
      const c = pick(m);
      if (c.length >= 2 && c.length < at.length) at = c;
    }
    if (!fits(at)) at = [all[0], all[all.length - 1]];
    if (!fits(at)) at = [at[0]];
  }
  return { breaks: at, labels: formatBreaks(at) };
}
