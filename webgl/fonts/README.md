# PDF 导出所用字体与度量数据的来源记录

`src/pdffont-data.js` 随包分发 Noto Sans Regular 的子集，用于在 PDF 中嵌入拉丁、希腊、西里尔等文字；其余数据只含事实性度量。字体不从系统读取，也不在运行时联网下载。

## Noto Sans 子集（嵌入 PDF）

| 项 | 内容 |
| --- | --- |
| 字体 | Noto Sans Regular，Version 2.015 |
| 官方来源 | https://github.com/notofonts/latin-greek-cyrillic ，发布 `NotoSans-v2.015` |
| 发布包 | `NotoSans-v2.015.zip`，sha256 `0c34df072a3fa7efbb7cbf34950e1f971a4447cffe365d3a359e2d4089b958f5` |
| 所用文件 | `NotoSans/unhinted/ttf/NotoSans-Regular.ttf`，sha256 `f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8` |
| 版权 | Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic) |
| 许可证 | SIL Open Font License 1.1，全文见 `OFL.txt`（与发布包内 `OFL.txt` 逐字节一致，同时随 R 包安装） |
| Reserved Font Name | 未声明。`OFL.txt` 中仅有该词的定义，版权行之后没有任何保留名称 |
| 嵌入权限 | 字体 `OS/2.fsType = 0`（可安装嵌入），未设置禁止子集化的位 |
| 商标 | “Noto” 是 Google LLC 的商标；仅作为字体名称的事实引用，不暗示背书 |
| 修改 | 按 Unicode 范围子集化；移除字形指令（hinting）、GDEF/GPOS/GSUB、name、post 表；字体名称未改动 |
| 子集结果 | `pdffont-data.js` 内为 zlib 压缩后再 base64，解压后 122,388 字节，sha256 `34b9209c5a1f2b5ac9325bcbf05c72db29dc81f557f69ae4b9fcbab15fe5f02f` |
| 生成方式 | `tools/make-pdf-fonts.py`（fontTools 4.60.1），范围见脚本中的 `RANGES` |

导出 PDF 时，只把页面实际用到的字形（及其组合部件）再次子集化后嵌入文件，并写入 ToUnicode 映射，文字可搜索与复制。把字体嵌入文档属于 OFL 允许的用途，PDF 中不需要附带许可证文本。

若更换或再次修改该字体：保留 `OFL.txt` 与版权行；若新字体声明了 Reserved Font Name，修改版必须改名；重新核对 `fsType`；更新本记录与 `inst/COPYRIGHTS`。

## 未随包分发字体的部分

- 西里尔、希腊以外的 CJK 字符使用 PDF 标准 CJK 字体名 `STSong-Light`（Adobe-GB1）引用，不嵌入、不分发任何字体文件，显示依赖阅读器自带的 CJK 字体。
- 数学符号与箭头使用 PDF 标准字体 `Symbol`，同样只引用不嵌入。
- “衬线”“等宽”字体族在 PDF 中使用标准字体 `Times-*` 与 `Courier*`（含粗体、斜体变体），只按名称引用、不嵌入；西里尔、希腊等标准字体编码（WinAnsi）无法表示的字符回退到嵌入的 Noto Sans 子集。“无衬线”粗体与斜体由嵌入的常规体合成（描边加粗、12° 倾斜），因为未分发 Noto Sans 的粗体与斜体。
- SVG 只在 `font-family` 中按名称列出 `Noto Sans`、Helvetica、Arial、PingFang SC、Microsoft YaHei、Noto Sans CJK SC 等，由查看器自行选择，不含字体数据。
- 屏幕与 PNG 使用浏览器的 `sans-serif`，字体来自用户系统，仅用于渲染，不分发。

## 度量与覆盖数据（`src/pdfmetrics.js`）

- `src/pdfcore14.js`：Times（四个变体）与 Courier 在 WinAnsiEncoding 下 32–255 号编码的字宽，取自 Adobe Core 14 AFM 文件（Times-Roman、Times-Bold、Times-Italic、Times-BoldItalic、Courier；输入为 Matplotlib 随附的 `ptmr8a`、`ptmb8a`、`ptmri8a`、`ptmbi8a`、`pcrr8a`），版权声明与使用条款同下，只使用其中的数值；由 `tools/make-core14-metrics.py` 生成。
- `SYMBOL`：Symbol 字形的 Unicode、内置编码与字宽，取自 Adobe Core 14 AFM 文件 `Symbol.afm`（Copyright 1985, 1987, 1989, 1990, 1997 Adobe Systems Incorporated. All Rights Reserved.），该文件的使用条款见 `inst/COPYRIGHTS`。只使用其中的数值，不分发 AFM 文件。
- `GB1`：Adobe-GB1 字符集在 BMP 内覆盖的 Unicode 区间，取自 `UniGB-UCS2-H`（Adobe CMap Resources，版本 12.006，BSD-3-Clause，Copyright 1990-2019 Adobe），许可文本见 `inst/COPYRIGHTS`。
- 两者由 `tools/make-pdf-fonts.py` 生成。输入文件来自 Debian 软件包 `poppler-data` 0.4.12 与 Matplotlib 随附的 Adobe 核心字体 AFM。
