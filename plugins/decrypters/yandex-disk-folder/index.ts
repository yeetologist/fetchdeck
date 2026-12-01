import { parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://cloud-api.yandex.com/v1/disk/public/resources";
const HOSTS =
  "(?:[a-z0-9-]+\\.)?(?:disk\\.yandex\\.(?:net|com|com\\.tr|ru|ua|kz)|yandex\\.(?:net|com|com\\.tr|ru|ua|kz)|yadi\\.sk|yadisk\\.cc)";
const PUBLIC_URL_RE = new RegExp(
  `^https?://${HOSTS}/(?:[^?#]*/)?(?:public/?(?:\\?hash=|#)|mail/\\?hash=|d/[A-Za-z0-9_-]+|i/[A-Za-z0-9_-]+|\\?url=ya-disk-public%3A%2F%2F)`,
  "i",
);
const SHORT_URL_RE = new RegExp(`^https?://${HOSTS}/(?:d|i)/[A-Za-z0-9_-]+`, "i");
const PAGE_HASH_RE = /"hash"\s*:\s*"([^"]+)"/;
const PAGE_SIZE = 200;

interface DiskEntry {
  readonly type?: string;
  readonly name?: string;
  readonly path?: string;
  readonly public_key?: string;
  readonly size?: number;
  readonly file?: string;
  readonly sizes?: readonly { readonly name?: string; readonly url?: string }[];
}

interface DiskListing extends DiskEntry {
  readonly href?: string;
  readonly error?: string;
  readonly _embedded?: {
    readonly total?: number;
    readonly items?: readonly DiskEntry[];
  };
}

interface DecryptedFile {
  readonly url: string;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function stripPath(hash: string): string {
  const index = hash.indexOf(":/");
  return index === -1 ? hash : hash.slice(0, index);
}

function pathFromHash(hash: string): string {
  const index = hash.indexOf(":/");
  return index === -1 ? "/" : hash.slice(index + 1);
}

async function fetchListing(ctx: HostContext, url: string): Promise<DiskListing> {
  const resp = await ctx.http.fetch(url, {
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("yandex disk resource not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yandex disk api returned HTTP ${resp.status}`);
  }
  const listing = parseJsonObject<DiskListing>(resp.text, "yandex disk api");
  if (listing.error) {
    throw new Error("yandex disk resource not found");
  }
  return listing;
}

/** Public key of a `/d/` or `/i/` short link is embedded in the page. */
async function shortLinkHash(ctx: HostContext, url: string): Promise<string> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("yandex disk resource not found");
  }
  const match = PAGE_HASH_RE.exec(resp.text);
  if (!match) {
    throw new Error("could not find the public key on this yandex disk page");
  }
  return match[1];
}

async function hashFromUrl(ctx: HostContext, url: string): Promise<string> {
  const docviewer = /[?&]url=ya-disk-public%3A%2F%2F([^&#]+)/i.exec(url);
  if (docviewer) {
    return decodeURIComponent(docviewer[1]);
  }
  const query = /[?&]hash=([^&#]+)/i.exec(url);
  if (query) {
    return decodeURIComponent(query[1]);
  }
  const fragment = /#(.+)$/.exec(url);
  if (fragment) {
    return decodeURIComponent(fragment[1]);
  }
  if (SHORT_URL_RE.test(url)) {
    return shortLinkHash(ctx, url);
  }
  throw new Error("invalid yandex disk public url");
}

function directUrl(entry: DiskEntry): string | undefined {
  if (entry.file) {
    return entry.file;
  }
  // Preview sizes are ordered best first; ORIGINAL is the untouched upload.
  const original = entry.sizes?.find((size) => (size.name ?? "").toUpperCase() === "ORIGINAL");
  return original?.url ?? entry.sizes?.[0]?.url;
}

async function fileLink(
  ctx: HostContext,
  entry: DiskEntry,
  publicKey: string,
): Promise<DecryptedFile> {
  let url = directUrl(entry);
  if (!url) {
    const api =
      `${API_BASE}/download?public_key=${encodeURIComponent(entry.public_key ?? publicKey)}` +
      `&path=${encodeURIComponent(entry.path ?? "/")}`;
    url = (await fetchListing(ctx, api)).href;
  }
  if (!url) {
    throw new Error("yandex disk did not return a download link");
  }
  return {
    url,
    filename: entry.name,
    sizeBytes: typeof entry.size === "number" ? entry.size : undefined,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "yandex-disk-folder",
    name: "Yandex Disk",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      `^https?://${HOSTS}/(?:(?:[^?#]*/)?public/?(?:\\?hash=|#)|mail/\\?hash=|d/[A-Za-z0-9_-]+|i/[A-Za-z0-9_-]+|\\?url=ya-disk-public%3A%2F%2F).*$`,
    ],
  },

  canHandle(url: string): boolean {
    return PUBLIC_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const hashWithPath = await hashFromUrl(ctx, url);
    const publicKey = stripPath(hashWithPath);
    const links: DecryptedFile[] = [];
    const path = pathFromHash(hashWithPath);
    let folderName = splitOriginAndPath(url)?.path.split("/").pop() ?? "";

    let offset = 0;
    for (;;) {
      const api =
        `${API_BASE}?limit=${PAGE_SIZE}&offset=${offset}` +
        `&public_key=${encodeURIComponent(publicKey)}&path=${encodeURIComponent(path)}`;
      const listing = await fetchListing(ctx, api);

      if ((listing.type ?? "") !== "dir") {
        links.push(await fileLink(ctx, listing, publicKey));
        return { links };
      }
      folderName = (listing.name ?? folderName).trim();
      const items = listing._embedded?.items ?? [];
      for (const item of items) {
        if ((item.type ?? "") === "dir") {
          const nested = `${item.public_key ?? publicKey}:${item.path ?? ""}`;
          links.push({
            url: `https://disk.yandex.com/public?hash=${encodeURIComponent(nested)}`,
            filename: item.name,
          });
          continue;
        }
        links.push(await fileLink(ctx, item, publicKey));
      }
      offset += items.length;
      if (items.length < PAGE_SIZE || offset >= (listing._embedded?.total ?? 0)) {
        break;
      }
    }

    return { packageName: folderName.length > 0 ? folderName : undefined, links };
  },
});
