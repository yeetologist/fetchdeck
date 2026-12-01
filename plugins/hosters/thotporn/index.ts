import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

type Media = { found: false } | { found: true; mediaUrl: string; filename: string; page: string };

async function getPage(
  ctx: HostContext,
  url: string,
  cookie?: string,
): Promise<string | undefined> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`thotporn returned HTTP ${resp.status}`);
  }
  return resp.text;
}

// shortcut: photos only; video pages carry no playable source (the site's player is broken), revisit if it returns.
const URL_PATTERN = "^https?://(?:www\\.)?thotporn\\.tv/([^/?#]+)/photo/(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const html = await getPage(ctx, url);
  const mediaUrl =
    html && /class="actor-detail-image"[^>]*>\s*<img src="(https?:\/\/[^"]+)"/.exec(html)?.[1];
  if (!mediaUrl) {
    return { found: false };
  }
  const ext = /\.(\w+)$/.exec(mediaUrl)?.[1] ?? "webp";
  return {
    found: true,
    mediaUrl,
    filename: `${m[1]}_${m[2]}.${ext}`,
    page: url,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "thotporn",
    name: "Thotporn",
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
      throw new Error("media not found on thotporn");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
