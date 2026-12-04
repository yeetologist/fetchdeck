import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://download\\.spaces\\.hightail\\.com/api/v1/download/([^/]+)/([^/]+)/([^/?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SessionResponse {
  readonly sessionId?: string;
}

async function fetchSessionId(ctx: HostContext): Promise<string> {
  const resp = await ctx.http.fetch("https://api.spaces.hightail.com/api/v1/auth/sessionInfo", {
    headers: { Accept: "application/json, text/plain, */*" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hightail session API returned HTTP ${resp.status}`);
  }
  const parsed = parseJsonObject<SessionResponse>(resp.text, "hightail session");
  const sessionId = parsed.sessionId?.trim();
  if (!sessionId) {
    throw new Error("hightail sessionId missing");
  }
  return sessionId;
}

export default defineHosterPlugin({
  manifest: {
    id: "hightail",
    name: "Hightail",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!URL_RE.test(url)) {
      return { state: "offline" };
    }
    const sessionId = await fetchSessionId(ctx);
    const head = await ctx.http.fetch(url, {
      method: "HEAD",
      headers: { Cookie: `sessionId=${sessionId}` },
    });
    if (isChallenge(head)) {
      throw blockedError();
    }
    if (head.status === 404 || head.status === 410) {
      return { state: "offline" };
    }
    if (head.status < 200 || head.status >= 300) {
      throw new Error(`hightail HEAD returned HTTP ${head.status}`);
    }
    const lenRaw = head.headers["content-length"] ?? head.headers["Content-Length"];
    const sizeBytes = lenRaw ? Number.parseInt(lenRaw, 10) : undefined;
    return {
      state: "online",
      sizeBytes: sizeBytes !== undefined && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid hightail download url");
    }
    const sessionId = await fetchSessionId(ctx);
    return {
      url,
      headers: { Cookie: `sessionId=${sessionId}` },
    };
  },
});
