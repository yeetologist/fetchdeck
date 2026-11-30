import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// Signs dist/index.json for the plugin update channel (ADR-029).
const pem = process.env.PLUGIN_SIGNING_KEY;
if (!pem) {
  console.error("PLUGIN_SIGNING_KEY is not set (Ed25519 private key, PKCS#8 PEM).");
  process.exit(1);
}
const key = createPrivateKey(pem);

const { schema, sequence: _, ...rest } = JSON.parse(readFileSync("dist/index.json", "utf8"));
const bytes = Buffer.from(
  `${JSON.stringify({ schema, sequence: Math.floor(Date.now() / 1000), ...rest }, null, 2)}
`,
);
writeFileSync("dist/index.json", bytes);

const sig = sign(null, bytes, key);
writeFileSync("dist/index.json.sig", sig.toString("base64"));

if (!verify(null, readFileSync("dist/index.json"), createPublicKey(key), sig)) {
  console.error("Signature self-check failed.");
  process.exit(1);
}
console.log("Signed dist/index.json.");
