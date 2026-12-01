import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?fkbae\\.to/(?:\\d+/|snstr(?:hls)?\\.php\\?fileid=[a-zA-Z0-9]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const EMBED_RE = /snstr(?:hls)?\.php\?fileid=([a-zA-Z0-9]+)/;

async function page(ctx: HostContext, url: string, referer?: string) {
  const resp = await ctx.http.fetch(url, referer ? { headers: { Referer: referer } } : undefined);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string }> {
  let fileId = EMBED_RE.exec(url)?.[1];
  let title: string | undefined;
  if (!fileId) {
    const resp = await page(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      return { found: false };
    }
    fileId = EMBED_RE.exec(resp.text)?.[1];
    if (!fileId) {
      return { found: false };
    }
    const raw = /class="fl-heading-text"[^>]*>([^<]+)</.exec(resp.text)?.[1];
    title = raw ? decodeHtmlEntities(raw).trim() : undefined;
  }
  // The progressive player variant serves the mp4; the default "snstrhls" one is HLS only.
  const embed = await page(ctx, `https://fkbae.to/snstr.php?fileid=${fileId}`, url);
  const mediaUrl =
    /file:\s*"(https?:\/\/[^"]+)/.exec(embed.text)?.[1] ??
    /source\s*src\s*=\s*"(https?:\/\/[^"]+)/.exec(embed.text)?.[1];
  if (embed.status !== 200 || !mediaUrl || mediaUrl.includes(".m3u8")) {
    return { found: false };
  }
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${title || fileId}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "fkbae",
    name: "Fkbae",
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
      throw new Error("media not found on fkbae");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: "https://fkbae.to/" },
    };
  },
});
