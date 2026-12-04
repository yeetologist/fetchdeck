import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:[a-z0-9]+\\.)?rtl\\.de/[a-z0-9\\-/]+\\.html(?:[/?#].*)?$",
  "^https?://(?:www\\.)?(?:vox|frauenzimmer|vip|wetter|kochbar)\\.de/[a-z0-9\\-/]+\\.html(?:[/?#].*)?$",
  "^https?://(?:www\\.)?sport\\.de/.+(?:[/?#].*)?$",
];
const URL_REGEXES = URL_PATTERNS.map((p) => new RegExp(p, "i"));

interface RtlVideoInfo {
  readonly downloadUrl: string;
  readonly filename: string;
}

function extractJsonString(source: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "i");
  const match = re.exec(source);
  if (!match) {
    return undefined;
  }
  const value = match[1].replace(/\\\//g, "/").trim();
  if (!value || value.toLowerCase() === "null") {
    return undefined;
  }
  return decodeHtmlEntities(value);
}

function fallbackTitleFromUrl(url: string): string {
  const match = /^https?:\/\/[^/]+\.de\/(.+)$/i.exec(url);
  const raw = (match?.[1] ?? "video").replace(/^cms\//i, "").replace(/\.html$/i, "");
  return raw.replace(/\//g, "_").trim() || "video";
}

function ensureExt(name: string, downloadUrl: string): string {
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(downloadUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".mp4";
  return name.toLowerCase().endsWith(ext) ? name : `${name}${ext}`;
}

async function fetchRtlVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; info: RtlVideoInfo }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rtlcms returned HTTP ${resp.status}`);
  }

  let jsonBlob =
    /data-player-layer-cfg='([^']+)'/i.exec(resp.text)?.[1] ??
    /var\s+videoinfo\s*=\s*(\{[^}]+\})/i.exec(resp.text)?.[1] ??
    /"videoinfo"\s*:\s*(\{[^}]+\})/i.exec(resp.text)?.[1];

  if (!jsonBlob) {
    const cfgMatch = /onclick="Playerlayer\.open\(\{([^<>"]+?)\}/i.exec(resp.text);
    if (!cfgMatch) {
      return { found: false };
    }
    const hostMatch = /^https?:\/\/(?:www\.)?([^/]+)/i.exec(url);
    const host = hostMatch?.[1] ?? "rtl.de";
    const segments: string[] = [];
    const pairRe = /([a-z0-9]+)\s*:\s*'?([a-z0-9:]+)'?/gi;
    let pair = pairRe.exec(cfgMatch[1]);
    while (pair !== null) {
      segments.push(`${pair[1]}/${pair[2]}`);
      pair = pairRe.exec(cfgMatch[1]);
    }
    const playerUrl = `https://www.${host}/video/playerlayer/show/format/html/${segments.join("/")}`;
    const playerResp = await ctx.http.fetch(playerUrl, {
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    if (isChallenge(playerResp)) {
      throw blockedError();
    }
    if (playerResp.status < 200 || playerResp.status >= 300) {
      return { found: false };
    }
    jsonBlob = playerResp.text;
  }

  const downloadUrl = extractJsonString(jsonBlob, "mp4url");
  if (!downloadUrl) {
    return { found: false };
  }

  const h1 = extractJsonString(jsonBlob, "headline1");
  const h2 = extractJsonString(jsonBlob, "headline2");
  const baseTitle = h1 && h2 ? `${h1} - ${h2}` : (h2 ?? h1 ?? fallbackTitleFromUrl(url));
  const filename = ensureExt(baseTitle, downloadUrl);

  return {
    found: true,
    info: { downloadUrl, filename },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "rtlcms",
    name: "RTL CMS",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return URL_REGEXES.some((re) => re.test(url));
  },

  async checkOnline(ctx, url) {
    const result = await fetchRtlVideo(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.info.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchRtlVideo(ctx, url);
    if (!result.found) {
      throw new Error("video not found on rtlcms");
    }
    return {
      url: result.info.downloadUrl,
      filename: result.info.filename,
    };
  },
});
