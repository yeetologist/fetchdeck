import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PROFILE_RE =
  /^https?:\/\/(?:www\.)?(?:video\.fc2\.com|video\.laxd\.com)\/(?:a\/)?account\/(\d+)/i;
const VIDEO_URL_RE = /(https?:\/\/[^/"']+\/(?:a\/)?content\/[A-Za-z0-9]+)/g;
const MAX_PAGES = 50;

function userId(url: string): string | null {
  return PROFILE_RE.exec(url)?.[1] ?? null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "fc2-profile",
    name: "FC2 Video Profile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:video\\.fc2\\.com|video\\.laxd\\.com)/(?:a/)?account/\\d+",
    ],
  },

  canHandle(url: string): boolean {
    return userId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const id = userId(url);
    if (!id) {
      throw new Error("invalid fc2 profile url");
    }
    const links: { url: string; filename?: string }[] = [];
    const seen = new Set<string>();
    let pageUrl = `${url.split(/[?#]/)[0].replace(/\/+$/, "")}/content`;
    let userName = id;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 403) {
        throw new Error("fc2 profile requires a login");
      }
      if (resp.status === 404) {
        throw new Error("fc2 profile not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`fc2 returned HTTP ${resp.status}`);
      }
      const html = resp.text;
      if (page === 1) {
        const raw = /class="memberName"[^<]*>([^<]+)</.exec(html)?.[1];
        if (raw) {
          userName = decodeHtmlEntities(raw).trim() || id;
        }
      }
      let newItems = 0;
      for (const match of html.matchAll(VIDEO_URL_RE)) {
        const videoUrl = match[1];
        if (seen.has(videoUrl)) {
          continue;
        }
        seen.add(videoUrl);
        newItems++;
        const title = decodeHtmlEntities(
          new RegExp(
            `${videoUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^<]*class="c-boxList-111_video_ttl">([^<]+)</a>`,
          ).exec(html)?.[1] ?? "",
        ).trim();
        links.push({
          url: videoUrl,
          filename: title ? `${userName}_${title.replace(/[\\/:*?"<>|]+/g, "-")}.mp4` : undefined,
        });
      }
      if (newItems === 0) {
        if (page === 1) {
          throw new Error("fc2 profile has no videos");
        }
        break;
      }
      const next = new RegExp(`"([^"]+\\?page=${page + 1})"`).exec(html)?.[1];
      if (!next) {
        break;
      }
      pageUrl = resolveRelativeUrl(pageUrl, next) ?? pageUrl;
    }

    if (links.length === 0) {
      throw new Error("fc2 profile has no videos");
    }
    return { packageName: userName, links };
  },
});
