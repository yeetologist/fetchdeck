import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(pornlib\\.(?:com|club))/video/([a-z0-9\\-]+)-(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PornlibConfig {
  readonly title?: string;
  readonly files?: {
    readonly hq?: string;
    readonly lq?: string;
  };
}

async function fetchConfig(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; streamUrl: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const host = match[1].toLowerCase();
  const slug = match[2];
  const fid = match[3];
  const cfgUrl = `https://www.${host}/player_config_json/?vid=${encodeURIComponent(fid)}&aid=0&domain_id=0&embed=0&ref=null&check_speed=0`;
  const resp = await ctx.http.fetch(cfgUrl, {
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      Referer: url,
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || !resp.text.trim().startsWith("{")) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pornlib returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<PornlibConfig>(resp.text, "pornlib player config");
  const rawStream = data.files?.hq?.trim() || data.files?.lq?.trim();
  if (!rawStream) {
    return { found: false };
  }
  const streamUrl = resolveRelativeUrl(resp.finalUrl || cfgUrl, decodeHtmlEntities(rawStream));
  if (!streamUrl) {
    return { found: false };
  }
  const title = data.title?.trim()
    ? decodeHtmlEntities(data.title.trim())
    : slug.replace(/-/g, " ").trim() || fid;
  return {
    found: true,
    streamUrl,
    filename: `${title}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornlib",
    name: "PornLib",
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
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchConfig(ctx, url);
    if (!info.found) {
      throw new Error("video not found on pornlib");
    }
    return {
      url: info.streamUrl,
      filename: info.filename,
      headers: { Referer: url },
    };
  },
});
