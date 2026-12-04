import { decodeHtmlEntities, headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?dirtyship\\.com/([a-z0-9-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function probeVideo(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const slug = match[1];
  const filename = `${decodeHtmlEntities(slug.replace(/-/g, " ").trim())}.mp4`;

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dirtyship.com returned HTTP ${resp.status}`);
  }

  const mp4 = /(https?:\/\/[^\s"'<>]+\.mp4)/i.exec(resp.text)?.[1];
  if (!mp4 && !/class=["']video_player["']|<video\b/i.test(resp.text)) {
    return { offline: true as const };
  }
  if (!mp4) {
    throw new Error("dirtyship.com mp4 URL not found");
  }

  return {
    offline: false as const,
    downloadUrl: decodeHtmlEntities(mp4),
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "dirtyship",
    name: "Dirtyship",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    const head = await ctx.http.fetch(probed.downloadUrl, { method: "HEAD" });
    if (isChallenge(head)) {
      throw blockedError();
    }
    if (head.status === 404 || head.status === 410) {
      return { state: "offline" };
    }
    const rawSize = headerValue(head.headers, "content-length");
    const sizeBytes = rawSize ? Number.parseInt(rawSize, 10) : Number.NaN;
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      throw new Error("dirtyship.com video not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
