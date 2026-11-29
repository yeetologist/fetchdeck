import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { Glob } from "bun";

// Each plugin becomes dist/<folder>.js; test fixtures are committed next to the Rust tests.
const targets = [
  // Examples stay out of the loaded `dist/` root (the host only loads top-level bundles).
  { pattern: "examples/*/index.ts", outdir: "dist/examples" },
  { pattern: "hosters/*/index.ts", outdir: "dist" },
  { pattern: "decrypters/*/index.ts", outdir: "dist" },
  { pattern: "fixtures/*/index.ts", outdir: "../crates/plugin-rt/tests/fixtures" },
];

let built = 0;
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
  }
}

if (built === 0) {
  console.error("No TypeScript plugin entrypoints found.");
  process.exit(1);
}

console.log(`Built ${built} plugin bundle(s) for rquickjs.`);
