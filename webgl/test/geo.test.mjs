import test from "node:test";
import assert from "node:assert/strict";
import { GeoError } from "../src/geoerror.js";
import { SHP_LIMITS, parseCrs, parseDbf, parseShp, readShapefile, readShapefileFiles, readZip } from "../src/geoshp.js";
import { INVERSE_PROJECTIONS, WEB_MERCATOR_EXTENT, fromWebMercator, toWebMercator } from "../src/geoproj.js";
import { PROJECTIONS } from "../src/map.js";
import { adler32, fingerprint, sniffKind } from "../src/geofile.js";
import { FIXTURES, arrayBuffer, bytes, file, shpFiles, shpParts, zip } from "./geo-helpers.mjs";

const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const code = (fn) => (e) => e instanceof GeoError && e.code === fn;
const ring = (d, k) => Array.from(d.xy.subarray(2 * d.partStart[k], 2 * d.partStart[k + 1]));
const area = (r) => r.reduce((a, _, i) => (i % 2 || i + 3 >= r.length + 0 ? a : a + r[i] * r[i + 3] - r[i + 2] * r[i + 1]), 0) / 2;

test("SHP 面：孔洞、多部件、属性与要素的对应", () => {
  const r = readShapefile(shpParts("polys"));
  assert.equal(r.geometry, "polygon");
  assert.equal(r.n, 3);
  assert.deepEqual(Array.from(r.featPart), [0, 2, 3, 6], "要素 1 有外环与孔洞，要素 3 有两个部分（其一带孔洞）");
  assert.deepEqual(r.bbox, [-10, -10, 145, 50]);
  assert.deepEqual(r.columns.map((c) => c.name), ["id", "name", "value"]);
  assert.deepEqual(r.columns[0].values, [1, 2, 3]);
  assert.deepEqual(r.columns[1].values, ["中国北部", "Alpha", "岛屿群"]);
  assert.deepEqual(r.columns[2].values, [1.5, 20, null], "缺失数值为 null");
  assert.equal(r.encoding, "utf-8");
  assert.deepEqual(Array.from(r.featBox.subarray(0, 4)), [100, 30, 120, 50]);
  assert.equal(r.crs.kind, "geographic");
});

test("SHP 面：外环与孔洞的方向相反，与文件原有方向无关（非零规则下孔洞挖空）", () => {
  const r = readShapefile(shpParts("polys"));
  const outer = ring(r, 0);
  const hole = ring(r, 1);
  const signed = (p) => { let a = 0; for (let i = 0; i + 3 < p.length; i += 2) a += p[i] * p[i + 3] - p[i + 2] * p[i + 1]; return a / 2; };
  assert.ok(signed(outer) < 0 && signed(hole) > 0, "外环顺时针、孔洞逆时针");
  // A feature whose outer ring is written backwards is flipped as a whole: reversing every ring in the file parses to the same result.
  const raw = Buffer.from(bytes("polys.shp"));
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.length);
  for (let p = 100; p < raw.length; ) {
    const len = dv.getInt32(p + 4, false) * 2;
    const c = p + 8;
    const np = dv.getInt32(c + 36, true);
    const nv = dv.getInt32(c + 40, true);
    const idx = c + 44;
    const pts = idx + 4 * np;
    for (let k = 0; k < np; k++) {
      const a = dv.getInt32(idx + 4 * k, true);
      const b = k + 1 < np ? dv.getInt32(idx + 4 * (k + 1), true) : nv;
      for (let i = a, j = b - 1; i < j; i++, j--) for (const o of [0, 8]) {
        const t = dv.getFloat64(pts + 16 * i + o, true);
        dv.setFloat64(pts + 16 * i + o, dv.getFloat64(pts + 16 * j + o, true), true);
        dv.setFloat64(pts + 16 * j + o, t, true);
      }
    }
    p += 8 + len;
  }
  const flipped = parseShp(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  assert.deepEqual(Array.from(flipped.xy), Array.from(r.xy), "方向写反的文件读出同样的几何");
});

test("SHP 点、多点、线、带 Z 的面", () => {
  const pts = readShapefile(shpParts("points"));
  assert.equal(pts.geometry, "point");
  assert.deepEqual(Array.from(pts.xy.subarray(0, 4)), [116.4, 39.9, -77, -12]);
  assert.deepEqual(pts.columns[1].values, ["a", "b", "a", "c"]);
  const mp = readShapefile(shpParts("multipoints"));
  assert.equal(mp.n, 1);
  assert.equal(mp.featPart[1] - mp.featPart[0], 3, "一个要素三个点");
  const ln = readShapefile(shpParts("lines"));
  assert.equal(ln.geometry, "line");
  assert.deepEqual(Array.from(ln.featPart), [0, 1, 3]);
  assert.deepEqual(ring(ln, 0), [0, 0, 10, 10, 20, 0]);
  const z = readShapefile(shpParts("polyz"));
  assert.equal(z.geometry, "polygon");
  assert.deepEqual(z.bbox, [0, 0, 5, 5], "Z 值不参与二维范围");
});

test("DBF 编码：.cpg、无声明的 GBK 推测并报告、用户指定、不支持的编码", () => {
  assert.equal(readShapefile(shpParts("polys")).warnings.length, 0);
  const g = readShapefile(shpParts("polys_gbk"));
  assert.deepEqual(g.columns[1].values, ["中国北部", "Alpha", "岛屿群"]);
  assert.deepEqual(g.warnings, [{ code: "dbfEncodingGuessed", encoding: "gbk" }]);
  const user = readShapefile(shpParts("polys_gbk"), { encoding: "GBK" });
  assert.equal(user.columns[1].values[0], "中国北部");
  assert.equal(user.warnings.length, 0, "用户指定后不再提示推测");
  assert.throws(() => readShapefile(shpParts("polys_gbk"), { encoding: "klingon" }), code("dbfEncoding"));
  const parts = shpParts("polys");
  parts.cpg = new TextEncoder().encode("EBCDIC-XYZ").buffer;
  assert.throws(() => readShapefile(parts), code("dbfEncoding"), "不认识的 .cpg 报错而不是乱码");
  const wrong = readShapefile(shpParts("polys_gbk"), { encoding: "windows-1252" });
  assert.notEqual(wrong.columns[1].values[0], "中国北部", "指定错的编码按指定读出（由用户负责）");
});

test("坐标系：经纬度、Web Mercator、缺失、不支持", () => {
  assert.equal(readShapefile(shpParts("polys")).crs.kind, "geographic");
  assert.equal(readShapefile(shpParts("polys")).crs.datumShift, false);
  assert.equal(readShapefile(shpParts("polys_3857")).crs.kind, "mercator");
  assert.equal(readShapefile(shpParts("polys_utm")).crs.kind, "unsupported");
  assert.equal(readShapefile(shpParts("polys_noprj")).crs.kind, "none");
  assert.equal(parseCrs('GEOGCS["GCS_Beijing_1954",DATUM["D_Beijing_1954",SPHEROID["Krasovsky_1940",6378245,298.3]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]]').datumShift, true, "非 WGS 84 兼容的基准面提示偏差");
  assert.equal(parseCrs('GEOGCS["GCS_China_Geodetic_Coordinate_System_2000",DATUM["D_China_2000",SPHEROID["CGCS2000",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]]').datumShift, false);
  assert.equal(parseCrs('GEOGCS["X",DATUM["D",SPHEROID["S",1,2]],PRIMEM["Paris",2.33],UNIT["Degree",0.0174532925199433]]').kind, "unsupported", "非格林尼治本初子午线不当作经纬度");
  assert.equal(parseCrs('GEOGCS["X",DATUM["D",SPHEROID["S",1,2]],PRIMEM["Greenwich",0],UNIT["Grad",0.0157]]').kind, "unsupported", "角度单位不是度");
  assert.equal(parseCrs("").kind, "none");
  assert.equal(parseCrs('PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984"]]').kind, "mercator");
  assert.equal(parseCrs("garbage").kind, "unsupported");
});

test("矢量文件组合：缺 .dbf、记录数不一致、已删除记录", async () => {
  const noDbf = readShapefile({ shp: arrayBuffer("polys.shp"), prj: arrayBuffer("polys.prj") });
  assert.deepEqual(noDbf.warnings.map((w) => w.code), ["dbfMissing"]);
  assert.equal(noDbf.columns.length, 0);
  assert.throws(() => readShapefile({ shp: arrayBuffer("polys.shp"), dbf: arrayBuffer("points.dbf") }), code("dbfMismatch"));
  assert.throws(() => readShapefile({ dbf: arrayBuffer("polys.dbf") }), code("shpMissing"));
  const dbf = Buffer.from(bytes("polys.dbf"));
  dbf[dbf.readUInt16LE(8)] = 0x2a;
  const del = readShapefile({ shp: arrayBuffer("polys.shp"), dbf: dbf.buffer.slice(dbf.byteOffset, dbf.byteOffset + dbf.length) });
  assert.ok(Number.isNaN(del.featBox[0]), "DBF 中删除的记录不绘制");
  assert.equal(del.warnings.find((w) => w.code === "dbfDeleted").count, 1);
  const set = await readShapefileFiles(shpFiles("polys"));
  assert.equal(set.name, "polys");
  assert.equal(set.n, 3);
  await assert.rejects(readShapefileFiles([file("a.txt", "hi")]), code("notShapefile"));
  await assert.rejects(readShapefileFiles([file("big.shp", new Uint8Array(10))], { limits: { ...SHP_LIMITS, zipBytes: 5 } }), code("zipTooLarge"));
});

test("畸形 SHP：文件头、截断、数量与长度不符、非法坐标、不支持的类型", () => {
  const good = bytes("polys.shp");
  const mod = (f) => { const b = Buffer.from(good); f(b); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
  assert.throws(() => parseShp(new ArrayBuffer(10)), code("shpInvalid"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32BE(1234, 0))), code("shpInvalid"), "文件码不是 9994");
  assert.throws(() => parseShp(good.buffer.slice(good.byteOffset, good.byteOffset + 300)), code("shpTruncated"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(31, 32))), code("shpMultiPatch"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(99, 32))), code("shpType"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(0, 32))), code("shpEmpty"));
  // The first record declares far more vertices than it contains.
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(1e9, 108 + 40))), code("shpInvalid"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(1e9, 108 + 36))), code("shpInvalid"));
  assert.throws(() => parseShp(mod((b) => b.writeDoubleLE(NaN, 108 + 44 + 16 + 0))), code("shpCoordinate"));
  assert.throws(() => parseShp(mod((b) => b.writeInt32LE(99, 108))), code("shpMixed"));
  assert.throws(() => parseShp(good.buffer.slice(good.byteOffset, good.byteOffset + good.length), { ...SHP_LIMITS, features: 2 }), code("tooManyFeatures"));
  assert.throws(() => parseShp(good.buffer.slice(good.byteOffset, good.byteOffset + good.length), { ...SHP_LIMITS, vertices: 10 }), code("tooManyVertices"));
  assert.throws(() => parseDbf(new ArrayBuffer(5)), code("dbfInvalid"));
  const dbf = Buffer.from(bytes("polys.dbf"));
  dbf.writeUInt32LE(2 ** 31, 4);
  assert.throws(() => parseDbf(dbf.buffer.slice(dbf.byteOffset, dbf.byteOffset + dbf.length)), code("dbfInvalid"), "记录数远超字节数");
});

test("ZIP：读 shapefile、路径穿越、解压炸弹、加密、数量、不支持的压缩", async () => {
  const entries = ["shp", "shx", "dbf", "prj", "cpg"].map((e) => ({ name: `data/polys.${e}`, data: bytes(`polys.${e}`) }));
  const ok = await readShapefileFiles([file("pack.zip", zip(entries))]);
  assert.equal(ok.n, 3);
  assert.equal(ok.columns[1].values[0], "中国北部");
  assert.equal(ok.crs.kind, "geographic");
  const stored = await readShapefileFiles([file("pack.zip", zip(entries.map((e) => ({ ...e, method: 0 }))))]);
  assert.equal(stored.n, 3, "未压缩条目");
  await assert.rejects(readShapefileFiles([file("z.zip", zip([{ name: "../evil.shp", data: bytes("polys.shp") }]))]), code("zipUnsafePath"));
  await assert.rejects(readShapefileFiles([file("z.zip", zip([{ name: "/abs/evil.shp", data: bytes("polys.shp") }]))]), code("zipUnsafePath"));
  await assert.rejects(readShapefileFiles([file("z.zip", zip([{ name: "a/../../b.dbf", data: "x" }]))]), code("zipUnsafePath"));
  // Declares 100 bytes but inflates to 8 MB.
  await assert.rejects(readZip(ab(zip([{ name: "x.shp", data: Buffer.alloc(8 * 2 ** 20), declared: 100 }]))), code("zipBomb"));
  await assert.rejects(readZip(ab(zip([{ name: "x.shp", data: Buffer.alloc(1000), declared: SHP_LIMITS.unpackedBytes + 1 }]))), code("zipUnpackedTooLarge"));
  await assert.rejects(readZip(new ArrayBuffer(8)), code("zipInvalid"));
  await assert.rejects(readShapefileFiles([file("z.zip", zip([{ name: "readme.txt", data: "hi" }]))]), code("shpMissing"));
  const two = [...entries, ...["shp", "dbf"].map((e) => ({ name: `data/points.${e}`, data: bytes(`points.${e}`) }))];
  await assert.rejects(readShapefileFiles([file("z.zip", zip(two))]), code("shpSeveral"));
  assert.equal((await readShapefileFiles([file("z.zip", zip(two))], { layer: "points" })).geometry, "point");
  const many = Array.from({ length: 80 }, (_, i) => ({ name: `f${i}.shp`, data: "x" }));
  await assert.rejects(readZip(ab(zip(many))), code("zipTooManyEntries"));
  const big = file("big.zip", new Uint8Array(10));
  Object.defineProperty(big, "size", { value: SHP_LIMITS.zipBytes + 1 });
  await assert.rejects(readShapefileFiles([big]), code("zipTooLarge"));
  const macos = [...entries, { name: "__MACOSX/data/._polys.shp", data: "junk" }];
  assert.equal((await readShapefileFiles([file("m.zip", zip(macos))])).n, 3, "忽略 macOS 资源文件");
});

test("文件识别：按内容而不是扩展名", async () => {
  assert.equal(await sniffKind(file("a.png", bytes("dem.tif"))), "raster");
  assert.equal(await sniffKind(file("renamed.txt", bytes("polys.shp"))), "vector");
  assert.equal(await sniffKind(file("x.zip", zip([{ name: "a", data: "b" }]))), "vector");
  assert.equal(await sniffKind(file("fake.tif", "not a tiff at all")), null);
  assert.equal(await sniffKind(file("dem_bigtiff.tif", bytes("dem_bigtiff.tif"))), "raster", "BigTIFF");
  assert.equal(await sniffKind(file("a.dbf", bytes("polys.dbf"))), "vector");
});

test("文件标识：Adler-32 与 R 一致，随内容与大小变化", async () => {
  assert.deepEqual(adler32(new TextEncoder().encode("Wikipedia")), [0x0398, 0x11e6], "Adler-32 参考值 0x11E60398");
  assert.equal(await fingerprint(file("polys.shp")), "760-842d3a47", "与 R 的 map_geo_fingerprint() 对同一文件的结果一致");
  const a = await fingerprint(new Blob([new Uint8Array(200000)]));
  const big = new Uint8Array(200000);
  big[100000] = 1;
  assert.equal(await fingerprint(new Blob([big])), a, "中段不参与标识（只取首尾各 64 KiB 与大小）");
  big[10] = 1;
  assert.notEqual(await fingerprint(new Blob([big])), a);
  assert.notEqual(await fingerprint(new Blob([new Uint8Array(200001)])), a);
});

test("反投影：与正向投影互为逆运算，轮廓之外为 NaN", () => {
  for (const name of Object.keys(PROJECTIONS)) {
    const inv = INVERSE_PROJECTIONS[name];
    let worst = 0;
    for (let lon = -179; lon <= 179; lon += 17) {
      for (let lat = -84; lat <= 84; lat += 11) {
        const [x, y] = PROJECTIONS[name](lon, lat);
        const [lo, la] = inv(x, y);
        worst = Math.max(worst, Math.abs(lo - lon), Math.abs(la - lat));
      }
    }
    assert.ok(worst < 1e-7, `${name} 往返误差 ${worst}`);
  }
  const [ex] = PROJECTIONS.equal_earth(180, 0);
  assert.ok(Number.isNaN(INVERSE_PROJECTIONS.equal_earth(ex * 1.2, 0)[0]));
  assert.ok(Number.isNaN(INVERSE_PROJECTIONS.natural_earth(0, 5)[0]), "纬度超出轮廓");
  assert.ok(Number.isNaN(INVERSE_PROJECTIONS.mercator(4, 0)[0]));
  const [x, y] = toWebMercator(116.4, 39.9);
  const [lon, lat] = fromWebMercator(x, y);
  assert.ok(Math.abs(lon - 116.4) < 1e-9 && Math.abs(lat - 39.9) < 1e-9);
  assert.ok(Math.abs(toWebMercator(180, 0)[0] - WEB_MERCATOR_EXTENT) < 1e-6);
});
void area;
void FIXTURES;
