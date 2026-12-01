import { decodeHtmlEntities, utf8Bytes } from "../../lib/common.ts";
import { base64ToBytes, bytesToBase64 } from "../../lib/mega.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?javcl\\.com/([a-z0-9-]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const KEY_SUFFIX = "RUR3JyscVV0ABVJYBQYAAigAW1sqBBxhA213Ak5SBnQ=";

/** Each mirror button holds base64(xor(base64(url), reverse(base64(dataId + suffix)))). */
function decodeMirror(value: string, dataId: string): string {
  const key = bytesToBase64(utf8Bytes(dataId + KEY_SUFFIX))
    .split("")
    .reverse()
    .join("");
  const bytes = base64ToBytes(value);
  let xored = "";
  for (let i = 0; i < bytes.length; i += 1) {
    xored += String.fromCharCode(bytes[i] ^ key.charCodeAt(i % key.length));
  }
  return String.fromCharCode(...base64ToBytes(xored));
}

export default defineDecrypterPlugin({
  manifest: {
    id: "javcl",
    name: "JavCL",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("javcl page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`javcl returned HTTP ${resp.status}`);
    }
    const dataId = /id=(["']?)videoPlayer\1[^>]*data-id=(["']?)(\d+)\2/.exec(resp.text)?.[3];
    const values = [
      ...resp.text.matchAll(/<button[^>]*value=(["']?)([a-zA-Z0-9/+=]{16,})\1[^>]*player-ep/g),
    ].map((m) => m[2]);
    if (!dataId || values.length === 0) {
      throw new Error("no video on javcl page");
    }
    const title = /<h1[^>]*>\s*([^<]+?)\s*<\/h1>/.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title) : undefined,
      links: values.map((v) => decodeMirror(v, dataId)),
    };
  },
});
