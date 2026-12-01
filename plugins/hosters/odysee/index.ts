import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ODYSEE_RE = /^https?:\/\/(?:www\.)?(?:odysee\.com|lbry\.tv)\/(.+)$/i;
const API_BASE = "https://api.na-backend.odysee.com/api/v1/proxy";

interface StreamSource {
  readonly sd_hash?: string;
  readonly size?: number;
  readonly media_type?: string;
  readonly name?: string;
}

interface ClaimValue {
  readonly title?: string;
  readonly stream_type?: string;
  readonly source?: StreamSource;
}

interface ClaimData {
  readonly claim_id?: string;
  readonly name?: string;
  readonly timestamp?: number;
  readonly value?: ClaimValue;
  readonly error?: string;
}

interface ResolveResult {
  readonly result?: Record<string, ClaimData>;
}

interface GetResult {
  readonly result?: {
    readonly streaming_url?: string;
  };
}

function extractLbryUri(url: string): string | null {
  const match = ODYSEE_RE.exec(url);
  if (!match) return null;
  let path = match[1];
  // Remove hash fragments.
  const hashIdx = path.indexOf("#");
  if (hashIdx >= 0) path = path.substring(0, hashIdx);
  // Handle $/embed/xxx/id and $/download/xxx/id
  const embedMatch = path.match(/^\$\/\w+\/([^/]+\/[a-z0-9-]+)/i);
  if (embedMatch) {
    return embedMatch[1].replace("/", "#");
  }
  // Handle @channel:hash/file format
  const channelMatch = path.match(/^(@[^:]+:[a-z0-9]+(?:\/[^/:]+:[a-z0-9-]+)?)/i);
  if (channelMatch) {
    return channelMatch[1].replaceAll(":", "#");
  }
  // Handle bare claim:hash
  return path.replaceAll(":", "#");
}

function parseJson<T>(text: string): T {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as T;
  }
  throw new Error("odysee returned invalid JSON");
}

async function resolveClaim(ctx: HostContext, lbryUri: string): Promise<ClaimData> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    method: "resolve",
    params: {
      urls: [`lbry://${lbryUri}`],
      include_purchase_receipt: true,
      include_is_my_output: true,
    },
  });

  const resp = await ctx.http.fetch(`${API_BASE}?m=resolve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json-rpc",
      Origin: "https://odysee.com",
      Referer: "https://odysee.com/",
    },
    body,
  });

  if (isChallenge(resp)) throw blockedError();
  if (resp.status === 404) throw new Error("content not found");
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`odysee API returned HTTP ${resp.status}`);
  }

  const data = parseJson<ResolveResult>(resp.text);
  const claim = data.result?.[`lbry://${lbryUri}`];
  if (!claim || claim.error) throw new Error("content not found");
  return claim;
}

export default defineHosterPlugin({
  manifest: {
    id: "odysee",
    name: "Odysee",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?(?:odysee\\.com|lbry\\.tv)/(?:@?[^:]+:[a-z0-9]+(?:/[^/:]{2,}:[a-z0-9-]+)?.*|\\$/(?:embed|download)/[^/]+/[a-z0-9-]+).*",
    ],
  },

  canHandle(url: string): boolean {
    return extractLbryUri(url) !== null;
  },

  async checkOnline(ctx: HostContext, url: string) {
    const lbryUri = extractLbryUri(url);
    if (!lbryUri) return { state: "offline" };

    try {
      const claim = await resolveClaim(ctx, lbryUri);
      const streamType = claim.value?.stream_type;
      if (!streamType) return { state: "offline" };

      const title = claim.value?.title || claim.name || lbryUri;
      const ts = claim.timestamp;
      let filename = title;

      // Direct-download types: binary, audio, document, image.
      const directTypes = new Set(["binary", "audio", "document", "image"]);
      if (directTypes.has(streamType)) {
        const ext =
          streamType === "audio"
            ? ".mp3"
            : streamType === "image"
              ? ".jpg"
              : streamType === "document"
                ? ".txt"
                : claim.value?.source?.name?.match(/\.(\w+)$/)?.[0] || "";
        filename = `${title}${ext}`;
      } else {
        // Video: assume mp4 container from HLS.
        filename = `${title}.mp4`;
      }

      if (ts) {
        const date = new Date(ts * 1000);
        const y = date.getUTCFullYear();
        const mo = String(date.getUTCMonth() + 1).padStart(2, "0");
        const d = String(date.getUTCDate()).padStart(2, "0");
        filename = `${y}-${mo}-${d}_${filename}`;
      }

      return { state: "online", filename };
    } catch {
      return { state: "offline" };
    }
  },

  async resolveDownload(ctx: HostContext, url: string) {
    const lbryUri = extractLbryUri(url);
    if (!lbryUri) throw new Error("invalid odysee url");

    const claim = await resolveClaim(ctx, lbryUri);
    const streamType = claim.value?.stream_type;
    if (!streamType) throw new Error("no stream type found");

    // Direct downloads: get the source URL directly.
    if (
      streamType === "binary" ||
      streamType === "audio" ||
      streamType === "document" ||
      streamType === "image"
    ) {
      // For direct types, we need get API to resolve the streaming URL.
      const getBody = JSON.stringify({
        jsonrpc: "2.0",
        method: "get",
        params: {
          uri: `lbry://${lbryUri}`,
          environment: "live",
        },
      });

      const getResp = await ctx.http.fetch(`${API_BASE}?m=get`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json-rpc",
          Origin: "https://odysee.com",
          Referer: "https://odysee.com/",
        },
        body: getBody,
      });

      if (isChallenge(getResp)) throw blockedError();
      if (getResp.status !== 200) throw new Error(`odysee get returned HTTP ${getResp.status}`);

      const getData = parseJson<GetResult>(getResp.text);
      const streamingUrl = getData.result?.streaming_url;
      if (!streamingUrl) throw new Error("no streaming URL found");

      const title = claim.value?.title || claim.name || lbryUri;
      const ext =
        streamType === "audio"
          ? ".mp3"
          : streamType === "image"
            ? ".jpg"
            : streamType === "document"
              ? ".txt"
              : claim.value?.source?.name?.match(/\.(\w+)$/)?.[0] || "";

      return { url: streamingUrl, filename: `${title}${ext}` };
    }

    // Video: get streaming URL (may be mp4 or m3u8)
    const getBody = JSON.stringify({
      jsonrpc: "2.0",
      method: "get",
      params: {
        uri: `lbry://${lbryUri}`,
        environment: "live",
      },
    });

    const getResp = await ctx.http.fetch(`${API_BASE}?m=get`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json-rpc",
        Origin: "https://odysee.com",
        Referer: "https://odysee.com/",
      },
      body: getBody,
    });

    if (isChallenge(getResp)) throw blockedError();
    if (getResp.status !== 200) throw new Error(`odysee get returned HTTP ${getResp.status}`);

    const getData = parseJson<GetResult>(getResp.text);
    const streamingUrl = getData.result?.streaming_url;
    if (!streamingUrl) throw new Error("no streaming URL found");

    const title = claim.value?.title || claim.name || lbryUri;
    const ts = claim.timestamp;
    let filename = `${title}.mp4`;
    if (ts) {
      const date = new Date(ts * 1000);
      const y = date.getUTCFullYear();
      const mo = String(date.getUTCMonth() + 1).padStart(2, "0");
      const d = String(date.getUTCDate()).padStart(2, "0");
      filename = `${y}-${mo}-${d}_${filename}`;
    }

    return { url: streamingUrl, filename };
  },
});
