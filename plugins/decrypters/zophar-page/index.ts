import { parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  '^https?://(?:www\\.)?zophar\\.net/[^<>"/?#]+/[^<>"/?#]+(?:/[^<>"/?#]+)?\\.html(?:[/?#].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "zophar-page",
    name: "Zophar's Domain Page",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid zophar page url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("zophar page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zophar returned HTTP ${resp.status}`);
    }
    const finalUrl = resp.finalUrl || url;
    if (!URL_RE.test(finalUrl)) {
      throw new Error("zophar page redirected away");
    }

    const match = /["']((?:https?:\/\/[^/"']+)?\/download_file\/\d+)["']/i.exec(resp.text);
    if (!match) {
      throw new Error("no download link found on zophar page");
    }
    const resolved = resolveRelativeUrl(finalUrl, match[1]);
    if (!resolved) {
      throw new Error("invalid zophar download link");
    }
    const sizeRaw =
      /<b>\s*Filesize\s*<\/b>\s*<\/td>[\s\S]*?<td[^>]*>\s*([0-9.,]+\s*(?:KB|MB|GB|B))\s*<\/td>/i.exec(
        resp.text,
      )?.[1];
    const sizeBytes = parseHumanSize(sizeRaw);
    return {
      links: [
        {
          url: resolved,
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        },
      ],
    };
  },
});
