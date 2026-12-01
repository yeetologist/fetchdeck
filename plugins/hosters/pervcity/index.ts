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
  const resp = await ctx.http.fetch(url, cookie ? { headers: { Cookie: cookie } } : undefined);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pervcity returned HTTP ${resp.status}`);
  }
  return resp.text;
}

// shortcut: only public trailers; members-area scenes need a login, add one if an account plugin is wanted.
const URL_PATTERN =
  '^https?://(?:members\\.|www\\.)?(analoverdose|bangingbeauties|chocolatebjs|oraloverdose|pervcity|upherasshole)\\.com/(?:scenes|trailers)/([^<>"/?#]+)\\.html';
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const page = `https://${m[1]?.toLowerCase()}.com/trailers/${m[2]}.html`;
  const html = await getPage(ctx, page, "warn=false");
  const raw =
    html &&
    (/"contentUrl":"(https?:\/\/[^"]+\.mp4)"/.exec(html)?.[1] ??
      /(\/trailers\/[^<>"']+\.mp4)/.exec(html)?.[1]);
  if (!raw) {
    return { found: false };
  }
  const mediaUrl = raw.startsWith("/") ? `https://${m[1]?.toLowerCase()}.com${raw}` : raw;
  return {
    found: true,
    mediaUrl,
    filename: `${m[2]?.replaceAll("-", " ")}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pervcity",
    name: "PervCity",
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
      throw new Error("media not found on pervcity");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
