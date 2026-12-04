import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?vporno\\.tv/(\\d+)/[^/?#]+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchConfig(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | { readonly found: true; readonly filename: string; readonly downloadUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(`https://api.vporno.tv/playerConfig/?id=${fid}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.text.includes("<file>no authorised!</file>")
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vporno.tv returned HTTP ${resp.status}`);
  }

  const rawUrl =
    /<mp4>(https?:\/\/[^<]+)<\/mp4>/i.exec(resp.text)?.[1] ??
    /<file>(https?:\/\/[^<]+)<\/file>/i.exec(resp.text)?.[1];
  if (!rawUrl) {
    return { found: false };
  }
  const rawTitle = /<title>([^<]+)<\/title>/i.exec(resp.text)?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : fid;
  const filename = title.toLowerCase().endsWith(".mp4") ? title : `${title || fid}.mp4`;

  return {
    found: true,
    filename,
    downloadUrl: decodeHtmlEntities(rawUrl).trim(),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "vporno",
    name: "VPorno.tv",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchConfig(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchConfig(ctx, url);
    if (!info.found) {
      throw new Error("video not found on vporno.tv");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
