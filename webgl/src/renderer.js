import { lodMinLevel, fillRows } from "./geometry.js";
import { transposed } from "./view.js";

const LINE_HEAD = `#version 300 es
in int a_id;
in int a_lc;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
uniform vec2 u_off;
uniform int u_ghost;
uniform int u_min;
uniform int u_n;
uniform int u_on;
uniform ivec4 u_r;
uniform vec4 u_color;
uniform vec4 u_hl;
uniform int u_tint;
uniform int u_swap;
uniform sampler2D u_tex;
uniform int u_grad;
uniform highp sampler2D u_val;
flat out vec4 v_color;
flat out vec2 v_t;
out float v_s;
vec2 ndc(vec2 p) {
  vec2 d = ((u_swap == 1 ? p.yx : p) - u_c) * u_k + u_off;
  return vec2(d.x, u_flip == 1 ? d.y : -d.y);
}
bool ghosted() {
  if (u_ghost == 1 && a_lc >= u_min) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    v_color = u_color;
    v_t = vec2(-2.0);
    v_s = 0.0;
    return true;
  }
  return false;
}
// Bit 30 of a_id marks parent -> child branch segments; for gradients it takes the scale positions of the two ends of the branch (-1 is NA, -2 means no gradient).
void shade(float s) {
  int id = a_id & 0x3FFFFFFF;
  bool hit = u_on == 1 && (id < u_n ? (id >= u_r.x && id < u_r.y) : (id >= u_r.z && id < u_r.w));
  v_color = hit ? u_hl : (u_tint == 1 ? texelFetch(u_tex, ivec2(id % 2048, id / 2048), 0) : u_color);
  v_t = vec2(-2.0);
  v_s = s;
  if (!hit && u_grad == 1 && (a_id & 0x40000000) != 0) v_t = texelFetch(u_val, ivec2(id % 2048, id / 2048), 0).rg;
}
`;

const LINE_VS = `${LINE_HEAD}
in vec2 a_pos;
void main() {
  if (ghosted()) return;
  gl_Position = vec4(ndc(a_pos), 0.0, 1.0);
  shade(float(gl_VertexID & 1));
}`;

// One instance per segment; corners come from gl_VertexID (triangle strip) and are offset in pixels. Caps extend the
// quad by half the width (square, round) or not at all (butt); v_d is the distance from the segment start for dashes.
const QUAD_VS = `${LINE_HEAD}
in vec2 a_p0;
in vec2 a_p1;
uniform vec2 u_px;
uniform float u_w;
uniform int u_cap;
out float v_d;
out float v_perp;
flat out float v_len;
void main() {
  if (ghosted()) return;
  vec2 a = ndc(a_p0);
  vec2 b = ndc(a_p1);
  vec2 dir = (b - a) / u_px;
  float len = length(dir);
  vec2 t = len > 0.0 ? dir / len : vec2(1.0, 0.0);
  float along = float(gl_VertexID & 1);
  float side = (gl_VertexID & 2) == 2 ? 0.5 : -0.5;
  float ext = u_cap == 0 ? 0.0 : 0.5 * u_w;
  vec2 off = vec2(-t.y, t.x) * side * u_w + t * (along - 0.5) * 2.0 * ext;
  gl_Position = vec4(mix(a, b, along) + off * u_px, 0.0, 1.0);
  v_d = along * len + (along - 0.5) * 2.0 * ext;
  v_perp = side * u_w;
  v_len = len;
  shade(along + (along - 0.5) * 2.0 * ext / max(len, 1e-6));
}`;

// The branch gradient matches R's 50-point geom_path: 49 segments, each taking the value at its start, then interpolated on the 256-step ramp of mapColumn().
const LINE_FS = `#version 300 es
precision highp float;
uniform sampler2D u_ramp;
uniform vec4 u_na;
flat in vec4 v_color;
flat in vec2 v_t;
in float v_s;
out vec4 o;
void main() {
  if (v_t.x < -1.5) {
    o = v_color;
    return;
  }
  if (v_t.y < 0.0) {
    o = u_na;
    return;
  }
  float k = min(floor(clamp(v_s, 0.0, 1.0) * 49.0), 48.0);
  float p = clamp((v_t.x + (v_t.y - v_t.x) * k / 49.0) * 255.0, 0.0, 255.0);
  int i = min(254, int(p));
  vec3 a = texelFetch(u_ramp, ivec2(i, 0), 0).rgb;
  vec3 b = texelFetch(u_ramp, ivec2(i + 1, 0), 0).rgb;
  o = vec4(mix(a, b, p - float(i)), 1.0);
}`;

// Branch segments with line types and caps: the line shader plus a dash test along the segment and round end caps.
const QUAD_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_ramp;
uniform vec4 u_na;
uniform int u_cap;
uniform float u_w;
uniform vec4 u_dash;
uniform int u_dn;
flat in vec4 v_color;
flat in vec2 v_t;
in float v_s;
in float v_d;
in float v_perp;
flat in float v_len;
out vec4 o;
bool dashOn(float d) {
  float period = u_dash.x + u_dash.y + (u_dn > 2 ? u_dash.z + u_dash.w : 0.0);
  float p = mod(d, period);
  if (p < u_dash.x) return true;
  p -= u_dash.x + u_dash.y;
  return u_dn > 2 && p >= 0.0 && p < u_dash.z;
}
void main() {
  if (u_cap == 1) {
    if (v_d < 0.0 && length(vec2(v_d, v_perp)) > 0.5 * u_w) discard;
    if (v_d > v_len && length(vec2(v_d - v_len, v_perp)) > 0.5 * u_w) discard;
  }
  if (u_dn > 0 && !dashOn(clamp(v_d, 0.0, v_len))) discard;
  if (v_t.x < -1.5) {
    o = v_color;
    return;
  }
  if (v_t.y < 0.0) {
    o = u_na;
    return;
  }
  float k = min(floor(clamp(v_s, 0.0, 1.0) * 49.0), 48.0);
  float p = clamp((v_t.x + (v_t.y - v_t.x) * k / 49.0) * 255.0, 0.0, 255.0);
  int i = min(254, int(p));
  vec3 a = texelFetch(u_ramp, ivec2(i, 0), 0).rgb;
  vec3 b = texelFetch(u_ramp, ivec2(i + 1, 0), 0).rgb;
  o = vec4(mix(a, b, p - float(i)), 1.0);
}`;

// One instance per collapsed triangle, grown by a pixel margin and shaded with analytic edge coverage so the slanted sides are antialiased.
const WEDGE_VS = `#version 300 es
in vec2 a_a;
in vec2 a_b;
in vec2 a_c;
in float a_fill;
in vec2 a_seg;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
uniform vec2 u_res;
uniform float u_pad;
flat out vec3 v_l0;
flat out vec3 v_l1;
flat out vec3 v_l2;
flat out float v_fill;
flat out vec2 v_seg;
flat out vec4 v_base;
flat out vec2 v_apex;
vec2 toPx(vec2 p) {
  vec2 d = (p - u_c) * u_k;
  return (vec2(d.x, u_flip == 1 ? d.y : -d.y) * 0.5 + 0.5) * u_res;
}
vec3 inward(vec2 a, vec2 b, float s) {
  vec2 e = b - a;
  float l = length(e);
  vec2 n = l > 1e-6 ? s * vec2(-e.y, e.x) / l : vec2(0.0);
  return vec3(n, -dot(n, a));
}
void main() {
  vec2 pa = toPx(a_a);
  vec2 pb = toPx(a_b);
  vec2 pc = toPx(a_c);
  vec2 u = pb - pa;
  vec2 w = pc - pa;
  float s = u.x * w.y - u.y * w.x >= 0.0 ? 1.0 : -1.0;
  vec3 l0 = inward(pa, pb, s);
  vec3 l1 = inward(pb, pc, s);
  vec3 l2 = inward(pc, pa, s);
  v_l0 = l0;
  v_l1 = l1;
  v_l2 = l2;
  v_fill = a_fill;
  v_seg = a_seg;
  v_apex = pa;
  v_base = vec4(pb - pa, pc - pa);
  vec2 p = gl_VertexID == 0 ? pa : (gl_VertexID == 1 ? pb : pc);
  vec2 n0 = gl_VertexID == 0 ? l2.xy : (gl_VertexID == 1 ? l0.xy : l1.xy);
  vec2 n1 = gl_VertexID == 0 ? l0.xy : (gl_VertexID == 1 ? l1.xy : l2.xy);
  vec2 m = -(n0 + n1) / max(1.0 + dot(n0, n1), 1e-4) * u_pad;
  float len = length(m);
  if (len > 64.0 * u_pad) m *= 64.0 * u_pad / len;
  gl_Position = vec4((p + m) / u_res * 2.0 - 1.0, 0.0, 1.0);
}`;

const WEDGE_FS = `#version 300 es
precision highp float;
uniform vec4 u_fillColor;
uniform vec4 u_edgeColor;
uniform float u_bw;
uniform sampler2D u_pieces;
flat in vec3 v_l0;
flat in vec3 v_l1;
flat in vec3 v_l2;
flat in float v_fill;
flat in vec2 v_seg;
flat in vec4 v_base;
flat in vec2 v_apex;
out vec4 o;
ivec2 texel(int i) { return ivec2(i & 1023, i >> 10); }
// Colour of the piece of the wedge under this fragment: pieces are the cuts of the triangle by lines through the apex,
// so the piece is found from where the line apex -> fragment meets the base.
vec4 pieceColor() {
  vec2 d = gl_FragCoord.xy - v_apex;
  float det = v_base.x * v_base.w - v_base.y * v_base.z;
  float s = (d.x * v_base.w - d.y * v_base.z) / det;
  float r = (v_base.x * d.y - v_base.y * d.x) / det;
  float t = s + r > 1e-9 ? clamp(r / (s + r), 0.0, 1.0) : 0.5;
  int lo = 0;
  int hi = int(v_seg.y) - 1;
  int first = int(v_seg.x);
  while (lo < hi) {
    int mid = (lo + hi) >> 1;
    if (texelFetch(u_pieces, texel(2 * (first + mid) + 1), 0).r > t) hi = mid;
    else lo = mid + 1;
  }
  return texelFetch(u_pieces, texel(2 * (first + lo)), 0);
}
void main() {
  vec3 p = vec3(gl_FragCoord.xy, 1.0);
  float e = min(dot(v_l0, p), min(dot(v_l1, p), dot(v_l2, p)));
  vec4 fillC = v_seg.y > 0.5 ? pieceColor() : vec4(u_fillColor.rgb, 1.0);
  float fillA = clamp(e + 0.5, 0.0, 1.0) * v_fill * u_fillColor.a * fillC.a;
  float edgeA = clamp(0.5 * u_bw + 0.5 - abs(e), 0.0, 1.0) * u_edgeColor.a;
  float alpha = edgeA + fillA * (1.0 - edgeA);
  if (alpha <= 0.0) discard;
  o = vec4((u_edgeColor.rgb * edgeA + fillC.rgb * fillA * (1.0 - edgeA)) / alpha, alpha);
}`;

const GHOST_VS = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const GHOST_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
in vec2 v_uv;
out vec4 o;
void main() { o = vec4(texture(u_tex, v_uv).rgb, u_alpha); }`;

const POINT_FS = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 o;
void main() { o = u_color; }`;

const POINT_VS = `#version 300 es
in vec2 a_pos;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
uniform float u_size;
void main() {
  vec2 d = (a_pos - u_c) * u_k;
  gl_Position = vec4(d.x, u_flip == 1 ? d.y : -d.y, 0.0, 1.0);
  gl_PointSize = u_size;
}`;

const MARK_VS = `#version 300 es
in vec2 a_pos;
in vec4 a_color;
in float a_scale;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
uniform float u_size;
flat out vec4 v_color;
flat out float v_size;
void main() {
  vec2 d = (a_pos - u_c) * u_k;
  gl_Position = vec4(d.x, u_flip == 1 ? d.y : -d.y, 0.0, 1.0);
  v_size = u_size * a_scale;
  gl_PointSize = v_size;
  v_color = a_color;
}`;

// Triangles with a colour per vertex (outer annotation cells and bars).
const FILL_VS = `#version 300 es
in vec2 a_pos;
in vec4 a_color;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
flat out vec4 v_color;
void main() {
  vec2 d = (a_pos - u_c) * u_k;
  gl_Position = vec4(d.x, u_flip == 1 ? d.y : -d.y, 0.0, 1.0);
  v_color = a_color;
}`;

// Axis-aligned cells, one instance each: a_box holds two opposite corners and the four strip vertices are the corners.
const RECT_VS = `#version 300 es
in vec4 a_box;
in vec4 a_color;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
flat out vec4 v_color;
void main() {
  vec2 p = vec2((gl_VertexID & 2) == 0 ? a_box.x : a_box.z, (gl_VertexID & 1) == 0 ? a_box.y : a_box.w);
  vec2 d = (p - u_c) * u_k;
  gl_Position = vec4(d.x, u_flip == 1 ? d.y : -d.y, 0.0, 1.0);
  v_color = a_color;
}`;

const FILL_FS = `#version 300 es
precision mediump float;
flat in vec4 v_color;
out vec4 o;
void main() { o = v_color; }`;

const MARK_FS = `#version 300 es
precision mediump float;
uniform int u_shape;
flat in highp float v_size;
flat in vec4 v_color;
out vec4 o;
bool tri(vec2 p, float s) { return p.y <= 0.8 * s && p.y >= -0.8 * s && abs(p.x) <= (0.8 * s - p.y) * 0.577; }
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  p.y = -p.y;
  float w = min(0.5, 3.0 / v_size);
  float r = length(p);
  bool hit;
  if (u_shape == 16) hit = r <= 1.0;
  else if (u_shape == 1) hit = r <= 1.0 && r >= 1.0 - w;
  else if (u_shape == 17) hit = tri(p, 1.0);
  else if (u_shape == 2) hit = tri(p, 1.0) && !tri(p + vec2(0.0, 0.28 * w), 1.0 - 1.6 * w);
  else if (u_shape == 15) hit = max(abs(p.x), abs(p.y)) <= 0.8;
  else if (u_shape == 0) hit = max(abs(p.x), abs(p.y)) <= 0.8 && max(abs(p.x), abs(p.y)) >= 0.8 - w;
  else if (u_shape == 3) hit = (abs(p.x) <= w * 0.5 || abs(p.y) <= w * 0.5) && max(abs(p.x), abs(p.y)) <= 0.9;
  else hit = (abs(p.x - p.y) <= w * 0.7 || abs(p.x + p.y) <= w * 0.7) && max(abs(p.x), abs(p.y)) <= 0.75;
  if (!hit) discard;
  o = v_color;
}`;

// Node pies: one screen-space quad per slice (six vertices in a plain buffer: instanced draws are slow in software
// renderers); the fragment shader keeps the slice by
// angle and distance, so a pie is round at any x / y scale. Radii are in size units times u_rs (device px per unit).
// The border straddles the outline as R's polygon stroke does: half inside, half outside.
const PIE_VS = `#version 300 es
in vec2 a_c;
in vec2 a_ang;
in float a_r;
in vec4 a_color;
uniform vec2 u_c;
uniform vec2 u_k;
uniform int u_flip;
uniform float u_rs;
uniform vec2 u_px;
uniform float u_bw;
out vec2 v_p;
flat out float v_r;
flat out vec4 v_e;
flat out int v_kind;
flat out vec4 v_color;
const float TAU = 6.28318530718;
void main() {
  float r = a_r * u_rs;
  float pad = u_bw * 0.5 + 1.0;
  float span = a_ang.x - a_ang.y;
  vec2 e0 = vec2(cos(a_ang.x), sin(a_ang.x));
  vec2 e1 = vec2(cos(a_ang.y), sin(a_ang.y));
  // Bounding box of the sector (y up, pixels from the centre): the centre, both arc ends and every axis
  // direction swept from the end angle counter-clockwise to the start angle.
  vec2 lo = vec2(0.0);
  vec2 hi = vec2(0.0);
  v_kind = span >= TAU - 1e-4 ? 0 : span > 3.14159265359 ? 2 : 1;
  if (v_kind == 0) {
    lo = vec2(-r);
    hi = vec2(r);
  } else {
    lo = min(min(lo, r * e0), r * e1);
    hi = max(max(hi, r * e0), r * e1);
    for (int i = 0; i < 4; i++) {
      float phi = float(i) * 1.57079632679;
      if (mod(phi - a_ang.y, TAU) <= span) {
        vec2 e = r * vec2(cos(phi), sin(phi));
        lo = min(lo, e);
        hi = max(hi, e);
      }
    }
  }
  lo -= pad;
  hi += pad;
  // Six vertices per slice (two triangles); the corner comes from the vertex's place in its slice.
  int k = gl_VertexID % 6;
  int c = k < 3 ? k : k - 2;
  vec2 corner = vec2(float(c & 1), float((c >> 1) & 1));
  vec2 off = mix(lo, hi, corner);
  vec2 d = (a_c - u_c) * u_k;
  gl_Position = vec4(vec2(d.x, u_flip == 1 ? d.y : -d.y) + off * u_px, 0.0, 1.0);
  v_p = off;
  v_r = r;
  v_e = vec4(e0, e1);
  v_color = a_color;
}`;

// Sector membership and edge distances from the two edge directions (no trigonometry per fragment). v_kind: 0 full
// circle, 1 sector up to a half turn, 2 larger sector.
const PIE_FS = `#version 300 es
precision highp float;
uniform float u_bw;
uniform vec4 u_border;
in vec2 v_p;
flat in float v_r;
flat in vec4 v_e;
flat in int v_kind;
flat in vec4 v_color;
out vec4 o;
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
float edge(vec2 e, vec2 p, float d) { return dot(p, e) > 0.0 ? abs(cross2(e, p)) : d; }
void main() {
  float d = length(v_p);
  float hb = u_bw * 0.5;
  float cov = clamp(v_r + hb + 0.5 - d, 0.0, 1.0);
  if (cov <= 0.0 || v_r <= 0.0) discard;
  float b = hb > 0.0 ? clamp(d - (v_r - hb) + 0.5, 0.0, 1.0) : 0.0;
  if (v_kind != 0) {
    vec2 e0 = v_e.xy;
    vec2 e1 = v_e.zw;
    bool a = cross2(e1, v_p) >= 0.0;
    bool c = cross2(v_p, e0) >= 0.0;
    bool inside = v_kind == 1 ? a && c : a || c;
    float near = min(edge(e0, v_p, d), edge(e1, v_p, d));
    if (!inside) {
      cov *= clamp(hb + 0.5 - near, 0.0, 1.0);
      if (cov <= 0.0) discard;
      b = hb > 0.0 ? 1.0 : b;
    } else if (hb > 0.0) {
      b = max(b, clamp(hb + 0.5 - near, 0.0, 1.0));
    }
  }
  vec4 col = mix(v_color, u_border, b);
  o = vec4(col.rgb, col.a * cov);
}`;

export const BRANCH_RGBA = [0.12, 0.14, 0.2, 1];
// Matches the defaults of collapse_fill_color / collapse_border_color / collapse_alpha in R (grey85, grey50, 0.8).
export const WEDGE_DEFAULT = { fill: "#D9D9D9", border: "#7F7F7F", alpha: 0.8 };
const unit = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export const wedgeColors = (s) => ({ fill: [...unit(s.fill), s.alpha], edge: [...unit(s.border), 1] });

function program(gl, vs, fs) {
  const make = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  const p = gl.createProgram();
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

export function createRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, powerPreference: "high-performance" });
  if (!gl) throw Object.assign(new Error("WebGL2 不可用"), { code: "noWebGL2" });

  const lineProg = program(gl, LINE_VS, LINE_FS);
  const quadProg = program(gl, QUAD_VS, QUAD_FS);
  const wedgeProg = program(gl, WEDGE_VS, WEDGE_FS);
  const ghostProg = program(gl, GHOST_VS, GHOST_FS);
  const pointProg = program(gl, POINT_VS, POINT_FS);
  const markProg = program(gl, MARK_VS, MARK_FS);
  const fillProg = program(gl, FILL_VS, FILL_FS);
  const rectProg = program(gl, RECT_VS, FILL_FS);
  const pieProg = program(gl, PIE_VS, PIE_FS);
  const u = (p, name) => gl.getUniformLocation(p, name);
  const LINE_UNIFORMS = ["c", "k", "off", "n", "on", "r", "color", "hl", "ghost", "min", "tint", "tex", "swap", "flip", "grad", "val", "ramp", "na"];
  const loc = {
    line: Object.fromEntries(LINE_UNIFORMS.map((k) => [k, u(lineProg, "u_" + k)])),
    quad: Object.fromEntries([...LINE_UNIFORMS, "px", "w", "cap", "dash", "dn"].map((k) => [k, u(quadProg, "u_" + k)])),
    wedge: Object.fromEntries(["c", "k", "flip", "res", "pad", "fillColor", "edgeColor", "bw", "pieces"].map((k) => [k, u(wedgeProg, "u_" + k)])),
    point: { c: u(pointProg, "u_c"), k: u(pointProg, "u_k"), size: u(pointProg, "u_size"), color: u(pointProg, "u_color"), flip: u(pointProg, "u_flip") },
    mark: Object.fromEntries(["c", "k", "size", "shape", "flip"].map((k) => [k, u(markProg, "u_" + k)])),
    fill: Object.fromEntries(["c", "k", "flip"].map((k) => [k, u(fillProg, "u_" + k)])),
    rect: Object.fromEntries(["c", "k", "flip"].map((k) => [k, u(rectProg, "u_" + k)])),
    pie: Object.fromEntries(["c", "k", "flip", "rs", "px", "bw", "border"].map((k) => [k, u(pieProg, "u_" + k)])),
  };
  const scaleLoc = gl.getAttribLocation(markProg, "a_scale");

  const idLoc = gl.getAttribLocation(lineProg, "a_id");
  const lcLoc = gl.getAttribLocation(lineProg, "a_lc");
  const q = { id: gl.getAttribLocation(quadProg, "a_id"), lc: gl.getAttribLocation(quadProg, "a_lc"), p0: gl.getAttribLocation(quadProg, "a_p0"), p1: gl.getAttribLocation(quadProg, "a_p1") };
  const segBuf = gl.createBuffer();
  const triBuf = gl.createBuffer();
  const wedgeFlagBuf = gl.createBuffer();
  const wedgeSegBuf = gl.createBuffer();
  const piecesTex = gl.createTexture();
  const idBuf = gl.createBuffer();
  const ghostBuf = gl.createBuffer();
  const ghostIdBuf = gl.createBuffer();
  const ghostLcBuf = gl.createBuffer();
  const pathBuf = gl.createBuffer();
  const ptBuf = gl.createBuffer();
  const annoBuf = gl.createBuffer();
  const fillPosBuf = gl.createBuffer();
  const fillColorBuf = gl.createBuffer();
  const rectBuf = gl.createBuffer();
  const rectColorBuf = gl.createBuffer();

  const mkVao = (setup) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    setup();
    gl.bindVertexArray(null);
    return vao;
  };
  const posAttr = (prog, buf) => () => {
    const a = gl.getAttribLocation(prog, "a_pos");
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  };
  const segVao = mkVao(() => {
    posAttr(lineProg, segBuf)();
    gl.bindBuffer(gl.ARRAY_BUFFER, idBuf);
    gl.enableVertexAttribArray(idLoc);
    gl.vertexAttribIPointer(idLoc, 1, gl.INT, 0, 0);
  });
  const ghostVao = mkVao(() => {
    posAttr(lineProg, ghostBuf)();
    gl.bindBuffer(gl.ARRAY_BUFFER, ghostIdBuf);
    gl.enableVertexAttribArray(idLoc);
    gl.vertexAttribIPointer(idLoc, 1, gl.INT, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ghostLcBuf);
    gl.enableVertexAttribArray(lcLoc);
    gl.vertexAttribIPointer(lcLoc, 1, gl.INT, 0, 0);
  });
  const quadVao = (bufs) => ({
    bufs,
    vao: mkVao(() => {
      const used = [q.p0, q.p1, bufs[1] && q.id, bufs[2] && q.lc].filter((x) => x != null && x !== false && x >= 0);
      for (const x of used) {
        gl.enableVertexAttribArray(x);
        gl.vertexAttribDivisor(x, 1);
      }
    }),
  });
  const segQuad = quadVao([segBuf, idBuf, null]);
  const ghostQuad = quadVao([ghostBuf, ghostIdBuf, ghostLcBuf]);
  const pathQuad = quadVao([pathBuf, null, null]);
  const annoQuad = quadVao([annoBuf, null, null]);
  function drawQuads({ vao, bufs: [pos, id, lc] }, first, count) {
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.vertexAttribPointer(q.p0, 2, gl.FLOAT, false, 16, first * 16);
    gl.vertexAttribPointer(q.p1, 2, gl.FLOAT, false, 16, first * 16 + 8);
    if (id) {
      gl.bindBuffer(gl.ARRAY_BUFFER, id);
      gl.vertexAttribIPointer(q.id, 1, gl.INT, 8, first * 8);
    }
    if (lc) {
      gl.bindBuffer(gl.ARRAY_BUFFER, lc);
      gl.vertexAttribIPointer(q.lc, 1, gl.INT, 8, first * 8);
    }
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }
  const wedgeVao = mkVao(() => {
    const instanced = (name, buf, size, stride, offset) => {
      const a = gl.getAttribLocation(wedgeProg, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(a, 1);
    };
    instanced("a_a", triBuf, 2, 24, 0);
    instanced("a_b", triBuf, 2, 24, 8);
    instanced("a_c", triBuf, 2, 24, 16);
    instanced("a_fill", wedgeFlagBuf, 1, 4, 0);
    instanced("a_seg", wedgeSegBuf, 2, 8, 0);
  });
  const pathVao = mkVao(posAttr(lineProg, pathBuf));
  const ptVao = mkVao(posAttr(pointProg, ptBuf));
  const annoVao = mkVao(posAttr(lineProg, annoBuf));
  const fillVao = mkVao(() => {
    posAttr(fillProg, fillPosBuf)();
    const a = gl.getAttribLocation(fillProg, "a_color");
    gl.bindBuffer(gl.ARRAY_BUFFER, fillColorBuf);
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 4, gl.UNSIGNED_BYTE, true, 0, 0);
  });

  const rectBoxLoc = gl.getAttribLocation(rectProg, "a_box");
  const rectColorLoc = gl.getAttribLocation(rectProg, "a_color");
  const rectVao = mkVao(() => {
    for (const a of [rectBoxLoc, rectColorLoc]) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribDivisor(a, 1);
    }
  });

  let geom = null;
  let wedgeFillCount = 0;
  let pathCount = 0;
  let ranges = [0, 0, 0, 0];
  let nTips = 0;
  let ptCount = 0;
  let branchColor = BRANCH_RGBA;
  let branchAlpha = false;
  let wedgeColor = wedgeColors(WEDGE_DEFAULT);
  let wedgeGroups = null;
  let tinted = false;
  let lineWidth = 0;
  let branchStyle = { dash: [], cap: 2 };
  let background = [1, 1, 1];
  let backgroundAlpha = 1;
  let hlAlpha = 1;
  let ghostAlpha = 0;
  let ghostSize = [0, 0];
  const frameTex = gl.createTexture();
  const frameVao = gl.createVertexArray();
  let annoDraws = [];
  let fillDraws = [];
  let markGroups = [];
  const colorTex = gl.createTexture();
  const valTex = gl.createTexture();
  const rampTex = gl.createTexture();
  let gradient = null;
  const stats = { segments: 0, calls: 0 };
  const timerExt = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const queries = [];
  let timed = false;

  const upload = (buf, data) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };

  // Collapse-independent geometry (g.yref) keeps its buffers of ids and LOD levels and its order; only the rows of the
  // vertices (and the culling ranges of the cells) are taken from the current layout and uploaded again.
  function setGeometry(g, lay = null) {
    const keep = g === geom && g.yref;
    geom = g;
    if (g.yref && g.filledFor !== lay) fillRows(g, lay);
    upload(segBuf, g.seg);
    upload(ghostBuf, g.ghost.seg);
    if (keep) return;
    upload(idBuf, g.ids);
    upload(ghostIdBuf, g.ghost.ids);
    upload(ghostLcBuf, g.ghost.lc);
    nTips = g.nTips;
  }

  const nearest = () => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };

  function setGradient(g) {
    gradient = null;
    if (!g) return;
    const rows = Math.ceil(g.values.length / 2 / 2048);
    const data = new Float32Array(rows * 2048 * 2);
    data.set(g.values);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, valTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, 2048, rows, 0, gl.RG, gl.FLOAT, data);
    nearest();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, rampTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, g.rampRgba);
    nearest();
    gl.activeTexture(gl.TEXTURE0);
    gradient = { na: Array.from(g.na, (b) => b / 255) };
  }

  function setBranchColor(color) {
    tinted = false;
    branchColor = BRANCH_RGBA;
    setGradient(color?.gradient);
    branchAlpha = !!gradient && gradient.na[3] < 1;
    if (!color) return;
    if (color.static) {
      branchColor = Array.from(color.static, (b) => b / 255);
      branchAlpha ||= branchColor[3] < 1;
      return;
    }
    for (let i = 3; i < color.rgba.length && !branchAlpha; i += 4) branchAlpha = color.rgba[i] < 255;
    const rows = Math.ceil(color.rgba.length / 4 / 2048);
    const data = new Uint8Array(rows * 2048 * 4);
    data.set(color.rgba);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2048, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    nearest();
    tinted = true;
  }

  function setWedgeStyle(style) {
    wedgeColor = wedgeColors(style);
  }

  function setWedges(w) {
    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ARRAY_BUFFER, w.fill, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, wedgeFlagBuf);
    gl.bufferData(gl.ARRAY_BUFFER, w.flags ?? new Float32Array(w.fill.length / 6).fill(1), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, wedgeSegBuf);
    gl.bufferData(gl.ARRAY_BUFFER, w.seg ?? new Float32Array(w.fill.length / 3), gl.DYNAMIC_DRAW);
    wedgeFillCount = w.fill.length / 6;
    wedgeGroups = w.groups ?? null;
  }

  // Pieces of multi-colour wedges (see wedgefill.js), 1024 texels per row.
  function setWedgePieces({ data, rows }) {
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, piecesTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1024, rows, 0, gl.RGBA, gl.FLOAT, data);
    for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
    gl.activeTexture(gl.TEXTURE0);
  }

  function setAnnotations(draws) {
    let total = 0;
    for (const d of draws) total += d.verts.length;
    const data = new Float32Array(total);
    let o = 0;
    annoDraws = draws.map((d) => {
      data.set(d.verts, o);
      const out = { owner: d.owner, mode: d.lines ? gl.LINES : gl.TRIANGLES, first: o / 2, count: d.verts.length / 2, color: d.color, width: d.width ?? 1 };
      o += d.verts.length;
      return out;
    });
    upload(annoBuf, data);
  }

  // Cells of each owner, merged into buffers and drawn by owner range: instanced cells (fill.rects, one box and one colour
  // per cell) in one buffer pair, per-vertex coloured triangles (fill.pos) in another.
  let fillSources = [];
  let softwareGl = null;
  function setFills(list) {
    if (list.length === fillSources.length && list.every((f, i) => f.fill === fillSources[i].fill && f.owner === fillSources[i].owner)) return;
    fillSources = list.slice();
    // A software rasterizer pays heavily for every instance (a heatmap of 3,000,000 cells took 15 s per frame instead of
    // 0.6 s), so there the cells are drawn from the listed triangles; hardware draws them as instances.
    const instanced = (fill) => fill.rects && !(softwareGl ??= isSoftware());
    let verts = 0;
    let cells = 0;
    for (const { fill } of list) {
      if (instanced(fill)) cells += fill.rects.length / 4;
      else verts += fill.pos.length / 2;
    }
    const sized = (buf, bytes) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
    };
    const put = (buf, at, data) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, at, data);
    };
    sized(fillPosBuf, verts * 8);
    sized(fillColorBuf, verts * 4);
    sized(rectBuf, cells * 16);
    sized(rectColorBuf, cells * 4);
    let v = 0;
    let c = 0;
    fillDraws = list.map(({ owner, fill }) => {
      if (instanced(fill)) {
        const count = fill.rects.length / 4;
        put(rectBuf, c * 16, fill.rects);
        put(rectColorBuf, c * 4, fill.cellRgba);
        const out = { owner, rect: true, first: c, count };
        c += count;
        return out;
      }
      const count = fill.pos.length / 2;
      put(fillPosBuf, v * 8, fill.pos);
      put(fillColorBuf, v * 4, fill.rgba);
      const out = { owner, rect: false, first: v, count };
      v += count;
      return out;
    });
  }

  function drawFills(owner, view, k) {
    let program = null;
    for (const d of fillDraws) {
      if (d.owner !== owner || !d.count) continue;
      const want = d.rect ? rectProg : fillProg;
      if (program !== want) {
        const F = d.rect ? loc.rect : loc.fill;
        gl.useProgram(want);
        gl.uniform2f(F.c, view.cx, view.cy);
        gl.uniform1i(F.flip, view.flip ? 1 : 0);
        gl.uniform2f(F.k, k[0], k[1]);
        if (!program) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
        gl.bindVertexArray(d.rect ? rectVao : fillVao);
        program = want;
      }
      if (d.rect) {
        gl.bindBuffer(gl.ARRAY_BUFFER, rectBuf);
        gl.vertexAttribPointer(rectBoxLoc, 4, gl.FLOAT, false, 16, d.first * 16);
        gl.bindBuffer(gl.ARRAY_BUFFER, rectColorBuf);
        gl.vertexAttribPointer(rectColorLoc, 4, gl.UNSIGNED_BYTE, true, 4, d.first * 4);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, d.count);
      } else gl.drawArrays(gl.TRIANGLES, d.first, d.count);
      stats.calls++;
    }
    if (program) {
      gl.disable(gl.BLEND);
      gl.useProgram(lineProg);
    }
  }

  // Groups passed again unchanged (the same object) keep their GPU buffers; the others are rebuilt.
  function setMarks(groups) {
    const keep = new Set(groups);
    const reuse = new Map();
    for (const g of markGroups) {
      if (keep.has(g.group)) {
        reuse.set(g.group, g);
        continue;
      }
      gl.deleteVertexArray(g.vao);
      gl.deleteBuffer(g.posBuf);
      gl.deleteBuffer(g.colorBuf);
      if (g.scaleBuf) gl.deleteBuffer(g.scaleBuf);
    }
    markGroups = groups.map((g) => {
      if (reuse.has(g)) return reuse.get(g);
      const posBuf = gl.createBuffer();
      const colorBuf = gl.createBuffer();
      const scaleBuf = g.scale ? gl.createBuffer() : null;
      const vao = mkVao(() => {
        posAttr(markProg, posBuf)();
        const a = gl.getAttribLocation(markProg, "a_color");
        gl.bindBuffer(gl.ARRAY_BUFFER, colorBuf);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        if (scaleBuf && scaleLoc >= 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, scaleBuf);
          gl.enableVertexAttribArray(scaleLoc);
          gl.vertexAttribPointer(scaleLoc, 1, gl.FLOAT, false, 0, 0);
        }
      });
      upload(posBuf, g.pos);
      upload(colorBuf, g.rgba);
      if (scaleBuf) upload(scaleBuf, g.scale);
      return { group: g, vao, posBuf, colorBuf, scaleBuf };
    });
  }

  // Pie groups passed again unchanged (the same object) keep their GPU buffers; the others are rebuilt. Each slice is
  // written as six interleaved vertices: centre (2 floats), start / end angle (2), radius (1), RGBA (4 bytes).
  let pieGroups = [];
  const PIE_STRIDE = 24;
  function setPies(groups) {
    const keep = new Set(groups);
    const reuse = new Map();
    for (const g of pieGroups) {
      if (keep.has(g.group)) {
        reuse.set(g.group, g);
        continue;
      }
      gl.deleteVertexArray(g.vao);
      gl.deleteBuffer(g.buf);
    }
    pieGroups = groups.map((g) => {
      if (reuse.has(g)) return reuse.get(g);
      const bytes = new ArrayBuffer(g.count * 6 * PIE_STRIDE);
      const f = new Float32Array(bytes);
      const u = new Uint32Array(bytes);
      const rgba = new Uint32Array(g.rgba.buffer, g.rgba.byteOffset, g.count);
      for (let s = 0, o = 0; s < g.count; s++) {
        const cx = g.center[s * 2];
        const cy = g.center[s * 2 + 1];
        const a0 = g.ang[s * 2];
        const a1 = g.ang[s * 2 + 1];
        const r = g.radius[s];
        const c = rgba[s];
        for (let j = 0; j < 6; j++, o += 6) {
          f[o] = cx;
          f[o + 1] = cy;
          f[o + 2] = a0;
          f[o + 3] = a1;
          f[o + 4] = r;
          u[o + 5] = c;
        }
      }
      const buf = gl.createBuffer();
      upload(buf, f);
      const vao = mkVao(() => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const attr = (name, size, offset, type = gl.FLOAT, norm = false) => {
          const a = gl.getAttribLocation(pieProg, name);
          gl.enableVertexAttribArray(a);
          gl.vertexAttribPointer(a, size, type, norm, PIE_STRIDE, offset);
        };
        attr("a_c", 2, 0);
        attr("a_ang", 2, 8);
        attr("a_r", 1, 16);
        attr("a_color", 4, 20, gl.UNSIGNED_BYTE, true);
      });
      return { group: g, vao, buf };
    });
  }

  // radiusPx(group, view) gives CSS px per size unit.
  function drawPies(owner, view, k, dpr, W, H, radiusPx) {
    const P = loc.pie;
    for (const { group, vao } of pieGroups) {
      if (group.owner !== owner || !group.count) continue;
      gl.useProgram(pieProg);
      gl.uniform2f(P.c, view.cx, view.cy);
      gl.uniform1i(P.flip, view.flip ? 1 : 0);
      gl.uniform2f(P.k, k[0], k[1]);
      gl.uniform2f(P.px, 2 / W, 2 / H);
      gl.uniform1f(P.rs, radiusPx(group, view) * dpr);
      gl.uniform1f(P.bw, group.border ? group.borderPx * dpr : 0);
      const bc = group.border ?? [0, 0, 0, 0];
      gl.uniform4f(P.border, bc[0] / 255, bc[1] / 255, bc[2] / 255, (bc[3] ?? 255) / 255);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, group.count * 6);
      gl.disable(gl.BLEND);
      stats.calls++;
    }
    gl.useProgram(lineProg);
  }

  function updateMarkColors() {
    for (const { group, colorBuf } of markGroups) {
      if (!group.style.autoColor || group.style.mapped) continue;
      for (let i = 0; i < group.rgba.length; i += 4) group.rgba.set(group.style.colorRgba, i);
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, group.rgba);
    }
  }

  function drawMarks(owner, view, k, dpr) {
    const M = loc.mark;
    gl.useProgram(markProg);
    gl.uniform2f(M.c, view.cx, view.cy);
    gl.uniform1i(M.flip, view.flip ? 1 : 0);
    gl.uniform2f(M.k, k[0], k[1]);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const { group, vao } of markGroups) {
      if (group.owner !== owner || !group.count || !(group.px > 0)) continue;
      gl.uniform1f(M.size, group.px * dpr);
      gl.uniform1i(M.shape, group.shape);
      gl.bindVertexArray(vao);
      if (!group.scale && scaleLoc >= 0) gl.vertexAttrib1f(scaleLoc, 1);
      gl.drawArrays(gl.POINTS, 0, group.count);
      stats.calls++;
    }
    gl.disable(gl.BLEND);
    gl.useProgram(lineProg);
  }

  function drawAnnotations(owner, view, k, dpr, W, H) {
    const L = loc.line;
    let bound = false;
    for (const d of annoDraws) {
      if (d.owner !== owner) continue;
      if (d.mode === gl.LINES && d.width * dpr > 1.5) {
        const Q = loc.quad;
        gl.useProgram(quadProg);
        frameUniforms(Q, view, k, W, H);
        gl.uniform1i(Q.on, 0);
        gl.uniform1i(Q.tint, 0);
        gl.uniform1i(Q.ghost, 0);
        gl.uniform1f(Q.w, d.width * dpr);
        gl.uniform4f(Q.color, ...d.color);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        drawQuads(annoQuad, d.first / 2, d.count / 2);
        gl.disable(gl.BLEND);
        gl.useProgram(lineProg);
        bound = false;
        stats.calls++;
        continue;
      }
      if (!bound) {
        gl.uniform1i(L.on, 0);
        gl.uniform1i(L.tint, 0);
        gl.uniform1i(L.swap, 0);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(annoVao);
        bound = true;
      }
      gl.uniform4f(L.color, ...d.color);
      gl.drawArrays(d.mode, d.first, d.count);
      stats.calls++;
    }
    if (bound) gl.disable(gl.BLEND);
  }

  function setHighlight(state, point) {
    ranges = state.ranges;
    upload(pathBuf, state.path);
    pathCount = state.path.length / 2;
    ptCount = point ? 1 : 0;
    if (point) upload(ptBuf, new Float32Array(point));
  }

  let pixelRatio = null;
  function setPixelRatio(r) {
    pixelRatio = r;
  }

  function resize(view) {
    const dpr = pixelRatio ?? (window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(view.w * dpr));
    const h = Math.max(1, Math.round(view.h * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return dpr;
  }

  function runsOf(cellStart, minY, maxY, from, view, cull, cellX0, cellX1) {
    const { levels, bins } = geom;
    const y0 = view.cy - view.h / 2 / view.sy - 1;
    const y1 = view.cy + view.h / 2 / view.sy + 1;
    const x0 = view.cx - view.w / 2 / view.sx - 1;
    const x1 = view.cx + view.w / 2 / view.sx + 1;
    const boxed = cellX0 && cellX0.length > 0;
    const runs = [];
    let runStart = -1;
    let runEnd = -1;
    for (let lv = from; lv < levels; lv++) {
      for (let b = 0; b < bins; b++) {
        const cell = lv * bins + b;
        const a = cellStart[cell];
        const e = cellStart[cell + 1];
        if (a === e) continue;
        if (cull && !(maxY[cell] >= y0 && minY[cell] <= y1 && (!boxed || (cellX1[cell] >= x0 && cellX0[cell] <= x1)))) continue;
        if (a === runEnd) {
          runEnd = e;
        } else {
          if (runStart >= 0) runs.push(runStart, runEnd);
          runStart = a;
          runEnd = e;
        }
      }
    }
    if (runStart >= 0) runs.push(runStart, runEnd);
    return runs;
  }

  function frameUniforms(P, view, k, W, H) {
    gl.uniform2f(P.c, view.cx, view.cy);
    gl.uniform1i(P.flip, view.flip ? 1 : 0);
    gl.uniform2f(P.k, k[0], k[1]);
    gl.uniform2f(P.off, 0, 0);
    gl.uniform1i(P.n, nTips);
    gl.uniform1i(P.swap, 0);
    gl.uniform4f(P.hl, 0.88, 0.25, 0.15, hlAlpha);
    if (P.px) gl.uniform2f(P.px, 2 / W, 2 / H);
    if (P.cap) {
      gl.uniform1i(P.cap, 2);
      gl.uniform1i(P.dn, 0);
    }
  }

  function captureFrame() {
    const w = canvas.width;
    const h = canvas.height;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frameTex);
    if (ghostSize[0] !== w || ghostSize[1] !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      ghostSize = [w, h];
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
  }

  function setFrameAlpha(a) {
    ghostAlpha = ghostSize[0] ? Math.min(1, Math.max(0, a)) : 0;
  }

  function drawFrameOverlay() {
    gl.useProgram(ghostProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, frameTex);
    gl.uniform1i(gl.getUniformLocation(ghostProg, "u_tex"), 1);
    gl.uniform1f(gl.getUniformLocation(ghostProg, "u_alpha"), ghostAlpha);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(frameVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(lineProg);
    stats.calls++;
  }

  function setHighlightAlpha(a) {
    hlAlpha = Math.min(1, Math.max(0, a));
  }

  // Line type (dash lengths in multiples of the line width; null draws no branches) and cap of the branches.
  function setBranchStyle({ dash = [], cap = "round" } = {}) {
    branchStyle = { dash, cap: { butt: 0, round: 1, square: 2 }[cap] ?? 1 };
  }

  function setBackground(rgb) {
    background = rgb.slice(0, 3).map((c) => c / 255);
    backgroundAlpha = (rgb[3] ?? 255) / 255;
  }

  function setLineWidth(px) {
    lineWidth = px > 0 ? px : 0;
  }

  const TREE_OPS = [{ kind: "tree" }, { kind: "interaction" }];

  // ops: the GL operations in layer order ({ kind: "tree" | "anno" | "marks", owner } and a final "interaction").
  // transparent leaves the canvas transparent so the result can be composited under or over other layers.
  function draw(view, opts = { cull: true, lod: true }, ops = TREE_OPS, transparent = false) {
    const dpr = resize(view);
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (transparent) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(...background, backgroundAlpha);
    gl.clear(gl.COLOR_BUFFER_BIT);
    stats.segments = 0;
    stats.calls = 0;
    if (!geom) return;
    const query = timed ? gl.createQuery() : null;
    if (query) gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query);

    const W = canvas.width;
    const H = canvas.height;
    const sx = view.sx * dpr;
    const sy = view.sy * dpr;
    const k = [((view.flipX ? -2 : 2) * sx) / W, (2 * sy) / H];

    gl.useProgram(lineProg);
    frameUniforms(loc.line, view, k, W, H);
    gl.vertexAttribI4i(idLoc, 0, 0, 0, 0);
    gl.vertexAttribI4i(lcLoc, 0, 0, 0, 0);
    gl.uniform1i(loc.line.ghost, 0);
    gl.uniform1i(loc.line.on, 0);
    for (const op of ops) {
      if (op.kind === "tree") drawTree(view, opts, k, dpr, W, H);
      else if (op.kind === "anno") drawAnnotations(op.owner, view, k, dpr, W, H);
      else if (op.kind === "marks") drawMarks(op.owner, view, k, dpr);
      else if (op.kind === "fills") drawFills(op.owner, view, k);
      else if (op.kind === "pies") drawPies(op.owner, view, k, dpr, W, H, op.radiusPx);
      else if (op.kind === "interaction") drawInteraction(view, k, dpr, W, H);
    }
    if (ghostAlpha > 0 && pixelRatio == null && !transparent) drawFrameOverlay();
    gl.bindVertexArray(null);
    if (query) {
      gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      queries.push(query);
    }
  }

  function drawTree(view, opts, k, dpr, W, H) {
    const L = loc.line;
    const dview = geom.swap ? transposed(view) : view;
    gl.useProgram(lineProg);
    gl.uniform1i(L.ghost, 0);
    gl.uniform1i(L.on, 0);
    gl.vertexAttribI4i(idLoc, 0, 0, 0, 0);
    gl.vertexAttribI4i(lcLoc, 0, 0, 0, 0);
    if (wedgeFillCount) {
      const E = loc.wedge;
      gl.useProgram(wedgeProg);
      gl.uniform2f(E.c, view.cx, view.cy);
      gl.uniform2f(E.k, k[0], k[1]);
      gl.uniform1i(E.flip, view.flip ? 1 : 0);
      gl.uniform2f(E.res, W, H);
      gl.uniform4f(E.fillColor, ...wedgeColor.fill);
      gl.uniform4f(E.edgeColor, ...wedgeColor.edge);
      gl.uniform1f(E.bw, dpr);
      gl.uniform1f(E.pad, 1.5 + dpr);
      gl.uniform1i(E.pieces, 4);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, piecesTex);
      gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(wedgeVao);
      if (wedgeGroups) {
        for (const g of wedgeGroups) {
          const c = wedgeColors(g.style);
          gl.uniform4f(E.fillColor, ...c.fill);
          gl.uniform4f(E.edgeColor, ...c.edge);
          for (const [name, size, off] of [["a_a", 2, 0], ["a_b", 2, 8], ["a_c", 2, 16]]) {
            const a = gl.getAttribLocation(wedgeProg, name);
            gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
            gl.vertexAttribPointer(a, size, gl.FLOAT, false, 24, g.first * 24 + off);
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, wedgeFlagBuf);
          gl.vertexAttribPointer(gl.getAttribLocation(wedgeProg, "a_fill"), 1, gl.FLOAT, false, 4, g.first * 4);
          gl.bindBuffer(gl.ARRAY_BUFFER, wedgeSegBuf);
          gl.vertexAttribPointer(gl.getAttribLocation(wedgeProg, "a_seg"), 2, gl.FLOAT, false, 8, g.first * 8);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, g.count);
        }
      } else gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, wedgeFillCount);
      gl.disable(gl.BLEND);
      gl.useProgram(lineProg);
      stats.calls++;
    }
    // Transparent branch colours need blending as much as a fading highlight does.
    const fading = hlAlpha < 1 || branchAlpha;
    if (fading) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    const dashed = branchStyle.dash?.length > 0;
    const wide = lineWidth * dpr > 1.5 || dashed;
    const B = wide ? loc.quad : L;
    if (wide) {
      const widthPx = Math.max(lineWidth, 1) * dpr;
      gl.useProgram(quadProg);
      frameUniforms(B, view, k, W, H);
      gl.uniform1f(B.w, widthPx);
      gl.uniform1i(B.ghost, 0);
      gl.uniform1i(B.cap, branchStyle.cap);
      gl.uniform1i(B.dn, dashed ? branchStyle.dash.length : 0);
      if (dashed) gl.uniform4f(B.dash, ...[0, 1, 2, 3].map((i) => (branchStyle.dash[i] ?? 0) * widthPx));
    }
    gl.uniform1i(B.on, 1);
    gl.uniform4i(B.r, ranges[0], ranges[1], ranges[2], ranges[3]);
    gl.uniform4f(B.color, ...branchColor);
    gl.uniform1i(B.swap, geom.swap ? 1 : 0);
    gl.uniform1i(B.tint, tinted ? 1 : 0);
    if (tinted) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.uniform1i(B.tex, 0);
    }
    gl.uniform1i(B.grad, gradient ? 1 : 0);
    if (gradient) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, valTex);
      gl.uniform1i(B.val, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, rampTex);
      gl.uniform1i(B.ramp, 3);
      gl.uniform4f(B.na, ...gradient.na);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.bindVertexArray(segVao);
    const minLevel = lodMinLevel(geom.e0 * (geom.iso ? view.sx : dview.sy), opts.lod);
    const blank = branchStyle.dash === null;
    const runs = blank ? [] : runsOf(geom.cellStart, geom.minY, geom.maxY, minLevel, dview, opts.cull, geom.cellX0, geom.cellX1);
    for (let i = 0; i < runs.length; i += 2) {
      if (wide) drawQuads(segQuad, runs[i], runs[i + 1] - runs[i]);
      else gl.drawArrays(gl.LINES, runs[i] * 2, (runs[i + 1] - runs[i]) * 2);
      stats.segments += runs[i + 1] - runs[i];
      stats.calls++;
    }

    if (!blank && minLevel > 0 && geom.ghost.count) {
      const G = geom.ghost;
      gl.uniform1i(B.ghost, 1);
      gl.uniform1i(B.min, minLevel);
      gl.bindVertexArray(ghostVao);
      const ghostRuns = runsOf(G.cellStart, G.minY, G.maxY, minLevel, dview, opts.cull, G.cellX0, G.cellX1);
      for (let i = 0; i < ghostRuns.length; i += 2) {
        if (wide) drawQuads(ghostQuad, ghostRuns[i], ghostRuns[i + 1] - ghostRuns[i]);
        else gl.drawArrays(gl.LINES, ghostRuns[i] * 2, (ghostRuns[i + 1] - ghostRuns[i]) * 2);
        stats.calls++;
      }
      gl.uniform1i(B.ghost, 0);
    }
    gl.uniform1i(B.grad, 0);
    if (wide) gl.useProgram(lineProg);

    gl.uniform1i(L.tint, 0);
    gl.uniform1i(L.swap, 0);
    if (fading) gl.disable(gl.BLEND);
  }

  function drawInteraction(view, k, dpr, W, H) {
    const L = loc.line;
    const fading = hlAlpha < 1;
    const wide = lineWidth * dpr > 1.5;
    gl.useProgram(lineProg);
    gl.uniform1i(L.on, 0);
    gl.uniform1i(L.tint, 0);
    gl.uniform1i(L.swap, 0);
    if (fading) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    if (pathCount && wide) {
      const Q = loc.quad;
      gl.useProgram(quadProg);
      gl.uniform1i(Q.on, 0);
      gl.uniform1i(Q.tint, 0);
      gl.uniform1i(Q.swap, 0);
      gl.uniform4f(Q.color, 0.88, 0.25, 0.15, hlAlpha);
      gl.uniform1f(Q.w, (lineWidth + 2) * dpr);
      drawQuads(pathQuad, 0, pathCount / 2);
      gl.useProgram(lineProg);
      stats.calls++;
    } else if (pathCount) {
      gl.uniform1i(L.on, 0);
      gl.uniform4f(L.color, 0.88, 0.25, 0.15, hlAlpha);
      gl.bindVertexArray(pathVao);
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
        gl.uniform2f(L.off, (ox * dpr) / W * 2 * 0.5, (oy * dpr) / H * 2 * 0.5);
        gl.drawArrays(gl.LINES, 0, pathCount);
      }
      stats.calls += 5;
    }
    if (ptCount) {
      gl.useProgram(pointProg);
      gl.uniform2f(loc.point.c, view.cx, view.cy);
      gl.uniform1i(loc.point.flip, view.flip ? 1 : 0);
      gl.uniform2f(loc.point.k, k[0], k[1]);
      gl.uniform1f(loc.point.size, 9 * dpr);
      gl.uniform4f(loc.point.color, 0.1, 0.35, 0.9, hlAlpha);
      gl.bindVertexArray(ptVao);
      gl.drawArrays(gl.POINTS, 0, 1);
      stats.calls++;
    }
    if (fading) gl.disable(gl.BLEND);
  }

  const probe = new Uint8Array(4);
  function finish() {
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
  }

  function info() {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  }

  function isSoftware() {
    return /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i.test(info());
  }

  function setTimed(on) {
    timed = Boolean(on && timerExt);
    return timed;
  }

  async function collectGpuMs() {
    const out = [];
    for (const q of queries.splice(0)) {
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 1));
      const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
      if (!disjoint) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    return out;
  }

  function glError() {
    return gl.getError();
  }

  setWedgePieces({ data: new Float32Array(4096), rows: 1 });
  return { updateMarkColors, setFills, setPies, setGeometry, setBranchColor, setWedgeStyle, setWedgePieces, setLineWidth, setBranchStyle, setBackground, setWedges, setHighlight, setAnnotations, setMarks, setPixelRatio, setHighlightAlpha, captureFrame, setFrameAlpha, draw, finish, info, isSoftware, stats, setTimed, collectGpuMs, glError };
}
