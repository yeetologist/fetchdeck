import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const DOMAINS = [
  "viet69.be",
  "viet69.mu",
  "viet69.moi",
  "viet69.gg",
  "viet69.in",
  "viet69.net",
  "viet69.co",
  "viet69.love",
  "viet69.page",
  "viet69.vc",
  "viet69.tube",
  "viet69.zip",
  "viet69.ec",
] as const;

const DEAD_DOMAINS = new Set([
  "viet69.gg",
  "viet69.co",
  "viet69.love",
  "viet69.vc",
  "viet69.ec",
  "viet69.moi",
  "viet69.page",
]);

const PRIMARY_DOMAIN = "viet69.be";
const HOSTS = DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS})/([a-z0-9\\-]+)/?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const IGNORED_SLUGS = new Set([
  "bai-viet",
  "bdsm",
  "camera",
  "check-hang",
  "lienhe",
  "may-bay-ba-gia",
  "my-videos",
  "sex-viet",
  "sinh-vien",
  "teen",
  "thu-dam",
  "upload",
  "wp-admin",
  "wp-content",
  "wp-includes",
]);

function normalizeUrl(url: string): string {
  const hostMatch = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(url);
  if (!hostMatch) {
    return url;
  }
  const host = hostMatch[1].toLowerCase();
  if (DEAD_DOMAINS.has(host)) {
    return url.replace(new RegExp(host.replace(/\./g, "\\."), "i"), PRIMARY_DOMAIN);
  }
  return url;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "viet69",
    name: "Viet69",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const match = URL_RE.exec(url);
    if (!match) {
      return false;
    }
    return !IGNORED_SLUGS.has(match[1].toLowerCase());
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match || IGNORED_SLUGS.has(match[1].toLowerCase())) {
      throw new Error("invalid viet69 url");
    }
    const slug = match[1];
    const targetUrl = normalizeUrl(url);

    const resp = await ctx.http.fetch(targetUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("viet69 video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`viet69 returned HTTP ${resp.status}`);
    }

    const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content;
    const title =
      (ogTitle
        ? decodeHtmlEntities(ogTitle)
            .replace(/\s*-\s*Viet69\s*$/i, "")
            .trim()
        : "") || slug.replace(/-/g, " ").trim();
    const baseUrl = resp.finalUrl || targetUrl;
    const videoIds: string[] = [];
    for (const el of ctx.html.select(resp.text, "[data-video]")) {
      const id = el.attrs["data-video"]?.trim();
      if (id && !videoIds.includes(id)) {
        videoIds.push(id);
      }
    }
    if (videoIds.length === 0) {
      throw new Error("viet69 video ids not found");
    }

    const loader = ctx.html.select(resp.text, "div.movieLoader")[0];
    const videoType = loader?.attrs["data-type"] ?? "";
    const endpoint = resolveRelativeUrl(baseUrl, "/get.video.php");
    if (!endpoint) {
      throw new Error("invalid viet69 video endpoint");
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const videoId of videoIds) {
      const postResp = await ctx.http.fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: baseUrl,
          "X-Requested-With": "XMLHttpRequest",
        },
        body: `movie_id=${encodeURIComponent(videoId)}&type=${encodeURIComponent(videoType)}&index=1`,
      });
      if (isChallenge(postResp)) {
        throw blockedError();
      }
      if (postResp.status < 200 || postResp.status >= 300) {
        continue;
      }

      let foundDirect = false;
      for (const m of postResp.text.matchAll(/"file"\s*:\s*"([^"]+)"|file\s*:\s*'([^']+)'/gi)) {
        const raw = decodeHtmlEntities((m[1] ?? m[2] ?? "").replace(/\\\//g, "/")).trim();
        if (!raw || /\.m3u8\b/i.test(raw) || seen.has(raw)) {
          continue;
        }
        const resolved = resolveRelativeUrl(baseUrl, raw);
        if (!resolved || seen.has(resolved)) {
          continue;
        }
        seen.add(resolved);
        foundDirect = true;
        links.push({
          url: resolved,
          filename: `${title}.mp4`,
        });
      }

      if (!foundDirect) {
        for (const iframe of ctx.html.select(postResp.text, "iframe[src]")) {
          const src = iframe.attrs.src?.trim();
          if (src && /^https?:\/\//i.test(src) && !seen.has(src)) {
            seen.add(src);
            links.push(decodeHtmlEntities(src));
          }
        }
      }
    }

    if (links.length === 0) {
      throw new Error("viet69 video links not found");
    }
    return { packageName: title, links };
  },
});
