import { cookieHeader, decodeHtmlEntities } from "../../lib/common.ts";
import { form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?ironfiles\\.net/file/download/id/(\\d+(?:/key/[a-z0-9]+)?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://ironfiles.net/api";

interface FileInfoResponse {
  readonly result?: boolean;
  readonly filename?: string;
  readonly size?: string | number;
  readonly message?: string;
}

interface AuthResponse {
  readonly result?: boolean;
  readonly premium?: boolean;
  readonly message?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

async function fetchInfo(
  ctx: HostContext,
  fid: string,
): Promise<{ found: false } | { found: true; filename: string; sizeBytes?: number }> {
  const resp = await ctx.http.fetch(`${API_BASE}/fileInfo/file/${fid}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ironfiles API returned HTTP ${resp.status}`);
  }
  const data = parseJson<FileInfoResponse>(resp.text);
  if (data?.result !== true) {
    return { found: false };
  }
  const filename = data.filename ? decodeHtmlEntities(data.filename).trim() : "";
  if (!filename) {
    throw new Error("ironfiles API returned no filename");
  }
  const sizeKb =
    typeof data.size === "number"
      ? data.size
      : typeof data.size === "string"
        ? Number.parseInt(data.size, 10)
        : Number.NaN;
  const sizeBytes = Number.isFinite(sizeKb) && sizeKb >= 0 ? sizeKb * 1024 : undefined;
  return { found: true, filename, sizeBytes };
}

export default defineHosterPlugin({
  manifest: {
    id: "ironfiles",
    name: "Ironfiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.username.trim().length === 0 || account.password.length === 0) {
        throw accountError("invalid", "ironfiles username and password are required");
      }
      const resp = await ctx.http.fetch(`${API_BASE}/auth`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form({ login: account.username, password: account.password }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 401 || resp.status === 403) {
        throw accountError("invalid", "ironfiles rejected the credentials");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`ironfiles auth returned HTTP ${resp.status}`);
      }
      const data = parseJson<AuthResponse>(resp.text);
      if (data?.result !== true) {
        throw accountError("invalid", data?.message || "ironfiles rejected the credentials");
      }
      const premium = data.premium === true;
      const session = cookieHeader(resp.headers);
      if (premium && !session) {
        throw new Error("ironfiles auth returned no session cookie");
      }
      return {
        valid: true,
        premium,
        session: premium ? session : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      return { state: "offline" };
    }
    const info = await fetchInfo(ctx, fid);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid ironfiles url");
    }
    const info = await fetchInfo(ctx, fid);
    if (!info.found) {
      throw new Error("file not found on ironfiles");
    }
    if (!account?.session) {
      throw new Error("ironfiles: premium account required");
    }
    return {
      url: `https://ironfiles.net/download/file/id/${fid}`,
      filename: info.filename,
      headers: { Cookie: account.session },
    };
  },
});
