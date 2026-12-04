import { encodeFormBody, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?idrive\\.com/idrive/sh/sh(?:/([a-z0-9]{2,})(?:/([^?#]+))?|\\?k=([a-z0-9]{2,}))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_FOLDERS = 50;

interface IDriveEntry {
  readonly name?: string;
  readonly resourcePath?: string;
  readonly resourceType?: string | number;
  readonly type?: string;
  readonly size?: number | string;
}

interface ShareResponse {
  readonly shareid?: string;
  readonly serverAddress?: string;
  readonly contents?: readonly IDriveEntry[];
}

interface BrowseResponse {
  readonly message?: string;
  readonly path?: string;
  readonly contents?: readonly IDriveEntry[];
}

function parseSize(raw: number | string | undefined): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    return Number.parseInt(raw, 10);
  }
  return undefined;
}

function buildFileLink(
  shareId: string,
  server: string,
  path: string,
  name: string,
  sizeBytes?: number,
): DecryptedLink {
  const qs = `server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}`;
  return {
    url: `https://www.idrive.com/idrive/sh/sh/${shareId}?${qs}`,
    filename: name,
    sizeBytes,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "idrive-folder",
    name: "IDrive Shared Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (/[?&]server=/i.test(url) && /[?&]path=/i.test(url)) {
      return false;
    }
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid idrive share url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("idrive share not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`idrive returned HTTP ${resp.status}`);
    }
    if (/name=["']password["']/i.test(resp.text) && /id=["']password["']/i.test(resp.text)) {
      throw new Error("idrive share is password protected");
    }

    const prefetchMatch = /var\s+share_Response\s*=\s*(\{.*?\});/i.exec(resp.text);
    if (!prefetchMatch) {
      throw new Error("idrive share metadata not found");
    }
    const prefetch = parseJsonObject<ShareResponse>(prefetchMatch[1], "idrive share_Response");
    const shareId = prefetch.shareid;
    if (!shareId) {
      throw new Error("idrive shareid missing");
    }

    const propsResp = await ctx.http.fetch("https://www.idrive.com/idrive/home/shareProperties", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: encodeFormBody(new Map([["shareid", shareId]])),
    });
    if (isChallenge(propsResp)) {
      throw blockedError();
    }
    if (propsResp.status < 200 || propsResp.status >= 300) {
      throw new Error(`idrive shareProperties returned HTTP ${propsResp.status}`);
    }

    const props = parseJsonObject<ShareResponse>(propsResp.text, "idrive shareProperties");
    const server = props.serverAddress || prefetch.serverAddress;
    const contents = Array.isArray(props.contents) ? props.contents : [];
    if (!server || contents.length === 0) {
      throw new Error("idrive share is empty");
    }

    const links: DecryptedLink[] = [];
    const folderQueue: string[] = [];
    let packageName: string | undefined;

    for (const item of contents) {
      const resourcePath = item.resourcePath;
      if (!resourcePath) {
        continue;
      }
      if (String(item.resourceType) === "0") {
        folderQueue.push(resourcePath);
        if (!packageName && item.name) {
          packageName = item.name;
        }
        continue;
      }
      const name = item.name || resourcePath.slice(resourcePath.lastIndexOf("/") + 1);
      if (!packageName) {
        packageName = resourcePath.replace(/\/[^/]+$/, "").replace(/^\/+/, "") || shareId;
      }
      links.push(buildFileLink(shareId, server, resourcePath, name, parseSize(item.size)));
    }

    if (folderQueue.length > 0) {
      const evsTokenUrl = /var\s+evsTokenUrl\s*=\s*["']([^"']+)["']/i.exec(resp.text)?.[1];
      if (evsTokenUrl) {
        await ctx.http.fetch(evsTokenUrl, { method: "HEAD" });
      }

      const visited = new Set<string>();
      let crawled = 0;
      while (folderQueue.length > 0 && crawled < MAX_FOLDERS) {
        const dirPath = folderQueue.shift();
        if (!dirPath || visited.has(dirPath)) {
          continue;
        }
        visited.add(dirPath);
        crawled += 1;

        const browseResp = await ctx.http.fetch(`https://${server}/evs/browseFolder`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: encodeFormBody(
            new Map([
              ["p", dirPath],
              ["json", "yes"],
              ["device_id", ""],
            ]),
          ),
        });
        if (isChallenge(browseResp)) {
          throw blockedError();
        }
        if (browseResp.status < 200 || browseResp.status >= 300) {
          break;
        }
        const browse = parseJsonObject<BrowseResponse>(browseResp.text, "idrive browseFolder");
        if (browse.message !== "SUCCESS" || !Array.isArray(browse.contents)) {
          continue;
        }
        const basePath = (browse.path || dirPath).replace(/\/+$/, "");
        for (const entry of browse.contents) {
          const entryName = entry.name?.trim();
          if (!entryName) {
            continue;
          }
          const entryPath = `${basePath}/${entryName}`;
          if (entry.type === "folder" || String(entry.resourceType) === "0") {
            folderQueue.push(`${entryPath}/`);
          } else {
            links.push(buildFileLink(shareId, server, entryPath, entryName, parseSize(entry.size)));
          }
        }
      }
    }

    if (links.length === 0) {
      throw new Error("idrive folder contains no files");
    }

    return {
      packageName: packageName || shareId,
      links,
    };
  },
});
