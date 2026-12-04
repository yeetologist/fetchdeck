import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const TESTS = join(ROOT, "..", "crates", "plugin-rt", "tests");
const FILE_FOLDER_SPLIT = new Set([
  "decrypters/gaskrank",
  "decrypters/gigafile-folder",
  "decrypters/hidrive-share",
  "decrypters/liteapks-crawler",
  "decrypters/mangatown-chapter",
  "decrypters/mega-folder",
  "decrypters/nhentai-gallery",
  "decrypters/sendgb-folder",
  "decrypters/stackstorage-share",
  "decrypters/swisstransfer-folder",
  "decrypters/transferit-folder",
  "decrypters/vimeo-lists",
  "decrypters/wesendit-transfer",
]);

interface Plugin {
  manifest?: { urlPatterns?: string[] };
  canHandle?: (url: string) => boolean;
}

function testUrls(): string[] {
  const out: string[] = [];
  for (const name of readdirSync(TESTS)) {
    if (!name.endsWith(".rs")) {
      continue;
    }
    const src = readFileSync(join(TESTS, name), "utf8");
    for (const m of src.matchAll(/"(https?:\/\/[^"\s]+)"/g)) {
      out.push(m[1]);
    }
  }
  return out;
}

function replayUrls(dir: string): string[] {
  const path = join(dir, "replay.json");
  if (!existsSync(path)) {
    return [];
  }
  try {
    const entries = JSON.parse(readFileSync(path, "utf8")) as { url?: string }[];
    return entries.flatMap((e) => (e.url ? [e.url] : []));
  } catch {
    return [];
  }
}

export function variants(url: string): string[] {
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  const rest = cut < 0 ? "" : url.slice(cut);
  const hash = url.includes("#") ? "" : "#top";
  const query = url.includes("?") ? "&ref=abc" : "?ref=abc";
  const out = [`${url}${hash}`];
  if (!url.includes("#")) {
    out.push(`${url}${query}`);
  }
  if (rest === "") {
    out.push(`${path.replace(/\/$/, "")}/some-name.part1.rar`, `${path.replace(/\/$/, "")}/`);
  }
  return out.filter((v) => v !== url);
}

const shared = testUrls();
const failures: string[] = [];
const uncovered: string[] = [];
for (const kind of ["hosters", "decrypters"]) {
  for (const id of readdirSync(join(ROOT, kind))) {
    const dir = join(ROOT, kind, id);
    const entry = join(dir, "index.ts");
    const key = `${kind}/${id}`;
    if (!existsSync(entry) || FILE_FOLDER_SPLIT.has(key)) {
      continue;
    }
    const plugin = (await import(entry)).default as Plugin;
    const patterns = (plugin.manifest?.urlPatterns ?? []).map((p) => new RegExp(p, "i"));
    const claims = (u: string) =>
      patterns.some((re) => re.test(u)) && (plugin.canHandle?.(u) ?? true);
    const samples = [...new Set([...replayUrls(dir), ...shared])].filter(claims).slice(0, 3);
    if (samples.length === 0) {
      uncovered.push(key);
      continue;
    }
    for (const sample of samples) {
      for (const v of variants(sample)) {
        if (!claims(v)) {
          failures.push(`${key}: ${v}`);
        }
      }
    }
  }
}

console.log(`url-variants: ${uncovered.length} plugin(s) without a sample URL`);
if (failures.length > 0) {
  console.error(failures.join("\n"));
  console.error(`url-variants: ${failures.length} rejected variant(s)`);
  process.exit(1);
}
console.log("url-variants: ok");
