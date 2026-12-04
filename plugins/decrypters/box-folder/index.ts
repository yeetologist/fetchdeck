import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)*box\\.(?:net|com)/s(?:hared)?/([a-z0-9]{32}|[a-z0-9]{20})(?:/folder/(\\d+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 50;

interface BoxItem {
  readonly type?: string;
  readonly name?: string;
  readonly id?: number | string;
  readonly itemSize?: number;
}

interface BoxSharedItem {
  readonly itemType?: string;
  readonly itemID?: number | string;
}

interface BoxSharedFolder {
  readonly currentFolderName?: string;
  readonly pageNumber?: number;
  readonly pageCount?: number;
  readonly items?: readonly BoxItem[];
}

interface BoxPostStreamData {
  readonly "/app-api/enduserapp/shared-item"?: BoxSharedItem;
  readonly "/app-api/enduserapp/shared-folder"?: BoxSharedFolder;
}

function isOffline(status: number, finalUrl: string, text: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  if (/^https?:\/\/[^/]+\/freeshare(?:[?#]|$)/i.test(finalUrl)) {
    return true;
  }
  return (
    /<title>Box \| 404 Page Not Found<\/title>/i.test(text) || /error_message_not_found/i.test(text)
  );
}

function isPasswordProtected(text: string): boolean {
  return (
    /passwordRequired/i.test(text) ||
    (/incorrectPassword/i.test(text) && /"status"\s*:\s*403/.test(text))
  );
}

function parseStreamData(html: string): BoxPostStreamData {
  const json = /<script>\s*Box\.postStreamData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/i.exec(html)?.[1];
  if (!json) {
    throw new Error("box.com postStreamData missing");
  }
  return parseJsonObject<BoxPostStreamData>(json, "box.com postStreamData");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "box-folder",
    name: "Box.com Shared Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (/\/file\/\d+/i.test(url)) {
      return false;
    }
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid box.com share url");
    }
    const sharedName = match[1];
    const cleanUrl = url.replace(/box\.net\//i, "box.com/").replace(/[?#].*$/, "");
    const rootShareMatch = /^(https?:\/\/[^/]*box\.com\/s(?:hared)?\/[a-z0-9]+)/i.exec(cleanUrl);
    const rootShare = rootShareMatch ? rootShareMatch[1] : `https://app.box.com/s/${sharedName}`;

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let packageName: string | undefined;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const pageUrl = page === 1 ? cleanUrl : `${cleanUrl}?page=${page}`;
      const resp = await ctx.http.fetch(pageUrl, {
        headers: { "Accept-Language": "en-gb, en;q=0.8" },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (isOffline(resp.status, resp.finalUrl, resp.text)) {
        throw new Error("box.com share not found");
      }
      if (isPasswordProtected(resp.text)) {
        throw new Error("box.com share is password-protected");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`box.com returned HTTP ${resp.status}`);
      }

      const stream = parseStreamData(resp.text);
      const sharedItem = stream["/app-api/enduserapp/shared-item"];
      if (sharedItem?.itemType?.toLowerCase() === "file") {
        const itemId = sharedItem.itemID;
        if (!itemId) {
          throw new Error("box.com shared file ID missing");
        }
        return {
          links: [{ url: `https://app.box.com/s/${sharedName}/file/${itemId}` }],
        };
      }

      const folder = stream["/app-api/enduserapp/shared-folder"];
      if (!folder) {
        throw new Error("box.com shared folder data missing");
      }
      if (!packageName && folder.currentFolderName) {
        packageName = decodeHtmlEntities(folder.currentFolderName).trim() || undefined;
      }
      const items = folder.items ?? [];
      if (page === 1 && items.length === 0) {
        throw new Error("box.com folder is empty");
      }
      for (const item of items) {
        const type = item.type?.trim();
        const name = item.name ? decodeHtmlEntities(item.name).trim() : "";
        const id = item.id !== undefined ? String(item.id) : "";
        if (!type || !name || !id || id === "0") {
          continue;
        }
        if (type === "file") {
          const itemUrl = `${rootShare}/file/${id}`;
          if (seen.has(itemUrl)) {
            continue;
          }
          seen.add(itemUrl);
          links.push({
            url: itemUrl,
            filename: name,
            sizeBytes:
              typeof item.itemSize === "number" && item.itemSize > 0 ? item.itemSize : undefined,
          });
        } else {
          const subUrl = `${rootShare}/folder/${id}`;
          if (seen.has(subUrl)) {
            continue;
          }
          seen.add(subUrl);
          links.push({ url: subUrl });
        }
      }

      const pageNumber = folder.pageNumber ?? page;
      const pageCount = folder.pageCount ?? 1;
      if (pageNumber >= pageCount) {
        break;
      }
    }

    return {
      packageName,
      links,
    };
  },
});
