export const APPEARANCE_KEY = "taijitree.appearance";
export const APPEARANCE_MODES = ["system", "light", "dark"];
export const resolveAppearance = (mode, dark) => mode === "system" ? (dark ? "dark" : "light") : mode;
export function readAppearance(storage) {
  try {
    const mode = storage?.getItem(APPEARANCE_KEY);
    return APPEARANCE_MODES.includes(mode) ? mode : "system";
  } catch { return "system"; }
}
export const ACCENT_KEY = "taijitree.accent";
export const ACCENT_PRESETS = ["#0e9aa7", "#1a9b5b", "#7a4fe0", "#e0661a", "#d6407f"];
const HEX = /^#[\da-f]{6}$/i;
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexOf = rgb => "#" + rgb.map(c => Math.round(c).toString(16).padStart(2, "0")).join("");
const mix = (rgb, target, t) => rgb.map((c, i) => c + (target[i] - c) * t);
const relativeLuminance = rgb => rgb.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
export function readAccent(storage) {
  try {
    const value = storage?.getItem(ACCENT_KEY);
    return HEX.test(value) ? value.toLowerCase() : null;
  } catch { return null; }
}
export function deriveAccent(hex, actual) {
  const base = rgbOf(hex), dark = actual === "dark";
  const accent = dark ? mix(base, [255, 255, 255], 0.35) : base;
  const hover = dark ? mix(base, [255, 255, 255], 0.55) : mix(base, [0, 0, 0], 0.18);
  return {
    "--accent": hexOf(accent), "--accent-hover": hexOf(hover),
    "--accent-soft": `rgba(${accent.map(Math.round).join(",")},${dark ? 0.17 : 0.12})`,
    "--on-accent": relativeLuminance(accent) > 0.4 ? "#171d28" : "#ffffff",
  };
}
export function automaticColors(actual, explicit = {}) {
  const bgcolor = explicit.bgcolor ?? (actual === "dark" ? "#24262B" : "#FFFFFF");
  const effective = bgcolor === "transparent" ? (actual === "dark" ? "#24262B" : "#FFFFFF") : bgcolor;
  const rgb = /^#[\da-f]{6}$/i.test(effective) ? [1, 3, 5].map(i => parseInt(effective.slice(i, i + 2), 16) / 255) : [1, 1, 1];
  const luminance = rgb.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  return { bgcolor, fgcolor: explicit.fgcolor ?? (luminance < 0.179 ? "#F2F3F5" : "#000000") };
}
export function createAppearance({ storage, media, target, onChange }) {
  let mode = readAppearance(storage);
  let accent = readAccent(storage);
  const apply = () => {
    const actual = resolveAppearance(mode, !!media?.matches);
    target.setAttribute("data-appearance", actual);
    for (const name of ["--accent", "--accent-hover", "--accent-soft", "--on-accent"]) target.style?.removeProperty(name);
    if (accent) for (const [name, value] of Object.entries(deriveAccent(accent, actual))) target.style?.setProperty(name, value);
    onChange?.(actual, mode);
  };
  const changed = () => { if (mode === "system") apply(); };
  media?.addEventListener("change", changed);
  apply();
  return {
    get mode() { return mode; },
    get accent() { return accent; },
    setAccent(value) {
      accent = HEX.test(value) ? value.toLowerCase() : null;
      try { accent ? storage?.setItem(ACCENT_KEY, accent) : storage?.removeItem(ACCENT_KEY); } catch {}
      apply();
    },
    setMode(value) {
      if (!APPEARANCE_MODES.includes(value)) return;
      mode = value;
      try { storage?.setItem(APPEARANCE_KEY, mode); } catch {}
      apply();
    },
    destroy() { media?.removeEventListener("change", changed); },
  };
}
