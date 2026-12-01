import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// Mirror domains that still answered in Dec 2026.
const DOMAINS =
  "camwhores\\.tv|camlovers\\.tv|camwhores\\.adult|camwhores\\.agency|camwhores\\.art|camwhores\\.best|camwhores\\.biz|camwhores\\.camera|camwhores\\.cc|camwhores\\.click|camwhores\\.cloud|camwhores\\.com\\.co|camwhores\\.company|camwhores\\.cool|camwhores\\.dance|camwhores\\.digital|camwhores\\.exposed|camwhores\\.fans|camwhores\\.film|camwhores\\.global|camwhores\\.guru|camwhores\\.id|camwhores\\.in|camwhores\\.io|camwhores\\.lol|camwhores\\.love|camwhores\\.media|camwhores\\.org|camwhores\\.red|camwhores1\\.com|camwhores1\\.tv|camwhores10\\.com|camwhores10\\.tv|camwhores2\\.com|camwhores2\\.tv|camwhores3\\.com|camwhores3\\.tv|camwhores4\\.com|camwhores4\\.tv|camwhores5\\.com|camwhores5\\.tv|camwhores6\\.com|camwhores6\\.tv|camwhores7\\.com|camwhores7\\.tv|camwhores8\\.com|camwhores8\\.tv|camwhores9\\.com|camwhores9\\.tv|camwhoresbay\\.adult|camwhoresbay\\.net|camwhoresbay\\.org|camwhoresbay\\.porn|camwhoresbay\\.sex|camwhoresbay\\.tv|camwhoresbay\\.webcam|camwhoresbay\\.wtf|camwhoresbay\\.xxx|camwhorescloud\\.net|camwhorescloud\\.org|camwhorescloud\\.porn|camwhorescloud\\.tv";
const URL_PATTERN = `^https?://(?:www\\.)?(${DOMAINS})/(?:videos/(\\d+)/([^/?#]+)|embed/(\\d+))`;
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  // Embed pages need a foreign Referer; the video page works with any slug.
  const page = `https://www.${m[1].toLowerCase()}/videos/${m[2] ?? m[4]}/${m[3] ?? "x"}/`;
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // shortcut: obfuscated "function/0/" KVS urls are not decoded, add when a mirror serves them.
  const mediaUrl = /video_url:\s*'(https?:\/\/[^']+)'/.exec(resp.text)?.[1];
  if (resp.status !== 200 || !mediaUrl) {
    return { found: false };
  }
  const title = /video_title:\s*'([^']*)'/.exec(resp.text)?.[1];
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${title ? decodeHtmlEntities(title).trim() : (m[2] ?? m[4])}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "camwhores",
    name: "CamWhores",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("video not found on camwhores");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
