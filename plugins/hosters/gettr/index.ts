import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const STREAM_RE = /^https?:\/\/(?:www\.)?gettr\.com\/streaming\/([a-z0-9]+)/i;
const API_URL = "https://api.gettr.com/u/live/join";

interface BroadcastInfo {
  readonly url?: string;
  readonly isLive?: boolean;
  readonly isRemoved?: boolean;
}

interface PostData {
  readonly ttl?: string;
  readonly dsc?: string;
}

interface JoinResult {
  readonly timestamp?: number;
  readonly postData?: PostData;
  readonly broadcast?: BroadcastInfo;
}

interface JoinResponse {
  readonly result?: JoinResult;
}

function extractStreamId(url: string): string | null {
  return STREAM_RE.exec(url)?.[1] ?? null;
}

function parseJson<T>(text: string): T {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as T;
  }
  throw new Error("gettr returned invalid JSON");
}

export default defineHosterPlugin({
  manifest: {
    id: "gettr",
    name: "Gettr",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?gettr\\.com/streaming/[a-z0-9]+"],
  },

  canHandle(url: string): boolean {
    return STREAM_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    const streamId = extractStreamId(url);
    if (!streamId) return { state: "offline" };

    const resp = await ctx.http.fetch(`${API_URL}/${streamId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ver: "2.6.0",
        "x-app-auth": '{"user":null,"token":null}',
        Origin: "https://gettr.com",
        Referer: "https://gettr.com/",
      },
      body: "{}",
    });

    if (resp.status === 400 || resp.status === 404) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      return { state: "unknown" };
    }

    const data = parseJson<JoinResponse>(resp.text);
    const broadcast = data.result?.broadcast;

    if (!broadcast || broadcast.isRemoved) {
      return { state: "offline" };
    }
    if (broadcast.isLive) {
      // shortcut: live streams not supported; treat as offline for now.
      return { state: "offline" };
    }
    if (!broadcast.url) {
      return { state: "offline" };
    }

    const ttl = data.result?.postData?.ttl?.trim();
    const ts = data.result?.timestamp;
    let filename: string | undefined;
    if (ts && ttl) {
      const date = new Date(ts * 1000);
      const y = date.getUTCFullYear();
      const mo = String(date.getUTCMonth() + 1).padStart(2, "0");
      const d = String(date.getUTCDate()).padStart(2, "0");
      filename = `${y}-${mo}-${d}_${ttl}.mp4`;
    }

    return { state: "online", filename };
  },

  async resolveDownload(ctx: HostContext, url: string) {
    const streamId = extractStreamId(url);
    if (!streamId) {
      throw new Error("invalid gettr streaming url");
    }

    const resp = await ctx.http.fetch(`${API_URL}/${streamId}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ver: "2.6.0",
        "x-app-auth": '{"user":null,"token":null}',
        Origin: "https://gettr.com",
        Referer: "https://gettr.com/",
      },
      body: "{}",
    });

    if (resp.status === 400 || resp.status === 404) {
      throw new Error("stream not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gettr API returned HTTP ${resp.status}`);
    }

    const data = parseJson<JoinResponse>(resp.text);
    const broadcast = data.result?.broadcast;

    if (!broadcast || broadcast.isRemoved) {
      throw new Error("stream no longer available");
    }
    if (broadcast.isLive) {
      throw new Error("livestreams are not supported");
    }
    if (!broadcast.url) {
      throw new Error("no stream url found");
    }

    // HLS master playlist
    const ttl = data.result?.postData?.ttl?.trim();
    const ts = data.result?.timestamp;
    let filename: string | undefined;
    if (ts && ttl) {
      const date = new Date(ts * 1000);
      const y = date.getUTCFullYear();
      const mo = String(date.getUTCMonth() + 1).padStart(2, "0");
      const d = String(date.getUTCDate()).padStart(2, "0");
      filename = `${y}-${mo}-${d}_${ttl}.mp4`;
    }

    return { url: broadcast.url, filename };
  },
});
