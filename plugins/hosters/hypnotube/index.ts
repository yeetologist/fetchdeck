import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(hypnotube\\.com|shesfreaky\\.com)/(video/([a-z0-9\\-]*)-(\\d+)\\.html|embed/(\\d+))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface AgeGateResponse {
  readonly blocked?: boolean;
  readonly redirect?: string;
}

async function fetchWithAgeGate(ctx: HostContext, url: string) {
  let resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (/\/age-gate/i.test(resp.finalUrl)) {
    const gateResp = await ctx.http.fetch(resp.finalUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeZone: "UTC", languages: ["en-US", "en"] }),
    });
    if (isChallenge(gateResp)) {
      throw blockedError();
    }
    const data = parseJsonObject<AgeGateResponse>(gateResp.text, "hypnotube age-gate");
    if (data.blocked || !data.redirect) {
      throw blockedError("age gate blocked");
    }
    resp = await ctx.http.fetch(data.redirect);
    if (isChallenge(resp)) {
      throw blockedError();
    }
  }
  if (/\/blocked/i.test(resp.finalUrl)) {
    throw blockedError("region blocked");
  }
  return resp;
}

async function fetchHypnotube(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; videoUrl: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const host = match[1].toLowerCase();
  const slug = match[3] ?? "";
  const videoId = match[4] ?? match[5];
  const targetUrl = match[5] ? `https://${host}/video/-${videoId}.html` : url;

  const resp = await fetchWithAgeGate(ctx, targetUrl);
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hypnotube returned HTTP ${resp.status}`);
  }
  if (/We're sorry, You must be friends with/i.test(resp.text)) {
    throw new Error("hypnotube video requires account access");
  }

  let bestUrl: string | null = null;
  let bestRes = -1;
  for (const el of ctx.html.select(resp.text, 'source[src][type*="video/mp4"]')) {
    const src = el.attrs.src?.trim();
    if (!src || !/^https?:\/\//i.test(src)) {
      continue;
    }
    const resNum = Number.parseInt(el.attrs.sizes ?? "-1", 10);
    const res = Number.isFinite(resNum) ? resNum : -1;
    if (bestUrl === null || res > bestRes) {
      bestUrl = decodeHtmlEntities(src);
      bestRes = res;
    }
  }
  if (!bestUrl) {
    return { found: false };
  }

  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"][content]')[0]?.attrs
    .content;
  const fallback = slug ? slug.replace(/-/g, " ").trim() : videoId;
  const title = ogTitle ? decodeHtmlEntities(ogTitle).trim() : fallback;
  return {
    found: true,
    videoUrl: bestUrl,
    filename: `${title || videoId}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "hypnotube",
    name: "Hypnotube",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchHypnotube(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchHypnotube(ctx, url);
    if (!result.found) {
      throw new Error("video not found on hypnotube");
    }
    return {
      url: result.videoUrl,
      filename: result.filename,
    };
  },
});
