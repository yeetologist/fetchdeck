import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?homemoviestube\\.com/videos/(\\d+)/([a-z0-9\\-]+)\\.html(?:[/?#].*)?$",
  "^https?://(?:www\\.|en\\.)?luxuretv\\.com/videos/([a-z0-9\\-]+)-(\\d+)\\.html(?:[/?#].*)?$",
];
const HMT_RE = new RegExp(URL_PATTERNS[0], "i");
const LUX_RE = new RegExp(URL_PATTERNS[1], "i");

function parseUrl(url: string): { host: string; slug: string } | null {
  const m1 = HMT_RE.exec(url);
  if (m1) {
    return { host: "homemoviestube.com", slug: m1[2] };
  }
  const m2 = LUX_RE.exec(url);
  if (m2) {
    return { host: "luxuretv.com", slug: m2[1] };
  }
  return null;
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; streamUrl: string; filename: string; finalUrl: string }
> {
  const parsed = parseUrl(url);
  if (!parsed) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || url;
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    finalUrl.endsWith("/404.php") ||
    !finalUrl.toLowerCase().includes(`${parsed.host}/`)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`homemoviestube returned HTTP ${resp.status}`);
  }

  let streamUrl: string | null = null;
  const flashvars =
    /"flashvars"\s*,\s*"([^<>"]*)"/i.exec(resp.text)?.[1] ??
    /flashvars\s*=\s*"([^<>"]+)"/i.exec(resp.text)?.[1];
  if (flashvars) {
    const cfgMatch = /(https?:\/\/(?:www\.)?[^/]+\/playerConfig\.php[^<>"/&]+)/i.exec(
      flashvars,
    )?.[1];
    if (cfgMatch) {
      const cfgResp = await ctx.http.fetch(decodeHtmlEntities(cfgMatch), {
        headers: { Referer: finalUrl },
      });
      if (isChallenge(cfgResp)) {
        throw blockedError();
      }
      if (cfgResp.status >= 200 && cfgResp.status < 300) {
        const flvMask = /flvMask:([^|;%]+)/i.exec(cfgResp.text)?.[1];
        if (flvMask) {
          streamUrl = decodeHtmlEntities(flvMask.trim());
        }
      }
    }
  }
  if (!streamUrl) {
    const src = ctx.html.select(resp.text, "source[src]")[0]?.attrs.src?.trim();
    if (src) {
      streamUrl = resolveRelativeUrl(finalUrl, decodeHtmlEntities(src));
    }
  }
  if (!streamUrl) {
    return { found: false };
  }

  const hostPrefix = parsed.host.split(".")[0];
  const rawTitle =
    ctx.html.select(resp.text, "title")[0]?.text.trim() ?? parsed.slug.replace(/-/g, " ");
  const cleanedTitle = decodeHtmlEntities(rawTitle)
    .replace(
      new RegExp(`\\s*(?:-|at)\\s*(?:${parsed.host.replace(/\./g, "\\.")}|${hostPrefix})$`, "i"),
      "",
    )
    .trim();
  const title = cleanedTitle || parsed.slug.replace(/-/g, " ").trim();
  return {
    found: true,
    streamUrl,
    filename: `${title}.mp4`,
    finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "homemoviestube",
    name: "HomeMoviesTube",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return HMT_RE.test(url) || LUX_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on homemoviestube");
    }
    return {
      url: info.streamUrl,
      filename: info.filename,
      headers: { Referer: info.finalUrl },
    };
  },
});
