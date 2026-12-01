import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HosterPlugin,
  isChallenge,
} from "../sdk/index.ts";
import {
  buildSiteMap,
  decodeHtmlEntities,
  hostAlternation,
  resolveRelativeUrl,
  type SiteEntry,
} from "./common.ts";

export interface KvsSite extends SiteEntry {
  readonly name?: string;
  /** Extra path regex (after "host/"); capture group 1 is the video id. */
  readonly extraPath?: string;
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

// Sites that also exist on yt-dlp; served by the kvs-ytdlp hoster.
export const KVS_YTDLP_SITES: readonly KvsSite[] = [
  { host: "3movs.com" },
  { host: "adultdeepfakes.com" },
  { host: "ah-me.com" },
  { host: "alphaporno.com" },
  { host: "anyporn.com", extraPath: "(\\d+)/?" },
  { host: "anysex.com", extraPath: "(?:embed/)?(\\d+)/?" },
  { host: "bigwank.com" },
  { host: "bootyexpo.net" },
  { host: "bravoporn.com" },
  { host: "bravoteens.com" },
  { host: "bravotube.net" },
  { host: "camhub.cc", aliases: ["camhub.world", "camhub.one", "camhub.tv"] },
  { host: "camstreams.tv" },
  { host: "camwhoresbay.com" },
  { host: "camwhoreshd.com" },
  { host: "cartoontube.xxx", extraPath: "video(\\d+)/[a-z0-9-]+/?" },
  { host: "cloudbate.com" },
  { host: "cluset.com" },
  { host: "extreme.adult" },
  { host: "fapnado.xxx", aliases: ["fapnado.com"] },
  { host: "femefun.com" },
  { host: "fetishshrine.com" },
  { host: "footstockings.com" },
  { host: "fpo.xxx" },
  { host: "free4kporn.com" },
  { host: "fullhd.xxx", aliases: ["fullhd.to"] },
  { host: "fullpornxxx.net" },
  { host: "gayporntube.com", aliases: ["gayboystube.com"] },
  { host: "havefunporn.com" },
  { host: "hdtube.porn" },
  { host: "hellporno.com" },
  { host: "homo.xxx" },
  { host: "japan-whores.com" },
  { host: "javbangers.com" },
  { host: "justporn.com" },
  { host: "lesbian8.com" },
  { host: "maturetubehere.com" },
  { host: "megatube.xxx" },
  { host: "mylust.com" },
  { host: "needgayporn.com" },
  { host: "neporn.com" },
  { host: "nudez.com" },
  { host: "onlygayvideo.com" },
  { host: "pervertium.com" },
  { host: "porndd.com" },
  { host: "pornditt.com", aliases: ["v.pornditt.com"] },
  { host: "porndos.com" },
  { host: "porndr.com" },
  { host: "porngrey.net" },
  { host: "pornicom.com" },
  { host: "pornwex.tv" },
  { host: "pornwhite.com" },
  { host: "punishbang.com" },
  { host: "severeporn.com" },
  { host: "shameless.com" },
  { host: "shemale6.com" },
  { host: "sheshaft.com" },
  { host: "sleazyneasy.com" },
  { host: "thepornbang.com" },
  { host: "urgayporn.com" },
  { host: "vikiporn.com" },
  { host: "vr.pornhat.com" },
  { host: "wankoz.com" },
  { host: "wowxxx.to", aliases: ["wow.xxx"] },
  { host: "x-fetish.tube" },
  { host: "x-tg.tube" },
  { host: "xhand.com" },
  { host: "xhand.net" },
  { host: "xxxshake.com" },
  { host: "xxxymovies.com" },
  { host: "yeswegays.com" },
  { host: "zbporn.com" },
  { host: "fapnow.xxx" },
  { host: "fyxxr.to", aliases: ["fyxstream.cc", "fyxporn.co"] },
  { host: "kvs-demo.com" },
  { host: "milffox.com", extraPath: "porn-movies/([A-Za-z0-9-]+)/?" },
  { host: "mypornhere.com" },
  { host: "nudeyoga.net", extraPath: "([a-z0-9]+-[a-z0-9-]+)/?" },
  { host: "nudogram.com" },
  { host: "ok.xxx" },
  { host: "perfectgirls.xxx", aliases: ["perfectgirls.net", "perfektdamen.co"] },
  { host: "pornbimbo.com" },
  { host: "porngem.com" },
  { host: "porngo.com" },
  { host: "pornhat.com" },
  { host: "pornid.xxx", extraPath: "([a-z0-9]+-[a-z0-9-]+)\\.html" },
  { host: "porntn.com" },
  { host: "porntrex.com" },
  { host: "rule34gen.com" },
  { host: "rule34video.com", aliases: ["rule34video.party"] },
  { host: "sex3.com" },
  { host: "sexvid.xxx", extraPath: "([a-z0-9]+-[a-z0-9-]+)\\.html" },
  { host: "shooshtime.com" },
  { host: "sunporno.com", extraPath: "v/(\\d+)/[a-z0-9-]+/?" },
  { host: "tabootube.xxx" },
  { host: "theclassicporn.com" },
  // shortcut: theyarehuge's 720p "?download=true" link is not preferred, add it if streams cap lower.
  { host: "theyarehuge.com", aliases: ["tryboobs.com"], extraPath: "v/([^/?#]+)/?" },
  { host: "thothub.org", aliases: ["thothub.to"] },
  { host: "tubewolf.com", extraPath: "movies/([a-z0-9-]+)/?" },
  { host: "uiporn.com" },
  { host: "veryfreeporn.com" },
  { host: "videocelebs.net", extraPath: "([a-z0-9]+-[a-z0-9-]+)\\.html" },
  { host: "watcherotic.com" },
  { host: "watchporn.to" },
  { host: "whoreshub.com" },
  { host: "xbabe.com" },
  { host: "xcafe.com", extraPath: "(\\d+)/?" },
  { host: "xcum.com", extraPath: "v/(\\d+)/?" },
  { host: "xfreehd.com", aliases: ["beta.xfreehd.com"] },
  { host: "xtits.com", aliases: ["xtits.xxx"] },
  { host: "yogaporn.net", extraPath: "([a-z0-9]+-[a-z0-9-]+)/?" },
  { host: "yourlust.com" },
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
    ...sites
      .filter((s) => s.extraPath)
      .map((s) => `^https?://(?:www\\.)?(?:${hostAlternation([s])})/${s.extraPath}(?:[?#].*)?$`),
  ];
}

function parseExtraPath(
  siteMap: ReadonlyMap<string, KvsSite>,
  url: string,
): { site: KvsSite; pageUrl: string; fallbackId: string } | null {
  const m = /^https?:\/\/(?:www\.)?([^/?#]+)\/([^?#]*)/i.exec(url);
  const site = m ? siteMap.get(m[1].toLowerCase()) : undefined;
  const id = site?.extraPath
    ? new RegExp(`^${site.extraPath}$`, "i").exec(m?.[2] ?? "")?.[1]
    : null;
  if (!site || !id) {
    return null;
  }
  return { site, pageUrl: url.replace(/^http:\/\//i, "https://"), fallbackId: id };
}

function parseKvsUrl(
  siteMap: ReadonlyMap<string, KvsSite>,
  url: string,
): { site: KvsSite; pageUrl: string; fallbackId: string } | null {
  const extra = parseExtraPath(siteMap, url);
  if (extra) {
    return extra;
  }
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

// Height guess from a quality label or a media url ("720p", "_hq", "Low Quality").
function qualityScore(label: string, url: string): number {
  const n = /(\d{3,4})/.exec(label)?.[1] ?? /_(\d{3,4})p?\.mp4/i.exec(url)?.[1];
  if (n) {
    return Number(n);
  }
  if (/high|\bhd\b|_hd\.|_hq\./i.test(`${label} ${url}`)) {
    return 720;
  }
  return /low|_lq\./i.test(`${label} ${url}`) ? 240 : 0;
}

function extractFlashvarMedia(html: string): string | null {
  const license = /license_code:\s*'([^']+)'/.exec(html)?.[1];
  let best: string | null = null;
  let bestScore = -1;
  // Later keys win ties, keeping the old alt_url2 > alt_url > video_url preference.
  for (const key of [
    "video_url",
    "video_alt_url",
    "video_alt_url2",
    "video_alt_url3",
    "video_alt_url4",
  ]) {
    const raw = new RegExp(`\\b${key}\\s*[:=]\\s*["']([^"']+)["']`).exec(html)?.[1];
    if (!raw) {
      continue;
    }
    let decoded = decodeHtmlEntities(raw).trim();
    if (decoded.startsWith("function/0/")) {
      decoded = license ? kvsRealUrl(decoded, license) : "";
    }
    // Guests get a login/signup link in place of the HD rendition.
    if (!/^https?:\/\//i.test(decoded) || /[?&]login|signup\.php|login\.php/i.test(decoded)) {
      continue;
    }
    const label = new RegExp(`\\b${key}_text:\\s*'([^']*)'`).exec(html)?.[1] ?? "";
    const score = qualityScore(label, decoded);
    if (score >= bestScore) {
      best = decoded;
      bestScore = score;
    }
  }
  return best;
}

// `720 : 'https://.../get_file/...'` quality maps in inline player config.
function extractQualityMapMedia(html: string): string | null {
  let best: string | null = null;
  let bestScore = -1;
  for (const m of html.matchAll(/\b(\d{3,4})\s*:\s*'(https?:\/\/[^']+\/get_file\/[^']+)'/g)) {
    if (Number(m[1]) > bestScore) {
      bestScore = Number(m[1]);
      best = decodeHtmlEntities(m[2]);
    }
  }
  return best;
}

// Reverses the per-site "unfash" shuffle of the hash path segment.
export function kvsUnfurl(url: string, magic: string): string {
  const seg = /\/[0-9]+\/([^/]+)\//.exec(url)?.[1];
  if (!seg) {
    return url;
  }
  const chars = [...seg];
  for (let c = chars.length - 1; c >= 0; c--) {
    let b = c;
    for (let d = c; d < 32; d++) {
      b += Number(magic[d]);
    }
    b %= chars.length;
    [chars[c], chars[b]] = [chars[b], chars[c]];
  }
  return url.replace(seg, chars.join(""));
}

function extractUnfurlMedia(html: string): string | null {
  const magic = /var a = '(\d{32})'/.exec(html)?.[1] ?? /parseInt\("(\d{32})"/.exec(html)?.[1];
  if (!magic) {
    return null;
  }
  let best: string | null = null;
  let bestScore = -1;
  for (const m of html.matchAll(
    /unfurl\("(https?:\/\/[^"]+)"\)\);o\.setAttribute\("type","video\/mp4"\);o\.setAttribute\('title',"([^"]*)"\)/g,
  )) {
    const score = qualityScore(m[2], m[1]);
    if (score > bestScore) {
      bestScore = score;
      best = kvsUnfurl(m[1], magic);
    }
  }
  return best;
}

function extractSourceTagMedia(ctx: HostContext, html: string, page: string): string | null {
  let bestUrl: string | null = null;
  let bestScore = -1;
  for (const el of ctx.html.select(html, "source[src]")) {
    const raw = el.attrs.src?.trim();
    const src =
      raw?.startsWith("/") && !raw.startsWith("//") ? (resolveRelativeUrl(page, raw) ?? raw) : raw;
    if (!src || !/^https?:\/\//i.test(src) || /\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(src)) {
      continue;
    }
    const resStr = el.attrs.title ?? el.attrs.label ?? "";
    const score = qualityScore(resStr, src);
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
  readonly preferYtdlp?: boolean;
  /** Follow a self-hosted `/embed/<id>` iframe when the page itself has no media. */
  readonly followEmbed?: boolean;
}

function findMedia(ctx: HostContext, html: string, page: string): string | null {
  return (
    extractFlashvarMedia(html) ??
    extractUnfurlMedia(html) ??
    extractQualityMapMedia(html) ??
    extractSourceTagMedia(ctx, html, page)
  );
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

    if (
      /This video is a private video|You are not allowed to watch this video|Log in or sign up for free to access videos|Access to this content is limited to registered users only|This video belongs to a restricted category/i.test(
        resp.text,
      )
    ) {
      throw new Error(`private video on ${options.id}: account required`);
    }
    let mediaUrl = findMedia(ctx, resp.text, parsed.pageUrl);
    if (!mediaUrl && options.followEmbed) {
      const embed = /<iframe[^>]*src="(https?:\/\/[^"]+\/embed\/\d+)\/?"/i.exec(resp.text)?.[1];
      if (embed) {
        const inner = await ctx.http.fetch(embed, { headers: { Referer: parsed.pageUrl } });
        mediaUrl = inner.status === 200 ? findMedia(ctx, inner.text, embed) : null;
      }
    }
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
      ...(options.preferYtdlp ? { preferYtdlp: true } : {}),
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
