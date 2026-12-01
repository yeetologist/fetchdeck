import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

type Media = { found: false } | { found: true; mediaUrl: string; filename: string; page: string };

const URL_PATTERN = "^https?://(?:www\\.)?boyztube\\.com/[a-z0-9-]+/watch/([a-z0-9_-]+)\\.html";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "hasAcceptedWarning=1" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // Removed videos redirect to the listing page instead of a 404.
  if (resp.status === 404 || !resp.finalUrl.includes("/watch/")) {
    return { found: false };
  }
  const raw = /<source\s+type="video\/mp4"\s+src="(https?:\/\/[^"]+)"/.exec(resp.text)?.[1];
  if (!raw) {
    return { found: false };
  }
  const title = m[1]?.replace(/^\d+-/, "").replaceAll(/[-_]/g, " ");
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(raw),
    filename: `${title}.mp4`,
    page: url,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "boyztube",
    name: "BoyzTube",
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
      throw new Error("media not found on boyztube");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
