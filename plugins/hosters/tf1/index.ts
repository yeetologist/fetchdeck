import { decodeHtmlEntities } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?tf1\\.fr/.+/videos/[A-Za-z0-9\\-_]+\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const WEBHTML = "https://www.tf1.fr/get/webhtml";
const GRAPHQL =
  "https://www.tf1.fr/graphql/web?id=cb31e88def68451cba035272e5d7f987cbff7d273fb6132d6d662cf684f8de53";

interface Page {
  readonly found: boolean;
  readonly title: string;
  readonly videoId: string;
}

interface WebHtml {
  readonly hls?: string;
}

function pageTitle(html: string): string | undefined {
  const raw =
    /<meta[^>]+name=["']name["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ??
    /'premium:([^<>"']*)'/.exec(html)?.[1] ??
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ??
    /<title[^>]*>\s*(.*?)\s*(?:\|\s*TF1\s*)?<\/title>/i.exec(html)?.[1];
  const title = raw ? decodeHtmlEntities(raw).trim() : "";
  // The premium teaser leaves a dangling separator in some pages.
  return title.replace(/\s+-\s*$/, "") || undefined;
}

function pageVideoId(html: string): string | undefined {
  return (
    /data-watid=["'](\d+)["']/i.exec(html)?.[1] ??
    /<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]*content=["'][^"']*?(\d{6,8})["']/i.exec(
      html,
    )?.[1] ??
    /xtpage\s*=\s*"[^;]*?video-(\d{6,8})"/i.exec(html)?.[1] ??
    /replay_(\d{6,8})/.exec(html)?.[1]
  );
}

async function info(ctx: HostContext, url: string): Promise<Page> {
  if (!URL_RE.test(url)) {
    throw new Error("invalid tf1 url");
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false, title: "", videoId: "" };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`tf1 returned HTTP ${resp.status}`);
  }
  // Episodes that expired redirect to the series overview, which is not downloadable.
  if (!URL_RE.test(resp.finalUrl)) {
    return { found: false, title: "", videoId: "" };
  }
  const title = pageTitle(resp.text);
  if (!title) {
    return { found: false, title: "", videoId: "" };
  }
  let videoId = pageVideoId(resp.text);
  if (!videoId) {
    videoId = await graphqlVideoId(ctx, url);
  }
  if (!videoId) {
    throw new Error("tf1 page has no video id");
  }
  return { found: true, title, videoId };
}

async function graphqlVideoId(ctx: HostContext, url: string): Promise<string | undefined> {
  const slug = /\/videos\/([^/]+)\.html/i.exec(url)?.[1];
  const programSlug = /.*\/([^/]+)\/videos\//i.exec(url)?.[1];
  if (!slug) {
    return undefined;
  }
  const variables = encodeURIComponent(JSON.stringify({ slug, programSlug }));
  const resp = await ctx.http.fetch(`${GRAPHQL}&variables=${variables}`);
  if (resp.status < 200 || resp.status >= 300) {
    return undefined;
  }
  return /"streamId"\s*:\s*"(\d{6,8})/.exec(resp.text)?.[1];
}

export default defineHosterPlugin({
  manifest: {
    id: "tf1",
    name: "TF1",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await info(ctx, url);
    return page.found
      ? { state: "online", filename: safeName(page.title, page.videoId, ".mp4") }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const page = await info(ctx, url);
    if (!page.found) {
      throw new Error("tf1 video not found");
    }
    const resp = await ctx.http.fetch(`${WEBHTML}/${page.videoId}`);
    if (resp.status === 404) {
      throw new Error("tf1 video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`tf1 webhtml returned HTTP ${resp.status}`);
    }
    let hls: string | undefined;
    try {
      const parsed: unknown = JSON.parse(resp.text);
      if (parsed !== null && typeof parsed === "object") {
        hls = (parsed as WebHtml).hls;
      }
    } catch {
      // The page returns HTML on errors; treated as unsupported below.
    }
    if (!hls) {
      // The remaining endpoint only serves DASH with split audio/video.
      throw new Error("unsupported streaming type MPD with split video audio");
    }
    if (/\.f4m?$/i.test(hls)) {
      throw new Error("HDS streams are not supported");
    }
    const filename = safeName(page.title, page.videoId, ".mp4");
    return { url: hls, filename, hls: !/\.m3u8(?:$|\?)/i.test(hls) };
  },
});
