import { decodeHtmlEntities, utf8Bytes } from "../../lib/common.ts";
import { base64ToBytes, bytesToBase64, decodeUtf8 } from "../../lib/mega.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?stream-mdh\\.co/(view|video)/([^/]+)/([^?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VALID_FINAL_RE = /^https?:\/\/(?:www\.)?stream-mdh\.co\/(?:view|video|embed)\//i;

function embedDecrypt(ctx: HostContext, stored: string, evitem: string): string | undefined {
  const parts = evitem.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return undefined;
  }
  const [secretKey, secretIv] = parts;
  const plain = base64ToBytes(
    ctx.crypto.aesDecrypt({
      mode: "cbc",
      key: bytesToBase64(utf8Bytes(sha256Hex(secretKey).slice(0, 32))),
      iv: bytesToBase64(utf8Bytes(sha256Hex(secretIv).slice(0, 16))),
      data: decodeUtf8(base64ToBytes(stored)),
    }),
  );
  const pad = plain.at(-1) ?? 0;
  const unpadded = pad > 0 && pad <= 16 ? plain.subarray(0, plain.length - pad) : plain;
  const url = decodeUtf8(unpadded).trim();
  return /^https?:\/\//i.test(url) ? url : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "stream-mdh",
    name: "Stream-MDH",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid stream-mdh url");
    }

    const kind = match[1].toLowerCase();
    const fetchUrl =
      kind === "view"
        ? `https://stream-mdh.co/embed/${match[3]}`
        : url.replace(/^http:\/\//i, "https://");

    const resp = await ctx.http.fetch(fetchUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      !VALID_FINAL_RE.test(resp.finalUrl || fetchUrl)
    ) {
      throw new Error("stream-mdh video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`stream-mdh returned HTTP ${resp.status}`);
    }

    const stored = /embedDecrypt\('([^']+)'/.exec(resp.text)?.[1];
    const evitem = /var\s+_evitem\s*=\s*'([^']+)';/.exec(resp.text)?.[1];
    if (stored && evitem) {
      const decrypted = embedDecrypt(ctx, stored, evitem);
      if (decrypted) {
        return [decrypted];
      }
    }

    const iframeSrc = /<iframe[^>]+src\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(resp.text)?.[1];
    if (!iframeSrc) {
      throw new Error("stream-mdh embed url not found");
    }
    return [decodeHtmlEntities(iframeSrc).trim()];
  },
});
