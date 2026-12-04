import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?fex\\.net/(?:[a-z]{2}/)?s/([a-z0-9]{3,})(?:#(\\d+))?(?:[/?#].*)?$";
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
}

interface FexChildrenResponse {
  readonly children?: readonly FexChild[];
  readonly pagination?: {
    readonly pages?: number;
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "fex-folder",
    name: "FEX.NET Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid fex.net share url");
    }
    const folderId = match[1];
    const startSubId = match[2] ?? null;

    const tokenResp = await ctx.http.fetch(`${API_BASE}/v1/anonymous/upload-token`);
    if (isChallenge(tokenResp)) {
      throw blockedError();
    }
    if (tokenResp.status < 200 || tokenResp.status >= 300) {
      throw new Error(`fex.net token returned HTTP ${tokenResp.status}`);
    }
    const tokenData = parseJsonObject<FexTokenResponse>(tokenResp.text, "fex.net token");
    if (typeof tokenData.token !== "string" || tokenData.token.length === 0) {
      throw new Error("fex.net auth token missing");
    }

    const queue: (string | null)[] = [startSubId];
    const visited = new Set<string>();
    const links: DecryptedLink[] = [];
    const seenIds = new Set<string>();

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
            Authorization: `Bearer ${tokenData.token}`,
            Accept: "application/json",
          },
        });
        if (isChallenge(resp)) {
          throw blockedError();
        }
        if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
          throw new Error("folder not found on fex.net");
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
          if (child.id === undefined) {
            continue;
          }
          const cid = String(child.id);
          if (child.is_dir === true) {
            queue.push(cid);
            continue;
          }
          if (seenIds.has(cid)) {
            continue;
          }
          seenIds.add(cid);
          links.push({
            url: `https://fex.net/folder/${folderId}/file/${cid}`,
            filename: child.name?.trim() || undefined,
            sizeBytes:
              typeof child.size === "number" && Number.isFinite(child.size) && child.size > 0
                ? child.size
                : undefined,
          });
        }

        const maxPages = data.pagination?.pages ?? 1;
        if (page >= maxPages) {
          break;
        }
      }
    }

    if (links.length === 0) {
      throw new Error("fex.net folder is empty");
    }
    return { packageName: folderId, links };
  },
});
