import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?otaku-attitude\\.net/(fiche-[a-z0-9\\-]+)\\.html$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "otaku-attitude",
    name: "Otaku-Attitude",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"));
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("entry not found on otaku-attitude.net");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`otaku-attitude.net returned HTTP ${resp.status}`);
    }
    const contentId = /class="fiche_id"[^>]*>(\d+)<\/span>/i.exec(resp.text)?.[1];
    if (!contentId) {
      throw new Error("otaku-attitude.net page has no downloads");
    }
    // shortcut: bonus rows (subtitle archives) are skipped, add them when someone needs them.
    const links = [
      ...resp.text.matchAll(
        /<tr class="download(?: cell_impaire)?" id="(\d+)"\s*>([\s\S]*?)<\/tr>/gi,
      ),
    ].map((m) => ({
      // Redirects to the real file on download.otaku-attitude.net.
      url: `https://otaku-attitude.net/launch-download-1-${contentId}-ddl-${m[1]}.html`,
      sizeBytes: parseHumanSize(/>(\d+(?:[.,]\d+)?) Mo</i.exec(m[2])?.[1]?.concat(" MB")),
    }));
    if (links.length === 0) {
      throw new Error("otaku-attitude.net page has no downloads");
    }
    const title = /<h1 itemprop="name">([^<]+)/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
