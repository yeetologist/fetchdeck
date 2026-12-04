import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?fex\\.net/folder/([a-z0-9]+)/file/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.fex.net/api";
const MAX_SUBFOLDERS = 50;
const MAX_PAGES = 100;

interface FexTokenResponse {
  readonly token?: string;
}

interface FexChild {
  readonly id?: number | string;
  readonly name?: string;
  readonly is_dir?: boolean;
  readonly size?: number;
  readonly download_url?: string;
}

interface FexChildrenResponse {
  readonly children?: readonly FexChild[];
  readonly pagination?: {
    readonly pages?: number;
  };
}

async function fetchAuthToken(ctx: HostContext): Promise<string> {
  const resp = await ctx.http.fetch(`${API_BASE}/v1/anonymous/upload-token`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`fex.net token returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<FexTokenResponse>(resp.text, "fex.net token");
  if (typeof data.token !== "string" || data.token.length === 0) {
    throw new Error("fex.net auth token missing");
  }
  return data.token;
}

async function findFileInFolder(
  ctx: HostContext,
  folderId: string,
  fileId: string,
): Promise<{ found: false } | { found: true; token: string; file: FexChild }> {
  const token = await fetchAuthToken(ctx);
  const queue: (string | null)[] = [null];
  const visited = new Set<string>();

  while (queue.length > 0 && visited.size < MAX_SUBFOLDERS) {
    const subId = queue.shift() ?? null;
    const key = subId ?? "__root__";
    if (visited.has(key)) {
      continue;
    }
    visited.add(key);

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const subPath = subId ? `/${subId}` : "";
      const apiUrl = `${API_BASE}/v2/file/share/children/${folderId}${subPath}?page=${page}&sort_by=name&per_page=500&is_desc=1`;
      const resp = await ctx.http.fetch(apiUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
        return { found: false };
      }
      if (resp.status === 401) {
        throw new Error("fex.net folder is password protected");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`fex.net api returned HTTP ${resp.status}`);
      }

      const data = parseJsonObject<FexChildrenResponse>(resp.text, "fex.net children");
      const children = Array.isArray(data.children) ? data.children : [];
      for (const child of children) {
        if (child.is_dir === true && child.id !== undefined) {
          queue.push(String(child.id));
        } else if (child.id !== undefined && String(child.id) === fileId) {
          return { found: true, token, file: child };
        }
      }

      const maxPages = data.pagination?.pages ?? 1;
      if (page >= maxPages) {
        break;
      }
    }
  }

  return { found: false };
}

export default defineHosterPlugin({
  manifest: {
    id: "fex",
    name: "FEX.NET",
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
    const result = await findFileInFolder(ctx, match[1], match[2]);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.file.name?.trim() || match[2],
      sizeBytes:
        typeof result.file.size === "number" && Number.isFinite(result.file.size)
          ? result.file.size
          : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid fex.net url");
    }
    const folderId = match[1];
    const fileId = match[2];
    const result = await findFileInFolder(ctx, folderId, fileId);
    if (!result.found) {
      throw new Error("file not found on fex.net");
    }
    const dlUrl = result.file.download_url;
    if (typeof dlUrl !== "string" || !/^https?:\/\//i.test(dlUrl)) {
      throw new Error("fex.net download url missing");
    }
    return {
      url: dlUrl,
      filename: result.file.name?.trim() || fileId,
      headers: {
        Cookie: `token=${result.token}`,
        Referer: `https://fex.net/s/${folderId}`,
      },
    };
  },
});
