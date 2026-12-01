import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:v\\.youku\\.com/v_show/id_|video\\.tudou\\.com/v/)([A-Za-z0-9=]+)(?:\\.html)?";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface Stream {
  readonly width?: number;
  readonly height?: number;
  readonly size?: number;
  readonly m3u8_url?: string;
  readonly segs?: readonly { readonly cdn_url?: string }[];
}

interface UpsResponse {
  readonly data?: {
    readonly error?: { readonly code?: number; readonly note?: string };
    readonly video?: { readonly title?: string };
    readonly stream?: readonly Stream[];
  };
}

type Lookup = { offline: true } | { offline: false; title: string; stream: Stream };

async function lookup(ctx: HostContext, url: string): Promise<Lookup> {
  const m = URL_RE.exec(url);
  if (!m) {
    throw new Error("invalid youku url");
  }
  const vid = m[1];
  const etag = await ctx.http.fetch("https://log.mmstat.com/eg.js");
  const cna = /goldlog\.Etag="([^<>"]+)"/.exec(etag.text)?.[1];
  if (!cna) {
    throw new Error("youku: no device token (cna)");
  }
  const ccode = /youku\.com/i.test(url) ? "0401" : "0402";
  // shortcut: client_ts is left out so requests stay replayable; add it if ups starts requiring it.
  const resp = await ctx.http.fetch(
    `https://ups.youku.com/ups/get.json?vid=${encodeURIComponent(vid)}&ccode=${ccode}&client_ip=192.168.1.1&utid=${encodeURIComponent(cna)}`,
    {
      headers: {
        Cookie: `cna=${cna}; xreferrer=http://www.youku.com`,
        Referer: url,
      },
    },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const data = parseJsonObject<UpsResponse>(resp.text, "youku ups").data;
  const code = data?.error?.code ?? 0;
  if (code === -6001) {
    return { offline: true };
  }
  if (code === -4001) {
    throw new Error(`geo-blocked: ${data?.error?.note ?? ""}`);
  }
  if (code !== 0) {
    throw new Error(`youku error ${code}: ${data?.error?.note ?? "unknown"}`);
  }
  const stream = [...(data?.stream ?? [])]
    .filter((s) => (s.height ?? 0) > 0)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
  if (!stream) {
    throw new Error("youku: no streams");
  }
  return { offline: false, title: data?.video?.title || vid, stream };
}

export default defineHosterPlugin({
  manifest: {
    id: "youku",
    name: "Youku / Tudou",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await lookup(ctx, url);
    if (r.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: `${r.title}.mp4`,
      sizeBytes: r.stream.size || undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const r = await lookup(ctx, url);
    if (r.offline) {
      throw new Error("video not found");
    }
    const segs = r.stream.segs ?? [];
    // A single HTTP segment is the whole file; multi-segment HTTP needs joining, so use HLS then.
    const direct = segs.length === 1 ? segs[0].cdn_url : undefined;
    const target = direct || r.stream.m3u8_url;
    if (!target) {
      throw new Error("youku: stream has no URL");
    }
    return { url: target, filename: `${r.title}.mp4`, hls: !direct };
  },
});
