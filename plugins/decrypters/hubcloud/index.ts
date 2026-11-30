import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hubcloud\\.foo/drive/([a-z0-9]{10,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NEXT_RE = /var url = '(https?:\/\/[^"']+)';/;
const TITLE_RE = /<title>\s*([^<]+)/i;
const SIZE_RE = /File Size\s*<i[^>]*>\s*([^<]+?)\s*<\/i>/i;
const MIRRORS: readonly RegExp[] = [
  /href="(https?:\/\/[^"]+?)"\s+id="fsl"/i,
  /href="(https?:\/\/[^"]*hubcdn\.(?:fans|com)\/[^"]+)"/i,
  /var pxl = "(https?:\/\/[^"]+)";/i,
];

export default defineDecrypterPlugin({
  manifest: {
    id: "hubcloud",
    name: "HubCloud",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid hubcloud url");
    }
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404 || page.status === 410) {
      throw new Error("drive folder not found on hubcloud");
    }
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`hubcloud returned HTTP ${page.status}`);
    }
    const nextUrl = NEXT_RE.exec(page.text)?.[1];
    if (!nextUrl) {
      throw new Error("hubcloud drive page has no next step");
    }

    const share = await ctx.http.fetch(decodeHtmlEntities(nextUrl));
    if (isChallenge(share)) {
      throw blockedError();
    }
    if (share.status < 200 || share.status >= 300) {
      throw new Error(`hubcloud file page returned HTTP ${share.status}`);
    }
    const rawTitle = TITLE_RE.exec(share.text)?.[1];
    const filename = rawTitle ? decodeHtmlEntities(rawTitle).trim() || undefined : undefined;
    const sizeBytes = parseHumanSize(SIZE_RE.exec(share.text)?.[1]);

    const links: Array<{ url: string; filename?: string; sizeBytes?: number }> = [];
    for (const pattern of MIRRORS) {
      const mirror = pattern.exec(share.text)?.[1];
      if (!mirror) {
        continue;
      }
      const resolved = decodeHtmlEntities(mirror);
      if (!links.some((link) => link.url === resolved)) {
        links.push({ url: resolved, filename, sizeBytes });
      }
    }
    if (links.length === 0) {
      throw new Error("hubcloud file page contained no mirrors");
    }
    return { packageName: filename, links };
  },
});
