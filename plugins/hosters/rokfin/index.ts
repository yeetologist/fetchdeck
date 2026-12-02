import { parseJsonObject } from "../../lib/common.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?rokfin\\.com/(post|stream)/(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://prod-api-v2.production.rokfin.com/api/v2/public";

interface Post {
  readonly premiumPlan?: unknown;
  readonly premium?: unknown;
  readonly title?: string;
  readonly vodUrl?: string;
  readonly content?: { contentType?: string; contentTitle?: string; contentUrl?: string };
}

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly title: string;
      readonly media?: string;
      readonly premium: boolean;
    };

async function info(ctx: HostContext, url: string): Promise<Info> {
  const m = URL_RE.exec(url);
  if (!m) {
    throw new Error("invalid rokfin url");
  }
  const kind = m[1].toLowerCase();
  const resp = await ctx.http.fetch(`${API}/${kind}/${m[2]}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  const p = parseJsonObject<Post>(resp.text, "rokfin api");
  const flag = String(kind === "post" ? p.premiumPlan : p.premium);
  const premium = flag === "true" || flag === "1";
  if (kind === "post") {
    const type = p.content?.contentType?.toLowerCase();
    const title = p.content?.contentTitle;
    if (!title || (type !== "video" && type !== "audio")) {
      return { found: false };
    }
    return { found: true, title, premium, media: p.content?.contentUrl };
  }
  return p.title ? { found: true, title: p.title, premium, media: p.vodUrl } : { found: false };
}

export default defineHosterPlugin({
  manifest: {
    id: "rokfin",
    name: "Rokfin",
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
    return r.found ? { state: "online", filename: `${r.title}.mp4` } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("rokfin item not found or not a video");
    }
    if (r.premium) {
      throw accountError("invalid", "premium content requires a subscription");
    }
    if (!r.media || r.media.toLowerCase() === "fake.m3u8") {
      throw new Error("rokfin item has no media url");
    }
    // Non-mp4 URLs are HLS masters; the core picks the best variant.
    const hls = !r.media.toLowerCase().includes(".mp4");
    return { url: r.media, filename: `${r.title}.mp4`, hls };
  },
});
