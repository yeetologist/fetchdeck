import { Glob } from "bun";

const glob = new Glob("examples/*/index.ts");
const entrypoints: string[] = [];

for await (const path of glob.scan(".")) {
  entrypoints.push(path);
}

if (entrypoints.length === 0) {
  console.error("No TypeScript plugin entrypoints found.");
  process.exit(1);
}

const result = await Bun.build({
  entrypoints,
  outdir: "dist",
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

console.log(`Built ${result.outputs.length} plugin bundle(s) for rquickjs.`);
