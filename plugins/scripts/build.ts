import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { Glob } from "bun";

// Each plugin becomes dist/<folder>.js; test fixtures are committed next to the Rust tests.
const targets = [
  // Examples stay out of the loaded `dist/` root (the host only loads top-level bundles).
  { pattern: "examples/*/index.ts", outdir: "dist/examples" },
  { pattern: "hosters/*/index.ts", outdir: "dist" },
  { pattern: "decrypters/*/index.ts", outdir: "dist" },
  { pattern: "multihosters/*/index.ts", outdir: "dist" },
  { pattern: "fixtures/*/index.ts", outdir: "../crates/plugin-rt/tests/fixtures" },
];

let built = 0;
const index: {
  file: string;
  id: string;
  version: string;
  sha256: string;
  size: number;
  minHostApi: number;
}[] = [];
for (const { pattern, outdir } of targets) {
  if (!existsSync(outdir)) {
    mkdirSync(outdir, { recursive: true });
  }
  for await (const entry of new Glob(pattern).scan(".")) {
    const result = await Bun.build({
      entrypoints: [entry],
      outdir,
      naming: `${basename(dirname(entry))}.js`,
      format: "esm",
      target: "browser",
      minify: false,
      sourcemap: "none",
    });
    if (!result.success) {
      for (const log of result.logs) {
        console.error(log);
      }
      process.exit(1);
    }
    built += 1;
    if (outdir === "dist") {
      const file = `${basename(dirname(entry))}.js`;
      const { manifest } = (await import(resolve(entry))).default;
      const bytes = readFileSync(`dist/${file}`);
      index.push({
        file,
        id: manifest.id,
        version: manifest.version,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.length,
        minHostApi: manifest.minHostApi ?? 1,
      });
    }
  }
}

if (built === 0) {
  console.error("No TypeScript plugin entrypoints found.");
  process.exit(1);
}

// Plugin update channel index (ADR-029); the signing step adds `sequence`.
index.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
const seen = new Set<string>();
for (const { id, file } of index) {
  if (seen.has(id)) {
    console.error(`Duplicate plugin id ${id} (${file}).`);
    process.exit(1);
  }
  seen.add(id);
}
writeFileSync(
  "dist/index.json",
  `${JSON.stringify({ schema: 1, plugins: index }, null, 2)}
`,
);

console.log(`Built ${built} plugin bundle(s) for rquickjs.`);
