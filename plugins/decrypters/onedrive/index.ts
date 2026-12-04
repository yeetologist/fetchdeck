import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:(?:[a-z0-9\\-]+\\.)?(?:onedrive|skydrive)\\.live\\.com/.+|(?:sdrv|1drv)\\.ms/[A-Za-z0-9&!=#.,_%\\-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.onedrive.com/v1.0";
const MAX_FOLDERS = 25;

interface DriveItem {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number;
  readonly file?: Record<string, unknown>;
  readonly folder?: Record<string, unknown>;
  readonly pathFromRoot?: string;
  readonly "@content.downloadUrl"?: string;
}

interface ItemResponse extends DriveItem {
  readonly error?: { readonly message?: string; readonly code?: string };
}

interface ChildrenResponse {
  readonly value?: readonly DriveItem[];
  readonly "@odata.nextLink"?: string;
  readonly error?: { readonly message?: string };
}

interface ShareIds {
  readonly cid: string;
  readonly resid: string;
  readonly authKey?: string;
}

function fromQuery(rawUrl: string, name: string): string | undefined {
  const match = new RegExp(`[?&]${name}=([^&#]+)`, "i").exec(rawUrl);
  if (!match) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function shareIds(rawUrl: string): ShareIds | null {
  const cid = fromQuery(rawUrl, "cid");
  const resid = fromQuery(rawUrl, "resid") ?? fromQuery(rawUrl, "id");
  if (!cid || !resid) {
    return null;
  }
  return { cid, resid, authKey: fromQuery(rawUrl, "authkey") };
}

function withAuth(ids: ShareIds): string {
  return ids.authKey ? `&authKey=${encodeURIComponent(ids.authKey)}` : "";
}

function apiUrl(rawUrl: string): string {
  return /^https?:\/\//i.test(rawUrl) ? rawUrl : `${API_BASE.replace("/v1.0", "")}${rawUrl}`;
}

function itemLabel(item: DriveItem, fallback: string): string {
  return item.name?.trim() || fallback;
}

function folderPath(item: DriveItem, fallback: string): string {
  const path = item.pathFromRoot?.replace(/^\/+/, "").trim();
  return path || fallback;
}

async function fetchJson<T extends { readonly error?: unknown }>(
  ctx: HostContext,
  url: string,
  label: string,
): Promise<{ status: number; body: T }> {
  const resp = await ctx.http.fetch(url, {
    headers: { Accept: "application/json", Origin: "https://onedrive.live.com" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("onedrive item not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`onedrive ${label} returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<T>(resp.text, `onedrive ${label}`);
  if (body.error !== undefined) {
    throw new Error("onedrive item is not available");
  }
  return { status: resp.status, body };
}

async function crawlFolder(
  ctx: HostContext,
  ids: ShareIds,
  rootId: string,
  links: DecryptedLink[],
): Promise<void> {
  const queue: string[] = [rootId];
  const visited = new Set<string>();
  while (queue.length > 0 && visited.size < MAX_FOLDERS) {
    const folderId = queue.shift();
    if (!folderId || visited.has(folderId)) {
      continue;
    }
    visited.add(folderId);
    let nextUrl: string | undefined =
      `${API_BASE}/drives/${ids.cid.toLowerCase()}/items/${folderId}/children?%24top=200&ump=1${withAuth(ids)}`;
    while (nextUrl) {
      const { body } = await fetchJson<ChildrenResponse>(ctx, nextUrl, "children");
      for (const item of body.value ?? []) {
        if (item.folder && item.id) {
          queue.push(item.id);
          continue;
        }
        const directUrl = item["@content.downloadUrl"];
        if (!item.file || !directUrl) {
          continue;
        }
        links.push({
          url: directUrl,
          filename: itemLabel(item, item.id ?? "item"),
          ...(typeof item.size === "number" && item.size >= 0 ? { sizeBytes: item.size } : {}),
        });
      }
      const next = body["@odata.nextLink"];
      nextUrl = next ? apiUrl(next) : undefined;
    }
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "onedrive",
    name: "OneDrive",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const target = url.replace(/^http:\/\//i, "https://");
    let ids = shareIds(target);
    if (!ids) {
      const resp = await ctx.http.fetch(target);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("share not found on onedrive");
      }
      ids = shareIds(resp.finalUrl || "");
      if (!ids) {
        throw new Error("onedrive share link carried no item id");
      }
    }

    const rootUrl =
      `${API_BASE}/drives/${ids.cid.toLowerCase()}/items/${ids.resid}` +
      `?%24select=*&ump=1${withAuth(ids)}`;
    const { body: root } = await fetchJson<ItemResponse>(ctx, rootUrl, "item");

    const links: DecryptedLink[] = [];
    if (root.folder) {
      await crawlFolder(ctx, ids, root.id ?? ids.resid, links);
    } else if (root["@content.downloadUrl"]) {
      links.push({
        url: root["@content.downloadUrl"],
        filename: itemLabel(root, ids.resid),
        ...(typeof root.size === "number" && root.size >= 0 ? { sizeBytes: root.size } : {}),
      });
    }
    if (links.length === 0) {
      throw new Error("onedrive share has no downloadable files");
    }
    return { packageName: folderPath(root, ids.resid), links };
  },
});
