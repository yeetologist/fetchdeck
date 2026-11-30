import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:\\w+\\.)?khsm\\.io/link/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DOWNLOAD_RE = /"(https?:\/\/[^/"]+\/download\/[^"]+)"/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "khsm",
    name: "KHSM",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid khsm url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("link not found on khsm");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`khsm returned HTTP ${resp.status}`);
    }
    const links: string[] = [];
    for (const match of resp.text.matchAll(DOWNLOAD_RE)) {
      const link = decodeHtmlEntities(match[1]);
      if (!links.includes(link)) {
        links.push(link);
      }
    }
    if (links.length === 0) {
      throw new Error("khsm page contained no download links");
    }
    const title = /<title>\s*([^<]+)/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() || undefined : undefined,
      links,
    };
  },
});
