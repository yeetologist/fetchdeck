import { parseJsonObject } from "../../lib/common.ts";
import { base64ToBytes } from "../../lib/mega.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:(?:www|[a-z]{2})\\.)?(?:linkbox\\.(?:to|zone|cloud|fun)|sharezweb\\.com|lbx\\.mobi)/(?:file|f-detail)/([a-z0-9]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
// shortcut: one API host for every alias domain, switch if the main domain moves again.
const API =
  "https://www.linkbox.to/api/file/detail?platform=web&pf=web&lan=en&needUser=1&needTpInfo=1&token=";

interface ItemInfo {
  readonly name?: string;
  readonly size?: number;
  readonly sub_type?: string;
  readonly url?: string;
}

/** Public ids are base64 of the internal id plus one trailing character; "fp" ids are used as is. */
function internalId(publicId: string): string {
  if (publicId.startsWith("fp")) {
    return publicId;
  }
  const bytes = base64ToBytes(publicId.slice(0, -1));
  return String.fromCharCode(...bytes);
}

async function fetchItem(ctx: HostContext, url: string): Promise<ItemInfo | null> {
  const publicId = URL_RE.exec(url)?.[1];
  if (!publicId) {
    return null;
  }
  const resp = await ctx.http.fetch(`${API}&itemId=${encodeURIComponent(internalId(publicId))}`, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Referer: "https://www.linkbox.cloud/",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`linkbox returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<{ data?: { itemInfo?: ItemInfo } | null }>(resp.text, "linkbox");
  return body.data?.itemInfo ?? null;
}

function filenameOf(item: ItemInfo): string | undefined {
  const name = item.name?.trim();
  if (!name) {
    return undefined;
  }
  const ext = item.sub_type?.trim();
  return ext && !name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${name}.${ext}` : name;
}

export default defineHosterPlugin({
  manifest: {
    id: "linkbox",
    name: "Linkbox",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const item = await fetchItem(ctx, url);
    return item
      ? { state: "online", filename: filenameOf(item), sizeBytes: item.size }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const item = await fetchItem(ctx, url);
    if (!item) {
      throw new Error("file not found on linkbox");
    }
    if (!item.url) {
      // shortcut: files without a public direct url need the file imported into an account first.
      throw new Error("linkbox: this file needs an account to download");
    }
    return { url: item.url, filename: filenameOf(item) };
  },
});
