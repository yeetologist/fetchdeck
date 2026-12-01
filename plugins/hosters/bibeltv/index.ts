import { decodeHtmlEntities } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?bibeltv\\.de/mediathek/videos/(?:crn/\\d+|[a-z0-9\\-]+-\\d+|\\d+-[a-z0-9\\-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NEXT_DATA_RE = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;
const OG_TITLE_RE = /<meta[^>]+(?:property|name)=["']og:title["'][^>]*content=["']([^"']+)["']/i;
// shortcut: pinned to the current Next.js action id; refresh when bibeltv.de redeploys.
const NEXT_ACTION = "c54a3b3c4f2e8c51ff2fa76e05af1af5338d7f9e";
const ACTION_RESPONSE_RE = /[\r\n]\s*1:(\{[\s\S]+)/;

interface VideoEntry {
  readonly id?: number | string;
  readonly name?: string;
  readonly title?: string;
}

interface VideoUrl {
  readonly type?: string;
  readonly "type\n"?: string;
  readonly url?: string;
  readonly src?: string;
  readonly width?: number;
}

interface NextData {
  readonly props?: {
    readonly pageProps?: {
      readonly videoPageData?: { readonly videos?: readonly VideoEntry[] };
    };
  };
}

interface ActionData {
  readonly video?: {
    readonly editions?: readonly { readonly videoUrls?: readonly VideoUrl[] }[];
  };
}

interface VideoInfo {
  readonly found: boolean;
  readonly filename: string;
  readonly mp4?: string;
  readonly hls?: string;
}

function fidOf(url: string): string | null {
  const crn = /\/mediathek\/videos\/crn\/(\d+)/.exec(url)?.[1];
  if (crn) {
    return crn;
  }
  const atBeginning = /\/mediathek\/videos\/(\d{3,})/.exec(url)?.[1];
  if (atBeginning) {
    return atBeginning;
  }
  return /-(\d{3,})\/?$/.exec(url)?.[1] ?? null;
}

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function inspect(ctx: HostContext, url: string): Promise<VideoInfo> {
  const fid = fidOf(url);
  if (!fid) {
    throw new Error("invalid bibeltv url");
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
    return { found: false, filename: safeName(undefined, fid, ".mp4") };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bibeltv returned HTTP ${resp.status}`);
  }

  const nextData = parseJson<NextData>(NEXT_DATA_RE.exec(resp.text)?.[1] ?? "");
  const video = nextData?.props?.pageProps?.videoPageData?.videos?.[0];
  if (!video?.id) {
    return { found: false, filename: safeName(undefined, fid, ".mp4") };
  }
  const title = video.name ?? video.title;
  const ogTitle = OG_TITLE_RE.exec(resp.text)?.[1]?.replace(/\s*\|\s*Bibel TV$/i, "");
  const filename = safeName(decodeHtmlEntities(title ?? ogTitle ?? ""), fid, ".mp4");

  // The page's Next.js server action returns the stream list for [videoId, fid].
  const action = await ctx.http.fetch(url, {
    method: "POST",
    headers: {
      Accept: "text/x-component",
      Origin: "https://www.bibeltv.de",
      "Content-Type": "text/plain;charset=UTF-8",
      "Next-Action": NEXT_ACTION,
    },
    body: `[${String(video.id)},"${fid}"]`,
  });
  if (action.status === 401 || action.status === 403) {
    throw new Error("bibeltv rejected the player request");
  }
  if (action.status < 200 || action.status >= 300) {
    return { found: false, filename };
  }
  const payload = parseJson<ActionData>(ACTION_RESPONSE_RE.exec(action.text)?.[1] ?? "");
  const urls = payload?.video?.editions?.[0]?.videoUrls;
  if (!urls || urls.length === 0) {
    return { found: false, filename };
  }

  let mp4: string | undefined;
  let hls: string | undefined;
  let maxWidth = -1;
  for (const stream of urls) {
    const type = stream.type ?? stream["type\n"];
    const streamUrl = stream.url ?? stream.src;
    if (type === "application/x-mpegURL") {
      hls = streamUrl;
    } else if (type === "video/mp4" && streamUrl) {
      const width = stream.width ?? 0;
      if (width > maxWidth) {
        mp4 = streamUrl;
        maxWidth = width;
      }
    }
  }
  if (!mp4 && !hls) {
    return { found: false, filename };
  }
  return { found: true, filename, mp4, hls };
}

export default defineHosterPlugin({
  manifest: {
    id: "bibeltv",
    name: "Bibel TV",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await inspect(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await inspect(ctx, url);
    if (!info.found) {
      throw new Error("bibeltv video not found");
    }
    if (info.mp4) {
      return { url: info.mp4, filename: info.filename };
    }
    const hls = info.hls ?? "";
    return { url: hls, filename: info.filename, hls: !/\.m3u8(?:[?#]|$)/i.test(hls) };
  },
});
