import { splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.)?n-tv\.de\/mediathek\/(?:videos|sendungen|magazine)\/([^/?#]+?\/[^/?#]+)\.html(?:[?#].*)?$/i;
const HLS_HOST = "http://video.n-tv.de";

/** Value of a JSON-ish `"key": "value"` pair as written into the page state. */
function stringValue(page: string, key: string): string | undefined {
  const match = new RegExp(`"?${key}"?\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(page);
  return match ? unescapeJson(match[1]) : undefined;
}

function unescapeJson(raw: string): string {
  return raw.replace(/\\(u[0-9a-f]{4}|.)/gi, (_match, seq: string) => {
    if (seq.length === 5) {
      const cp = Number.parseInt(seq.slice(1), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : seq;
    }
    return seq === "n" ? "\n" : seq;
  });
}

interface Stream {
  readonly url: string;
  readonly hls: boolean;
}

/** Best stream: progressive MP4 first, then the HLS master. */
function streamOf(page: string): Stream | null {
  const progressive = stringValue(page, "progressive") ?? stringValue(page, "web-prog");
  if (progressive) {
    // The core cannot use the site's recode filter, so ask the plain file.
    return { url: progressive.replace(/\?filter=.*$/, ""), hls: false };
  }
  const relative = /videoM3u8\s*:\s*"(\/apple\/[^"]+\.m3u8)"/.exec(page)?.[1];
  if (relative) {
    return { url: `${HLS_HOST}${relative}`, hls: false };
  }
  const master = stringValue(page, "web-hls");
  if (!master) {
    return null;
  }
  const path = splitOriginAndPath(master)?.path ?? master;
  return { url: master, hls: !/\.m3u8$/i.test(path) };
}

function isoDate(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10);
}

function publishedDate(page: string): string | undefined {
  const stamp = /publishedDateAsUnixTimeStamp\s*:\s*"?(\d+)"/.exec(page)?.[1];
  if (stamp) {
    return isoDate(Number.parseInt(stamp, 10));
  }
  return /"publishedAt"\s*:\s*"(\d{4}-\d{2}-\d{2})/.exec(page)?.[1];
}

function buildFilename(page: string, slug: string): string {
  const raw = stringValue(page, "headline")?.trim() ?? "";
  const title = (raw.length > 0 ? raw : slug).replace(/[\\/:*?"<>|]+/g, " ");
  const date = publishedDate(page);
  return `${date ? `${date}_` : ""}_n-tv_${title}.mp4`;
}

/** Some articles only redirect to a DRM-only platform. */
function isDrmOnly(page: string): boolean {
  return page.includes("sec-mediathek_sendungen_tvnow") && streamOf(page) === null;
}

type PageState = { readonly offline: true } | { readonly offline: false; readonly body: string };

async function fetchPage(ctx: HostContext, url: string): Promise<PageState> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`n-tv returned HTTP ${resp.status}`);
  }
  return { offline: false, body: resp.text };
}

export default defineHosterPlugin({
  manifest: {
    id: "ntv",
    name: "n-tv Mediathek",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?n-tv\\.de/mediathek/(?:videos|sendungen|magazine)/[^/?#]+/[^/?#]+\\.html(?:[?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const slug = VIDEO_URL_RE.exec(url)?.[1];
    if (!slug) {
      throw new Error("invalid n-tv mediathek url");
    }
    const page = await fetchPage(ctx, url);
    if (page.offline || isDrmOnly(page.body)) {
      return { state: "offline" };
    }
    return { state: "online", filename: buildFilename(page.body, slug) };
  },

  async resolveDownload(ctx, url) {
    const slug = VIDEO_URL_RE.exec(url)?.[1];
    if (!slug) {
      throw new Error("invalid n-tv mediathek url");
    }
    const page = await fetchPage(ctx, url);
    if (page.offline) {
      throw new Error("video not found");
    }
    if (isDrmOnly(page.body)) {
      throw new Error("video is DRM protected");
    }
    const stream = streamOf(page.body);
    if (!stream) {
      throw new Error("video not found");
    }
    return {
      url: stream.url,
      filename: buildFilename(page.body, slug),
      hls: stream.hls || undefined,
    };
  },
});
