// ggplot2 line types (units are multiples of the line width): dashed "44", dotted "13", dotdash "1343", longdash "73", twodash "2262".
export const LINETYPES = { solid: [], dashed: [4, 4], dotted: [1, 3], dotdash: [1, 3, 4, 3], longdash: [7, 3], twodash: [2, 2, 6, 2], blank: null };
export const LINETYPE_NAMES = Object.keys(LINETYPES);
const BY_NUMBER = ["blank", "solid", "dashed", "dotted", "dotdash", "longdash", "twodash"];
const ALIASES = { dash: "dashed", dot: "dotted", none: "blank" };

export function linetypeName(type) {
  if (typeof type === "number" || /^[0-6]$/.test(String(type))) return BY_NUMBER[Number(type)] ?? "solid";
  const name = ALIASES[type] ?? type;
  return name in LINETYPES ? name : "solid";
}

