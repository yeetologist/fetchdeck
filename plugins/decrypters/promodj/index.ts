import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:djkolya\\.net|pdj\\.ru|promodeejay\\.(?:net|ru)|promodj\\.(?:ru|com))";
const PAGE_PATTERN = `^https?://(?:www\\.)?(?:[\\w\\-\\.]+\\.)?${HOSTS}(?:/[\\w\\-\\.]+)?/(?:acapellas|mixes|podcasts|promos|radioshows|realtones|remixes|samples|tracks|videos)/\\d+(?:/[^?#]*)?(?:[/?#].*)?$`;
const JSON_PATTERN = "^https?://xml\\.(?:maases|promodj)\\.com/audio/\\d+\\.json(?:[/?#].*)?$";
const SHORT_PATTERN = "^https?://(?:www\\.)?pdj\\.cc/\\w+(?:[/?#].*)?$";
const PAGE_RE = new RegExp(PAGE_PATTERN, "i");
const JSON_RE = new RegExp(JSON_PATTERN, "i");
const SHORT_RE = new RegExp(SHORT_PATTERN, "i");

interface PromodjJsonResponse {
  readonly playlist?: {
    readonly item?: ReadonlyArray<{
      readonly play?: {
        readonly "@download_url"?: string;
      };
    }>;
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "promodj",
    name: "PromoDJ",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [PAGE_PATTERN, JSON_PATTERN, SHORT_PATTERN],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url) || JSON_RE.test(url) || SHORT_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /<title>404\s*&ndash;.*?<\/title>|<h1>Page not found :\(<\/h1>/i.test(resp.text)
    ) {
      throw new Error("promodj item not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`promodj returned HTTP ${resp.status}`);
    }

    if (SHORT_RE.test(url)) {
      const target = resp.finalUrl;
      if (!target || target === url) {
        throw new Error("promodj short link target not found");
      }
      return [target];
    }

    if (JSON_RE.test(url)) {
      const parsed = parseJsonObject<PromodjJsonResponse>(resp.text, "promodj json");
      const dlUrl = parsed.playlist?.item?.[0]?.play?.["@download_url"]?.trim();
      if (!dlUrl) {
        throw new Error("promodj audio download url not found");
      }
      return [dlUrl];
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    const addLink = (candidate: string | undefined): void => {
      if (!candidate) {
        return;
      }
      const cleaned = decodeHtmlEntities(candidate.replace(/\\\//g, "/")).trim();
      if (/^https?:\/\//i.test(cleaned) && !seen.has(cleaned)) {
        seen.add(cleaned);
        links.push(cleaned);
      }
    };

    const bigLoad = ctx.html.select(resp.text, "a.bigload1[href]")[0]?.attrs.href;
    const flasher = ctx.html.select(resp.text, "a#download_flasher[href]")[0]?.attrs.href;
    addLink(bigLoad);
    addLink(flasher);

    for (const anchor of ctx.html.select(resp.text, 'a[href*="/download/"], a[href*="/source/"]')) {
      const href = anchor.attrs.href;
      if (href && /\.(?:mp3|wav|flac|mp4)(?:[?#]|$)/i.test(href)) {
        addLink(href);
      }
    }

    if (links.length === 0) {
      const jsonDl = /"downloadURL"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/i.exec(resp.text)?.[1];
      const jsonUrl = /"URL"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/i.exec(resp.text)?.[1];
      addLink(jsonDl);
      addLink(jsonUrl);
    }

    if (links.length === 0) {
      throw new Error("promodj download link not found");
    }
    const title = ctx.html.select(resp.text, "title")[0]?.text.trim();
    return {
      packageName: title ? decodeHtmlEntities(title) : undefined,
      links,
    };
  },
});
