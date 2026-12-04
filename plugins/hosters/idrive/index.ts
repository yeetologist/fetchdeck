import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?idrive\\.com/idrive/sh/sh/([a-z0-9]{2,})\\?(.+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface IDriveParams {
  readonly shareId: string;
  readonly server: string;
  readonly path: string;
  readonly name: string;
}

function parseParams(url: string): IDriveParams | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const shareId = match[1];
  const query = match[2];
  const params = new Map<string, string>();
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      const key = decodeURIComponent(part.slice(0, eq));
      const val = decodeURIComponent(part.slice(eq + 1));
      params.set(key, val);
    }
  }
  const server = params.get("server")?.trim();
  const path = params.get("path")?.trim();
  const name = params.get("name")?.trim();
  if (!server || !path) {
    return null;
  }
  const fallbackName = path.slice(path.lastIndexOf("/") + 1) || shareId;
  return {
    shareId,
    server,
    path,
    name: name || fallbackName,
  };
}

async function fetchSharePage(
  ctx: HostContext,
  shareId: string,
): Promise<{ found: false } | { found: true; evsTokenUrl?: string }> {
  const resp = await ctx.http.fetch(`https://www.idrive.com/idrive/sh/sh/${shareId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`idrive returned HTTP ${resp.status}`);
  }
  if (/name=["']password["']/i.test(resp.text) && /id=["']password["']/i.test(resp.text)) {
    throw new Error("idrive share is password protected");
  }
  const tokenMatch = /var\s+evsTokenUrl\s*=\s*["']([^"']+)["']/i.exec(resp.text);
  return {
    found: true,
    evsTokenUrl: tokenMatch?.[1],
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "idrive",
    name: "IDrive Shared File",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseParams(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseParams(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const share = await fetchSharePage(ctx, parsed.shareId);
    if (!share.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: parsed.name,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseParams(url);
    if (!parsed) {
      throw new Error("invalid idrive file url");
    }
    const share = await fetchSharePage(ctx, parsed.shareId);
    if (!share.found) {
      throw new Error("idrive share not found");
    }
    if (share.evsTokenUrl) {
      const tokenResp = await ctx.http.fetch(share.evsTokenUrl, { method: "HEAD" });
      if (isChallenge(tokenResp)) {
        throw blockedError();
      }
    }
    const downloadUrl = `https://${parsed.server}/evs/downloadFile?version=0&p=${encodeURIComponent(parsed.path)}`;
    return {
      url: downloadUrl,
      filename: parsed.name,
    };
  },
});
