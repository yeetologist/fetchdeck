import { decodeHtmlEntities } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CLIP_URL_RE =
  /^https?:\/\/(?:www\.)?gaskrank\.tv\/tv\/[A-Za-z0-9\-_]+\/([A-Za-z0-9\-_]+)\.htm/i;
const JS_SOURCE_RE = /src:"(https?[^"<>]+)"[^<>]{0,80}?quality:\s*"([^"]+)"/gi;
const TAG_SOURCE_RE = /<source[^>]*src="(https?:\/\/[^"]*?\.mp4)"[^>]*>/gi;
const FALLBACK_RE = /"(https?:\/\/movies\.gaskrank\.tv\/[^"<>]+\.mp4)"/i;

interface Source {
  readonly url: string;
  readonly quality: string;
}

function qualityScore(token: string | undefined): number {
  const digits = /(\d{3,4})/.exec(token ?? "")?.[1];
  if (digits) {
    return Number(digits);
  }
  return (token ?? "").toLowerCase().includes("medium") ? 360 : 0;
}

function collectSources(html: string): Source[] {
  const sources: Source[] = [];
  for (const match of html.matchAll(JS_SOURCE_RE)) {
    sources.push({ url: match[1], quality: match[2] });
  }
  for (const match of html.matchAll(TAG_SOURCE_RE)) {
    const tag = match[0];
    const quality = /(?:label|res)\s*=\s*"?([^"\s>]+)/i.exec(tag)?.[1] ?? "res";
    sources.push({ url: match[1], quality });
  }
  return sources;
}

function bestSource(html: string): string | null {
  const sources = collectSources(html).filter((source) => source.url.length > 0);
  if (sources.length > 0) {
    return sources.sort(
      (left, right) => qualityScore(right.quality) - qualityScore(left.quality),
    )[0].url;
  }
  const fallback = FALLBACK_RE.exec(html)?.[1];
  return fallback ? decodeHtmlEntities(fallback) : null;
}

interface Page {
  readonly found: boolean;
  readonly text: string;
  readonly finalUrl: string;
}

async function readPage(ctx: HostContext, url: string): Promise<Page> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false, text: "", finalUrl: resp.finalUrl };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gaskrank page returned HTTP ${resp.status}`);
  }
  if (resp.finalUrl.includes("/404.php")) {
    return { found: false, text: "", finalUrl: resp.finalUrl };
  }
  return { found: true, text: resp.text, finalUrl: resp.finalUrl };
}

function clipTitle(url: string): string {
  const slug = /([^/]+)\.htm/i.exec(url)?.[1] ?? "clip";
  return slug.replace(/-/g, " ");
}

export default defineHosterPlugin({
  manifest: {
    id: "gaskrank-tv",
    name: "Gaskrank.tv",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?gaskrank\\.tv/tv/[A-Za-z0-9\\-_]+/[A-Za-z0-9\\-_]+\\.htm"],
  },

  canHandle(url: string): boolean {
    return CLIP_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await readPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: safeName(clipTitle(url), "clip", ".mp4") };
  },

  async resolveDownload(ctx, url) {
    const page = await readPage(ctx, url);
    if (!page.found) {
      throw new Error("gaskrank clip not found");
    }
    const source = bestSource(page.text);
    if (!source) {
      throw new Error("gaskrank clip has no mp4 source");
    }
    // shortcut: no HEAD size check; the core measures the file while downloading.
    return { url: source, filename: safeName(clipTitle(url), "clip", ".mp4") };
  },
});
