import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?dancehallarena\\.com/(?:category/(?:(?:dancehall|reggae)/(?:singles/|dancehall-albums/|instrumental-dancehall/)?|soca/|mixtapes/(?:dancehall-mixtapes/|reggae-mixtapes/|hiphoprb/)?|videos/(?:music-videos/|viral-videos/)?|efx/)(?:page/\\d+/?)?|[a-zA-Z0-9-]+/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IGNORED_TARGET_RE =
  /^https?:\/\/(?:www\.)?(?:facebook\.com|twitter\.com|x\.com|youtube\.com\/(?:user|channel|@)|instagram\.com|soundcloud\.com|dancehallarena\.com\/music-promotion)/i;

function normalizeTarget(raw: string, baseUrl: string): string | null {
  let link = decodeHtmlEntities(raw).trim();
  if (!link) {
    return null;
  }
  const proto = baseUrl.startsWith("http://") ? "http:" : "https:";
  if (link.startsWith("%3A%2F%2F")) {
    try {
      link = `${proto.slice(0, -1)}${decodeURIComponent(link)}`;
    } catch {
      return null;
    }
  } else if (link.startsWith("://")) {
    link = `${proto.slice(0, -1)}${link}`;
  } else if (link.startsWith("//")) {
    link = `${proto}${link}`;
  }
  if (!/^https?:\/\//i.test(link) || IGNORED_TARGET_RE.test(link)) {
    return null;
  }
  return link;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dancehallarena",
    name: "DancehallArena",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid dancehallarena url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || /<h2>\s*No posts/i.test(resp.text)) {
      throw new Error("dancehallarena page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dancehallarena returned HTTP ${resp.status}`);
    }

    const baseUrl = resp.finalUrl || url;
    const links: string[] = [];
    const seen = new Set<string>();
    const addLink = (raw: string | undefined) => {
      if (!raw) {
        return;
      }
      const normalized = normalizeTarget(raw, baseUrl);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        links.push(normalized);
      }
    };

    if (url.toLowerCase().includes("/category/")) {
      for (const m of resp.text.matchAll(/https?:\/\/dancehallarena\.com\/([\w-]+)\//gi)) {
        const slug = m[1].toLowerCase();
        if (slug === "category" || slug === "feed" || slug === "wp-json") {
          continue;
        }
        addLink(m[0]);
      }
      if (links.length === 0) {
        throw new Error("dancehallarena category has no posts");
      }
      return { links };
    }

    for (const m of resp.text.matchAll(/xurl=(%3A%2F%2F[^"'\s&]+)["']?\s+target=/gi)) {
      addLink(m[1]);
    }
    for (const el of ctx.html.select(resp.text, "iframe[src]")) {
      addLink(el.attrs.src);
    }
    for (const m of resp.text.matchAll(
      /href=["'](https?:\/\/[^"']+)["']\s+target=["']_blank["']/gi,
    )) {
      addLink(m[1]);
    }

    if (links.length === 0) {
      throw new Error("dancehallarena post has no links");
    }
    return { links };
  },
});
