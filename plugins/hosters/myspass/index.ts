import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?myspass\\.de/(?:player\\?video=(\\d+)|player/.*?([a-z0-9-]+)/(\\d+)(?:\\?|$))";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://cms-myspass.vanilla-ott.com/api/videos/";

interface Attr {
  readonly title?: string;
  readonly unique_name?: string;
  readonly video_url?: string;
  readonly format?: { data?: { attributes?: { name?: string } } };
}

type Info =
  | { readonly found: false }
  | { readonly found: true; readonly filename: string; readonly media?: string };

/** Bearer token and CDN origin live in the player page's JS bundles. */
async function playerSecrets(
  ctx: HostContext,
  pageUrl: string,
): Promise<{ token: string; cdn?: string }> {
  const page = await ctx.http.fetch(pageUrl);
  if (isChallenge(page)) {
    throw blockedError();
  }
  const scripts = new Set([...page.text.matchAll(/"([^"]+[0-9a-f]+\.js)/g)].map((m) => m[1]));
  let token: string | undefined;
  let cdn: string | undefined;
  for (const src of scripts) {
    const jsUrl = resolveRelativeUrl(page.finalUrl || pageUrl, src);
    if (!jsUrl) {
      continue;
    }
    const js = (await ctx.http.fetch(jsUrl)).text;
    token ??= /Bearer ([a-f0-9]{256})/.exec(js)?.[1];
    cdn ??= /uri:\s*`(https?:\/\/[^/,]*?)\$/.exec(js)?.[1];
    if (token && cdn) {
      break;
    }
  }
  if (!token) {
    throw new Error("myspass api token not found");
  }
  return { token, cdn };
}

async function info(ctx: HostContext, url: string): Promise<Info> {
  const m = URL_RE.exec(url);
  const fid = m?.[3] ?? m?.[1];
  if (!fid) {
    throw new Error("invalid myspass url");
  }
  const pageUrl = m?.[3] ? url : `https://www.myspass.de/player/video/${fid}`;
  const { token, cdn } = await playerSecrets(ctx, pageUrl);
  const resp = await ctx.http.fetch(
    `${API}${fid}?populate[season][fields]=name&populate[format][fields]=name&`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (resp.status === 404) {
    return { found: false };
  }
  const data = parseJsonObject<{ error?: unknown; data?: { attributes?: Attr } }>(
    resp.text,
    "myspass video",
  );
  const attr = data.data?.attributes;
  if (data.error || !attr?.title) {
    return { found: false };
  }
  const title = attr.title.replace(/\(Folge \d+\)/, "");
  const format = attr.format?.data?.attributes?.name ?? "";
  let name = format;
  if (attr.unique_name) {
    const season = /Staffel (\d+)/i.exec(attr.unique_name)?.[1];
    const episode = /Folge (\d+)/i.exec(attr.unique_name)?.[1];
    if (season && episode) {
      name += ` - S${season.padStart(2, "0")}E${episode.padStart(2, "0")}`;
    }
    if (!format.includes(title)) {
      name += ` - ${title}`;
    }
  }
  const v = attr.video_url;
  const media = v?.startsWith("http") ? v : v?.startsWith("/") && cdn ? `${cdn}${v}` : undefined;
  return { found: true, filename: `${decodeHtmlEntities(name.trim())}.mp4`, media };
}

export default defineHosterPlugin({
  manifest: {
    id: "myspass",
    name: "MySpass",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    return r.found ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("video not found");
    }
    if (!r.media) {
      throw new Error("myspass video url or cdn missing");
    }
    return { url: r.media, filename: r.filename };
  },
});
