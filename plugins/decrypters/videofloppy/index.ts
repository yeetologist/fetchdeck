import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?videofloppy\\.com/Video/([a-f0-9-]+)(?:/[^?#]*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function cleanPackageTitle(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const cleaned = decodeHtmlEntities(raw)
    .replace(/\s*watch online(?:\s+for free online)?\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "videofloppy",
    name: "VideoFloppy",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid videofloppy url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
      throw new Error("videofloppy video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`videofloppy returned HTTP ${resp.status}`);
    }

    const regexMatch = /src=["'](https?:\/\/[^"']+)["'][^>]*>\s*<\/iframe>/i.exec(resp.text)?.[1];
    const domSrc = ctx.html
      .select(resp.text, "iframe[src]")
      .map((el) => el.attrs.src?.trim())
      .find((src) => src !== undefined && /^https?:\/\//i.test(src));

    const rawLink = regexMatch ?? domSrc;
    if (!rawLink) {
      throw new Error("videofloppy embed iframe not found");
    }

    const finalLink = decodeHtmlEntities(rawLink).trim().replace("/e//", "/e/");
    const rawTitle =
      ctx.html.select(resp.text, "h3.card-title")[0]?.text ??
      ctx.html.select(resp.text, "h1")[0]?.text ??
      ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content ??
      ctx.html.select(resp.text, "title")[0]?.text;
    const packageName = cleanPackageTitle(rawTitle);

    return packageName ? { packageName, links: [finalLink] } : [finalLink];
  },
});
