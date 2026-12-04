import { decodeHtmlEntities, headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sextvx\\.com/(?:(?:[a-z]{2}/)?video/(\\d+)/([a-z0-9-]+)|embed/(\\d+))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function probeVideo(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const fid = match[1] ?? match[3];
  const isEmbed = Boolean(match[3]);
  const pageUrl = isEmbed ? `https://www.sextvx.com/en/video/${fid}` : url;

  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /This video is no longer available/i.test(resp.text) ||
    /class=["']not-available["']/i.test(resp.text)
  ) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sextvx.com returned HTTP ${resp.status}`);
  }

  const rawTitle =
    /<h1>([^<>]*?)<\/h1>/i.exec(resp.text)?.[1] ??
    /class="block-title"[^>]*>[\s\S]*?<h\d+>([^<>]*?)<\/h\d+>/i.exec(resp.text)?.[1] ??
    /itemprop="name">([^<>"]*?)</i.exec(resp.text)?.[1] ??
    match[2]?.replace(/-/g, " ") ??
    fid;

  const cleanTitle = decodeHtmlEntities(rawTitle).trim();
  const filename = cleanTitle.toLowerCase().endsWith(".mp4") ? cleanTitle : `${cleanTitle}.mp4`;

  const sourceMatch = /<source[^<>']+src=(?:"|')([^'"]+)[^>]*video\/mp4/i.exec(resp.text)?.[1];
  if (!sourceMatch) {
    throw new Error("sextvx.com video source not found");
  }
  const sourceUrl = decodeHtmlEntities(sourceMatch);

  return {
    offline: false as const,
    sourceUrl,
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sextvx",
    name: "SexTVx",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      throw new Error("sextvx.com video not found");
    }

    const head = await ctx.http.fetch(probed.sourceUrl, { method: "HEAD" });
    if (isChallenge(head)) {
      throw blockedError();
    }
    let finalUrl = head.finalUrl;
    if (!finalUrl || finalUrl === probed.sourceUrl) {
      const getResp = await ctx.http.fetch(probed.sourceUrl);
      if (getResp.finalUrl && getResp.finalUrl !== probed.sourceUrl) {
        finalUrl = getResp.finalUrl;
      } else if (
        /^https?:\/\/\S+(?:[/?#].*)?$/i.test(getResp.text.trim()) &&
        getResp.text.trim().length <= 500
      ) {
        finalUrl = decodeHtmlEntities(getResp.text.trim());
      }
    }
    const ct = (headerValue(head.headers, "content-type") ?? "").toLowerCase();
    if (head.status >= 400 || (ct.includes("text/html") && finalUrl === probed.sourceUrl)) {
      throw new Error(`sextvx.com media URL unavailable (HTTP ${head.status})`);
    }

    return {
      url: finalUrl,
      filename: probed.filename,
    };
  },
});
