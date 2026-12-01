import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hentai\\.animestigma\\.com/([a-z0-9-]{2,})/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IGNORE_RE = /\/(?:wp-includes|feed|wp-content|wp-json|page)\/?$/i;

async function getPage(ctx: HostContext, url: string, referer?: string): Promise<string> {
  const resp = await ctx.http.fetch(url, referer ? { headers: { referer } } : undefined);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("animestigma page not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`animestigma returned HTTP ${resp.status}`);
  }
  return resp.text;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "animestigma",
    name: "Hentai Stigma",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url) && !IGNORE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid animestigma url");
    }
    const html = await getPage(ctx, url);
    const player = /<iframe src="([^"]+)" frameborder="0" scrolling="no"/i.exec(html)?.[1];
    if (player) {
      // Episode page: the player page carries a tokenised mp4.
      // shortcut: the mp4 URL holds an expiry timestamp, re-crawl the page if a queued download goes stale.
      const title = /rel="bookmark" title="([^"]+)"/i.exec(html)?.[1];
      const playerUrl = resolveRelativeUrl(url, decodeHtmlEntities(player));
      if (!playerUrl) {
        throw new Error("animestigma player url invalid");
      }
      const playerHtml = await getPage(ctx, playerUrl, url);
      const src = /<source src="([^"]+)" type=['"]video\/mp4['"]/i.exec(playerHtml)?.[1];
      if (!src) {
        throw new Error("animestigma player has no video source");
      }
      const name = title ? decodeHtmlEntities(title).trim() : undefined;
      return {
        packageName: name,
        links: [
          {
            url: decodeHtmlEntities(src),
            filename: name ? `${name}.mp4` : undefined,
          },
        ],
      };
    }
    // Series page: one bookmark link per episode.
    const links: string[] = [];
    for (const m of html.matchAll(/<a href="([^"]+)" rel="bookmark"/gi)) {
      const href = decodeHtmlEntities(m[1] ?? "");
      if (URL_RE.test(href) && href !== url && !links.includes(href)) {
        links.push(href);
      }
    }
    if (links.length === 0) {
      throw new Error("animestigma page has no episodes");
    }
    return { links };
  },
});
