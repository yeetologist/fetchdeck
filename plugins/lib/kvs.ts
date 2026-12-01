import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HosterPlugin,
  isChallenge,
} from "../sdk/index.ts";
import { buildSiteMap, decodeHtmlEntities, hostAlternation, type SiteEntry } from "./common.ts";

export interface KvsSite extends SiteEntry {
  readonly name?: string;
}

export const KVS_SITES: readonly KvsSite[] = [
  { host: "alotporn.com" },
  { host: "faapy.com" },
  { host: "freepornvideos.xxx" },
  { host: "katestube.com" },
  { host: "pervclips.com" },
  { host: "porn00.org" },
  { host: "pornalin.com" },
  {
    host: "privaterecords.life",
    aliases: ["private-records.com", "privat-zapisi.biz", "webcamvau.com"],
  },
  { host: "sexcams-24.com", aliases: ["webcamsbabe.com"] },
  { host: "x-video.tube" },
  { host: "x-x-x.tube" },
  { host: "xerotica.com" },
  { host: "xgroovy.com" },
  { host: "xmegadrive.com" },
  { host: "xozilla.com", aliases: ["xozilla.xxx"] },
  { host: "xxbrits.com" },
];

const NON_VIDEO_SEGMENTS = new Set([
  "categories",
  "category",
  "latest-updates",
  "most-popular",
  "top-rated",
  "search",
  "tags",
  "tag",
  "models",
  "channels",
  "playlists",
  "page",
]);

const KVS_URL_RE =
  /^https?:\/\/(?:www\.)?([^/?#]+)\/(?:(?:tube\/)?(videos?)\/([^/?#]+)(?:\/([^/?#]+))?|(embed)\/(\d+))\/?(?:[?#].*)?$/i;

// Turns a "function/0/" KVS url into the real one: the license code shuffles the 32-char hash.
export function kvsRealUrl(raw: string, license: string): string {
  if (!raw.startsWith("function/0/")) {
    return raw;
  }
  const lic = license.replace("$", "");
  const digits = [...lic].map(Number);
  const mod = lic.replace(/0/g, "1");
  const center = Math.floor(mod.length / 2);
  const diff = 4 * Math.abs(Number(mod.slice(0, center + 1)) - Number(mod.slice(center)));
  const token: number[] = [];
  [...String(diff).slice(0, center + 1)].forEach((c, i) => {
    for (let o = 0; o < 4; o++) {
      token.push((digits[i + o] + Number(c)) % 10);
    }
  });
  const url = raw.slice("function/0/".length);
  const q = url.indexOf("?");
  const parts = (q < 0 ? url : url.slice(0, q)).split("/");
  const hash = parts[5].slice(0, 32);
  const order = [...Array(32).keys()];
  let acc = 0;
  for (let src = 31; src >= 0; src--) {
    acc += token[src];
    const dest = (src + acc) % 32;
    [order[src], order[dest]] = [order[dest], order[src]];
  }
  parts[5] = order.map((i) => hash[i]).join("") + parts[5].slice(32);
  return parts.join("/") + (q < 0 ? "" : url.slice(q));
}

export function buildKvsUrlPatterns(sites: readonly KvsSite[]): readonly string[] {
  return [
    `^https?://(?:www\\.)?(?:${hostAlternation(sites)})/(?:(?:tube/)?videos?/[^/?#]+(?:/[^/?#]+)?|embed/\\d+)/?(?:[?#].*)?$`,
  ];
}

function parseKvsUrl(
  siteMap: ReadonlyMap<string, KvsSite>,
  url: string,
): { site: KvsSite; pageUrl: string; fallbackId: string } | null {
  const match = KVS_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const site = siteMap.get(match[1].toLowerCase());
  if (!site) {
    return null;
  }
  if (match[5]?.toLowerCase() === "embed" && match[6]) {
    return {
      site,
      pageUrl: `https://${site.host}/embed/${match[6]}`,
      fallbackId: match[6],
    };
  }
  const seg1 = match[3] ?? "";
  if (!seg1 || NON_VIDEO_SEGMENTS.has(seg1.toLowerCase())) {
    return null;
  }
  const isNumericId = /^\d+$/.test(seg1);
  const isSlug = seg1.includes("-") && seg1.length >= 5;
  if (!isNumericId && !isSlug) {
    return null;
  }
  return {
    site,
    pageUrl: url.replace(/^http:\/\//i, "https://"),
    fallbackId: seg1,
  };
}

function extractFlashvarMedia(html: string): string | null {
  const license = /license_code:\s*'([^']+)'/.exec(html)?.[1];
  for (const key of ["video_alt_url2", "video_alt_url", "video_url"] as const) {
    const raw = new RegExp(`${key}:\\s*'([^']+)'`).exec(html)?.[1];
    if (!raw) {
      continue;
    }
    const decoded = decodeHtmlEntities(raw).trim();
    if (decoded.startsWith("function/0/")) {
      if (license) {
        const unshuffled = kvsRealUrl(decoded, license);
        if (/^https?:\/\//i.test(unshuffled)) {
          return unshuffled;
        }
      }
    } else if (/^https?:\/\//i.test(decoded)) {
      return decoded;
    }
  }
  return null;
}

function extractSourceTagMedia(ctx: HostContext, html: string): string | null {
  let bestUrl: string | null = null;
  let bestScore = -1;
  for (const el of ctx.html.select(html, "source[src]")) {
    const src = el.attrs.src?.trim();
    if (!src || !/^https?:\/\//i.test(src) || /\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(src)) {
      continue;
    }
    const resStr = el.attrs.title ?? el.attrs.label ?? "";
    const resNum = Number.parseInt(/(\d+)/.exec(resStr)?.[1] ?? "", 10);
    const score = Number.isFinite(resNum) ? resNum : 0;
    if (!bestUrl || score > bestScore) {
      bestScore = score;
      bestUrl = decodeHtmlEntities(src);
    }
  }
  return bestUrl;
}

function extractFilename(ctx: HostContext, html: string, fallback: string): string {
  const varTitle = /video_title:\s*'([^']*)'/.exec(html)?.[1];
  const h2Title = ctx.html.select(html, "h2.title")[0]?.text.trim();
  const h1 = ctx.html.select(html, "h1")[0]?.text.trim();
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const docTitle = ctx.html.select(html, "title")[0]?.text.trim();
  const raw = varTitle || h2Title || h1 || ogTitle || docTitle || fallback;
  const clean = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim() || fallback;
  return /\.(?:mp4|mkv|webm)$/i.test(clean) ? clean : `${clean}.mp4`;
}

export interface KvsPluginOptions {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly sites: readonly KvsSite[];
}

export function createKvsHoster(options: KvsPluginOptions): HosterPlugin {
  const siteMap = buildSiteMap(options.sites);
  const urlPatterns = buildKvsUrlPatterns(options.sites);

  async function fetchMedia(
    ctx: HostContext,
    url: string,
  ): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
    const parsed = parseKvsUrl(siteMap, url);
    if (!parsed) {
      return { found: false };
    }
    const resp = await ctx.http.fetch(parsed.pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /(?:video not found|video has been removed|this video was deleted|the video has been deleted)/i.test(
        resp.text,
      )
    ) {
      return { found: false };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`${options.id} returned HTTP ${resp.status}`);
    }

    const mediaUrl = extractFlashvarMedia(resp.text) ?? extractSourceTagMedia(ctx, resp.text);
    if (!mediaUrl) {
      return { found: false };
    }

    return {
      found: true,
      mediaUrl,
      filename: extractFilename(ctx, resp.text, parsed.fallbackId),
      page: resp.finalUrl || parsed.pageUrl,
    };
  }

  return defineHosterPlugin({
    manifest: {
      id: options.id,
      name: options.name,
      version: options.version,
      kind: "hoster",
      urlPatterns,
    },

    canHandle(url: string): boolean {
      return parseKvsUrl(siteMap, url) !== null;
    },

    async checkOnline(ctx, url) {
      const info = await fetchMedia(ctx, url);
      return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
    },

    async resolveDownload(ctx, url) {
      const info = await fetchMedia(ctx, url);
      if (!info.found) {
        throw new Error(`video not found on ${options.id}`);
      }
      return {
        url: info.mediaUrl,
        filename: info.filename,
        headers: { Referer: info.page },
      };
    },
  });
}
