import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:tube\\.perverzija\\.com|pervtube\\.net)/([\\w-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function cleanPackageTitle(raw: string | undefined, slug: string): string {
  if (!raw) {
    return slug.replace(/-/g, " ").trim();
  }
  const cleaned = decodeHtmlEntities(raw)
    .replace(/^Watch\s+(?:FREE\s+)?/i, "")
    .replace(/\s*\|\s*(?:Perverzija\.com|PervTube\.net)\s*$/i, "")
    .trim();
  return cleaned.length > 0 ? cleaned : slug.replace(/-/g, " ").trim();
}

export default defineDecrypterPlugin({
  manifest: {
    id: "perverzija",
    name: "Tube Perverzija",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const slug = URL_RE.exec(url)?.[1] ?? "";
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("perverzija video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`perverzija returned HTTP ${resp.status}`);
    }

    const ogTitle =
      ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim() ??
      /property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(resp.text)?.[1];
    const packageName = cleanPackageTitle(ogTitle, slug);

    const xtremeLinks = [
      ...new Set(
        [
          ...resp.text.matchAll(
            /https?:\/\/(?:[A-Za-z0-9-]+\.)?xtremestream\.(?:co|xyz)\/player\/index\.php\?data=[a-f0-9]+/gi,
          ),
        ].map((m) => decodeHtmlEntities(m[0])),
      ),
    ];

    const links =
      xtremeLinks.length > 0
        ? xtremeLinks
        : [
            ...new Set(
              ctx.html
                .select(resp.text, "iframe[src]")
                .map((el) => decodeHtmlEntities(el.attrs.src ?? "").trim())
                .filter((src) => /^https?:\/\//i.test(src) && !/discord\.com\/widget/i.test(src)),
            ),
          ];

    if (links.length === 0) {
      throw new Error("no player found on perverzija page");
    }
    return { packageName, links };
  },
});
