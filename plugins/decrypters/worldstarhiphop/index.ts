import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_RE =
  /^https?:\/\/(?:www\.)?(?:worldstarhiphop\.com|worldstar\.com)\/(?:video\d?\.php\?v=[A-Za-z0-9]+|videos\/[A-Za-z0-9]+\/[a-z0-9-]+|embed\/\d+|featured\/\d+)/i;

const EMBED_PATTERNS: readonly RegExp[] = [
  /https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)[\w-]{6,}/,
  /"(https?:\/\/player\.vimeo\.com\/video\/[^<>"]*)"/,
  /"(https?:\/\/media\.mtvnservices\.com\/(?:embed\/)?mgid:uma:video:mtv\.com:\d+)"/,
  /"(https?:\/\/(?:www\.)?facebook\.com\/video\/embed\?video_id=\d+)"/,
  /"(https?:\/\/cdnapi\.kaltura\.com\/index\.php\/kwidget\/[^<>"]*)"/,
  /<iframe src="(https?:\/\/(?:www\.)?bet\.com\/[^<>"]*)" /,
];

// Direct self-hosted media, most specific pattern first.
const MEDIA_PATTERNS: readonly RegExp[] = [
  /v=playFLV\.php\?loc=(https?:\/\/.*?\.(?:mp4|flv))&amp;/,
  /(https?:\/\/hwcdn\.net\/[a-z0-9]+\/cds\/\d+\/\d+\/\d+\/.*?\.(?:mp4|flv))/,
  /v=(https?:\/\/.*?\.com\/.*?\/vid\/.*?\.(?:mp4|flv))/,
  /addVariable\("file","(https?:\/\/.*?)"/,
  /"(https?:\/\/hw-videos\.worldstarhiphop\.com\/u\/vid\/.*?)"/,
];

function pageFilename(html: string, url: string): string {
  const heading = /"content-heading">\s*<h1>(.*?)<\/h1>/.exec(html)?.[1];
  const title = heading ?? /<title>(.*?)(?: \| Video )?<\/title>/.exec(html)?.[1];
  const slug = /\/videos\/[^/]+\/([^/?#]+)/.exec(url)?.[1];
  const raw = (title ?? slug ?? "video").trim();
  const clean = decodeHtmlEntities(raw)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .trim();
  return `${clean || "video"}.mp4`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "worldstarhiphop",
    name: "WorldStarHipHop",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:worldstarhiphop\\.com|worldstar\\.com)/(?:video\\d?\\.php\\?v=[A-Za-z0-9]+|videos/[A-Za-z0-9]+/[a-z0-9-]+|embed/\\d+|featured/\\d+)",
    ],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    // The player page is only reachable over https.
    const pageUrl = url.replace(/^http:\/\//i, "https://");
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`worldstar returned HTTP ${resp.status}`);
    }
    const html = resp.text;
    if (/<title>\s*Video: No Video\s*<\/title>/.test(html)) {
      throw new Error("video not found");
    }
    if (/>\s*This video isn't here right now\.\.\./.test(html)) {
      throw new Error("video temporarily unavailable");
    }

    // Embedded players win: they are handed to the matching plugin.
    for (const pattern of EMBED_PATTERNS) {
      const embed = pattern.exec(html)?.[1] ?? pattern.exec(html)?.[0];
      if (embed) {
        return [decodeHtmlEntities(embed.trim())];
      }
    }
    const soundcloud = /url=(https?%3A%2F%2Fapi\.soundcloud\.com%2Ftracks%2F[^<>"]*)"/.exec(
      html,
    )?.[1];
    if (soundcloud) {
      return [decodeURIComponent(decodeHtmlEntities(soundcloud))];
    }
    const iframe = /<iframe[^<>]*?src="([^"]+)"/.exec(html)?.[1];
    if (iframe && !iframe.includes("worldstarhiphop")) {
      return [decodeHtmlEntities(iframe.trim())];
    }

    for (const pattern of MEDIA_PATTERNS) {
      const media = pattern.exec(html)?.[1];
      if (media) {
        return {
          links: [
            {
              url: decodeHtmlEntities(media).replace(/ /g, ""),
              filename: pageFilename(html, pageUrl),
            },
          ],
        };
      }
    }
    // shortcut: the self-hosted player needs the flash-player Referer; the download core cannot set one per link.
    throw new Error("no worldstar video found");
  },
});
