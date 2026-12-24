import { showcaseData, TABLES } from "./showcase.js";
import { EXAMPLE_FILES } from "./exampledata.js";
import { MAP_EXAMPLES, PHYLOGEO } from "./mapexamples.js";
import { zipStore } from "./datatable.js";
import { getLang, onLang } from "./i18n.js";

const examples = {
  showcase: ["Simulated traits", "Do neighbouring tips look similar? In the fan, compare branch lineage with the heatmap, stacked counts, boxes and violins. Seed 2025 generates 500 tips. Join node to node for lineage, host, region, depth class (node_class), simulated support scores and growth, salinity, oxygen and temperature in arbitrary units. Only tips enter the heatmap. The 499 internal rows in the shared table are excluded from that track and reported by R. Join sample_id to label for component counts, repeated assay measures by host and expression by lineage. Traits drift along branches by construction. These patterns are not biological findings."],
  life: ["Tree of life", "How are domains distributed across the tree? Join label to label. In the dendrogram, zoom from a branch colour (domain) to the major_phylum strip and compare blue root_to_tip points with orange terminal_length lines in input branch units. Of 1,500 labels, 1,300 carry Bacteria. Domain, phylum and class come from labels. The two distances are computed. The strip retains the six most frequent phyla and leaves 495 others missing. This pruned sample cannot estimate global abundance."],
  bacteria: ["GTDB bacteria", "Do genomes with similar GC content also have similar size? Join label (accession) to label. Inspect the inward circular heatmap of gc_percentage and coding_density (percent). Compare purple genome_size_mb points (Mb, sized by checkm_completeness in percent) and the protein_count line (counts). GC spans about 23.90–74.91%. Branches show major_phylum, pooling only the six most frequent phyla as named colours. Phylum, class and order are GTDB ranks. The 1,200 stratified representatives are release 214.1. Use these files for comparisons with R. The complete R object uses release 232.0."],
  codeml: ["Codeml", "Which branches have higher estimated dN? Join node to node on this exact 15-tip tree. Inspect rectangular branch colours (dN ranges from 0 to 0.006). The 27 rows are PAML estimates from treeio’s PAML_Codeml/mlc, remapped by descendant labels. N and S are site counts, dN and dS are substitutions per corresponding site, dN_vs_dS is their ratio, t is branch length and the products estimate substitution counts. A colour alone cannot establish selection. Check the original PAML and treeio terms before reuse."],
  virus: ["Ebola virus", "Do sampling dates vary across country colours? Join label to label and inspect the slanted tree and decimal_year heatmap. The year field counts 982 samples in 2014 and 628 in 2015. Accession, country, division and sampling_date come from labels. Points and lines show computed root_to_tip and terminal_length in input units. Sampling patterns cannot identify transmission direction."],
  phylogeo: ["Simulated phylogeography", "Which tips link to a site? Compare the rectangular tree and point map. Join tip label to sample_id, then site_id to site_id. Each site links to two simulated samples. Longitude and latitude are degrees east and north. Sites represent real places. Longitude orders the simulated splits, so geographic clustering is expected. The optional bubble and pie tables add sample_id and simulated haplogroup to the site coordinates."],
};
const guide = `Start with a recent desktop browser with WebGL2 enabled. No account or R installation is needed. Example links open a new tab. Save work before reloading.

1. Import → Tree. Try ((A:1,B:2)95:1,C:3); in a plain .nwk file. End the tree with a semicolon, balance parentheses and supply distinct tip labels. Use New project for a clean start.
2. In Data → Datasets, import UTF-8 CSV (commas), TSV or TXT (tabs), or select an Excel sheet. Use a header, e.g. label,group then A,East and B,West on separate lines. Empty cells and NA in delimited inputs mean missing. Match label to label or node to the original node number. Check matched, duplicate and unmatched keys before mapping. Correct case, whitespace and repeated identifiers. Keep repeated observations in a long table for a track. An unmatched tip has no mapped observation.
3. Choose a layout in settings. Map branch colour to group or add an outer heatmap with a numeric column. Use the legend to read categories or numeric scales. Missing colour indicates no mapped value. Drag to pan, scroll to zoom and click a branch to inspect its descendants. Double-click to collapse or expand. A collapsed summary preserves leaves. Extracting a subtree limits the view to a lineage. Removing tips changes topology.
4. The root gives direction to root distances. Rerooting can change them. The scale bar measures input branch units when original lengths are used. Equal spacing shows topology. A number such as 95 is an internal label. Interpret it as support only if its source defines the statistic. Node intervals need lower and upper bounds on a compatible distance or time axis. Check units and interval definitions before comparing them.
5. Apply table edits to update the plot. Export SVG, PDF or PNG for a figure. Export Project to save data, layers and views, then Import → Project to resume. Keep original geographic files for rebinding. Table CSV can include draft edits. Script + data packages applied inputs for offline R reproduction. Download script alone uses original file references or R objects. Script import accepts a supported subset of TaiJiTree calls only. It does not evaluate arbitrary R or the portable input reader. Save the project before conversion.`;
const privacy = `The page and its resources are requested from the host. Files, edits and project processing stay in the browser. Hosting and network providers may log access. Studio uses localStorage for preferences such as language, appearance, palettes and panel sizes, and sessionStorage for starting a blank project. It sets no tracking cookies. Maps start offline. Optional OpenStreetMap tiles disclose your IP and approximate viewport to tile.openstreetmap.org. Decline to stay offline. Running a separate R script with basemap = "osm" requests tiles too. Projects can contain original data, hidden tables and paths. Review downloads before sharing.`;

export const hasExample = id => Object.hasOwn(examples, id);
function inputs(id) {
  const file = (name, text) => ({ name, text });
  let files;
  if (id === "showcase") {
    const d = showcaseData();
    files = [file("showcase.nwk", d.newick), ...TABLES.map(([key, part]) => file(key + ".csv", d[part]))];
  } else if (id === "phylogeo") {
    files = [PHYLOGEO.tree, PHYLOGEO.links, ...Object.values(MAP_EXAMPLES)].map(x => file(x.file, x.text));
  } else {
    files = ["_tree.nwk", "_metadata.csv"].map(ext => file(id + ext, EXAMPLE_FILES[id + ext]));
  }
  files.push(file("README.txt", examples[id].join("\n") + "\n\n" + __NOTICES__.sources));
  if (id === "life") files.push(file("CC-BY-4.0.txt", __NOTICES__.by));
  if (["bacteria", "virus"].includes(id)) files.push(file("CC-BY-SA-4.0.txt", __NOTICES__.sa));
  return files;
}

export function setupHelp() {
  const footer = document.getElementById("icp");
  const dialog = footer.querySelector("dialog");
  const zh = () => getLang() === "zh-CN";
  const buttons = [...footer.querySelectorAll("[data-page]")];
  const labels = () => buttons.forEach(b => b.textContent = zh() ? b.dataset.zh : b.dataset.en);
  labels();
  onLang(labels);
  dialog.querySelector("button").onclick = () => dialog.close();
  for (const b of buttons) b.onclick = () => {
    const article = dialog.querySelector("article");
    article.replaceChildren();
    const add = (tag, text) => {
      const el = document.createElement(tag);
      el.textContent = text;
      article.append(el);
      return el;
    };
    const page = b.dataset.page;
    add("h2", b.textContent);
    if (page === "help") add("p", guide);
    if (page === "help" || page === "examples") {
      for (const [id, [title, body]] of Object.entries(examples)) {
        add("h3", title);
        const link = add("a", zh() ? "打开交互结果" : "Open interactive result");
        link.target = "_blank";
        link.rel = "noopener";
        link.href = "?example=" + id;
        add("button", zh() ? "下载原始输入" : "Download original inputs").onclick = () => {
          const a = document.createElement("a");
          a.download = id + "_inputs.zip";
          a.href = URL.createObjectURL(new Blob([zipStore(inputs(id))], { type: "application/zip" }));
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        };
        add("p", body);
      }
    } else if (page === "privacy") {
      if (zh()) add("p", "文件和编辑在浏览器内处理。主机可能记录访问。偏好保存在本地，空项目标记保存在当前会话。地图默认离线。启用在线瓦片会向 OpenStreetMap 暴露 IP 地址和视窗范围。分享前请检查项目中的原始数据和路径。");
      add("p", privacy);
    } else {
      for (const key of page === "third" ? ["sources", "by", "sa", "third", "ofl"] : [page]) add("pre", __NOTICES__[key]);
    }
    dialog.showModal();
    dialog.scrollTop = 0;
  };
}
