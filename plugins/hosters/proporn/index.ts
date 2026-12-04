import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DOMAINS = [
  "proporn.com",
  "proporn.club",
  "winporn.com",
  "vivatube.com",
  "tubeon.com",
  "viptube.com",
  "hd21.com",
  "iceporn.com",
  "nuvid.com",
  "yeptube.com",
] as const;

const HOSTS = DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:(?:www|m)\\.)?(?:${HOSTS})/(?:(?:[a-z]{2}/)?video/(\\d+)(?:/([a-z0-9\\-]+))?|embed/(\\d+))(?:/?)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PlayerConfigResponse {
  readonly title?: string;
  readonly files?: {
    readonly hq?: string;
    readonly lq?: string;
  };
}

function cleanTitle(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s*-\s*Free Porn Videos, Sex Movies\.\s*[a-z0-9.-]+$/i, "")
    .trim();
}

function normalizeUrl(url: string): string {
  return url.replace(/^https?:\/\/m\./i, "https://");
}

async function fetchVideoPage(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; html: string; finalUrl: string; videoId: string; urlSlug?: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const videoId = match[1] ?? match[3];
  const urlSlug = match[2];
  const resp = await ctx.http.fetch(normalizeUrl(url));
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /class=["']notifications__item notifications__item-error["']/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`proporn returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || normalizeUrl(url),
    videoId,
    urlSlug,
  };
}

function extractPageTitle(
  ctx: HostContext,
  html: string,
  videoId: string,
  urlSlug?: string,
): string {
  if (urlSlug) {
    return urlSlug.replace(/-/g, " ").trim();
  }
  const titleTag = ctx.html.select(html, "title")[0]?.text.trim();
  if (titleTag) {
    const cleaned = cleanTitle(titleTag);
    if (cleaned) {
      return cleaned;
    }
  }
  return videoId;
}

export default defineHosterPlugin({
  manifest: {
    id: "proporn",
    name: "ProPorn Family",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const title = extractPageTitle(ctx, page.html, page.videoId, page.urlSlug);
    return {
      state: "online",
      filename: `${title}.mp4`,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchVideoPage(ctx, url);
    if (!page.found) {
      throw new Error("video not found");
    }

    const configUrl = /(?:config_url|configUrl)\s*:\s*['"]([^'"]+)['"]/i.exec(page.html)?.[1];
    if (!configUrl && page.html.includes(`/video/download/${page.videoId}`)) {
      const direct = resolveRelativeUrl(page.finalUrl, `/video/download/save/${page.videoId}`);
      if (!direct) {
        throw new Error("invalid download url");
      }
      const title = extractPageTitle(ctx, page.html, page.videoId, page.urlSlug);
      return {
        url: direct,
        filename: `${title}.mp4`,
        headers: { Referer: page.finalUrl },
      };
    }

    const vid = /"vid"\s*:\s*"?([A-Za-z0-9_-]+)"?/i.exec(page.html)?.[1] ?? page.videoId;
    const embed = /\bembed\s*:\s*(\d+)/i.exec(page.html)?.[1] ?? "0";
    const baseConfig = resolveRelativeUrl(page.finalUrl, configUrl || "/player_config_json/");
    if (!baseConfig) {
      throw new Error("invalid player config url");
    }
    const cfgUrl = `${baseConfig}?vid=${encodeURIComponent(vid)}&aid=&domain_id=&embed=${encodeURIComponent(embed)}&ref=&check_speed=0`;
    const cfgResp = await ctx.http.fetch(cfgUrl, {
      headers: {
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        Referer: page.finalUrl,
      },
    });
    if (isChallenge(cfgResp)) {
      throw blockedError();
    }
    if (cfgResp.status < 200 || cfgResp.status >= 300) {
      throw new Error(`player config returned HTTP ${cfgResp.status}`);
    }

    const data = parseJsonObject<PlayerConfigResponse>(cfgResp.text, "player config");
    const streamUrl = data.files?.hq?.trim() || data.files?.lq?.trim();
    if (!streamUrl) {
      throw new Error("video stream url not found");
    }
    const resolvedStream = resolveRelativeUrl(page.finalUrl, decodeHtmlEntities(streamUrl));
    if (!resolvedStream) {
      throw new Error("invalid video stream url");
    }
    const title = data.title?.trim()
      ? cleanTitle(data.title)
      : extractPageTitle(ctx, page.html, page.videoId, page.urlSlug);
    return {
      url: resolvedStream,
      filename: `${title || page.videoId}.mp4`,
      headers: { Referer: page.finalUrl },
    };
  },
});
