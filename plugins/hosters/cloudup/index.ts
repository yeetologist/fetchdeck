import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?cloudup\\.com/(i[a-zA-Z0-9_-]{10})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FileInfo {
  readonly type?: string;
  readonly filename?: string;
  readonly size?: string | number;
  readonly removed?: unknown;
}

interface SessionHeaders {
  readonly mydb?: string;
  readonly csrf?: string;
}

function extractSession(html: string): SessionHeaders {
  return {
    mydb: /mydb_socket_id\s*=\s*['"]([^'"]+)['"]/.exec(html)?.[1],
    csrf: /csrfToken\s*=\s*['"]([^'"]+)['"]/.exec(html)?.[1],
  };
}

async function fetchFileInfo(
  ctx: HostContext,
  id: string,
): Promise<{ filename: string; sizeBytes?: number } | null> {
  const page = await ctx.http.fetch(`https://cloudup.com/${id}`);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || page.status === 410) {
    return null;
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`cloudup.com returned HTTP ${page.status}`);
  }
  if (!/JSON\.parse\(decodeURIComponent\('[^']*'\)\)/.test(page.text)) {
    return null;
  }
  const session = extractSession(page.text);
  const headers: Record<string, string> = { Accept: "*/*" };
  if (session.mydb) {
    headers["X-MyDB-SocketId"] = session.mydb;
  }
  if (session.csrf) {
    headers["X-CSRF-Token"] = session.csrf;
  }
  const infoResp = await ctx.http.fetch(`https://cloudup.com/files/${id}?mydb=1`, { headers });
  if (isChallenge(infoResp)) {
    throw blockedError();
  }
  if (infoResp.status < 200 || infoResp.status >= 300) {
    return null;
  }
  const info = parseJsonObject<FileInfo>(infoResp.text, "cloudup");
  if (info.type !== "file" || info.removed === true || typeof info.filename !== "string") {
    return null;
  }
  const size = info.size === undefined ? Number.NaN : Number.parseInt(String(info.size), 10);
  return {
    filename: decodeHtmlEntities(info.filename).trim(),
    sizeBytes: Number.isFinite(size) && size >= 0 ? size : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "cloudup",
    name: "CloudUp",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const info = await fetchFileInfo(ctx, match[1]);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.filename, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid cloudup url");
    }
    const info = await fetchFileInfo(ctx, match[1]);
    if (!info) {
      throw new Error("file not found on cloudup");
    }
    return {
      url: `https://cloudup.com/files/${match[1]}/download`,
      filename: info.filename,
    };
  },
});
