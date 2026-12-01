import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://cloud-api.yandex.com/v1/disk/public/resources";
const HOSTS = "(?:[a-z0-9-]+\\.)?disk\\.yandex\\.(?:net|com|ru)";
const PUBLIC_URL_RE = new RegExp(
  `^https?://${HOSTS}/(?:[^?#]*/)?(?:public/?(?:\\?hash=|#)|\\?hash=|\\?url=ya-disk-public%3A%2F%2F|d/[A-Za-z0-9_-]+|i/[A-Za-z0-9_-]+)`,
  "i",
);
const SHORT_URL_RE = new RegExp(`^https?://${HOSTS}/(?:d|i)/([A-Za-z0-9_-]+)`, "i");

interface PublicTarget {
  readonly key: string;
  readonly path: string;
}

interface DiskResource {
  readonly error?: string;
  readonly type?: string;
  readonly name?: string;
  readonly path?: string;
  readonly size?: number;
  readonly file?: string;
  readonly href?: string;
}

function splitKeyAndPath(hashWithPath: string): PublicTarget {
  const index = hashWithPath.indexOf(":/");
  if (index === -1) {
    return { key: hashWithPath, path: "/" };
  }
  return { key: hashWithPath.slice(0, index), path: hashWithPath.slice(index + 1) };
}

/** Public key (and inner path) of a disk.yandex link; `/d/` and `/i/` short links key the whole share. */
function parseTarget(url: string): PublicTarget | null {
  const docviewer = /[?&]url=ya-disk-public%3A%2F%2F([^&#]+)/i.exec(url);
  if (docviewer) {
    return splitKeyAndPath(decodeURIComponent(docviewer[1]));
  }
  const query = /[?&]hash=([^&#]+)/i.exec(url);
  if (query) {
    return splitKeyAndPath(decodeURIComponent(query[1]));
  }
  const fragment = /#(.+)$/.exec(url);
  if (fragment) {
    return splitKeyAndPath(decodeURIComponent(fragment[1]));
  }
  const short = SHORT_URL_RE.exec(url);
  if (short) {
    return { key: short[1], path: "/" };
  }
  return null;
}

async function fetchResource(ctx: HostContext, target: PublicTarget): Promise<DiskResource | null> {
  const url =
    `${API_BASE}?public_key=${encodeURIComponent(target.key)}` +
    `&path=${encodeURIComponent(target.path)}`;
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yandex disk api returned HTTP ${resp.status}`);
  }
  const resource = parseJsonObject<DiskResource>(resp.text, "yandex disk api");
  if (resource.error) {
    return null;
  }
  return resource;
}

async function fetchDownloadUrl(ctx: HostContext, target: PublicTarget): Promise<string> {
  const url =
    `${API_BASE}/download?public_key=${encodeURIComponent(target.key)}` +
    `&path=${encodeURIComponent(target.path)}`;
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("file not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yandex disk api returned HTTP ${resp.status}`);
  }
  const result = parseJsonObject<DiskResource>(resp.text, "yandex disk api");
  if (result.error || !result.href) {
    throw new Error("yandex disk did not return a download link");
  }
  return result.href;
}

export default defineHosterPlugin({
  manifest: {
    id: "yandex-disk",
    name: "Yandex Disk",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      `^https?://${HOSTS}/(?:(?:[^?#]*/)?public/?(?:\\?hash=|#)|\\?hash=|\\?url=ya-disk-public%3A%2F%2F|d/[A-Za-z0-9_-]+|i/[A-Za-z0-9_-]+).*$`,
    ],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return PUBLIC_URL_RE.test(url) && parseTarget(url) !== null;
  },

  async checkOnline(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid yandex disk url");
    }
    const resource = await fetchResource(ctx, target);
    if (!resource) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: resource.name,
      sizeBytes:
        typeof resource.size === "number" && Number.isFinite(resource.size)
          ? resource.size
          : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const target = parseTarget(url);
    if (!target) {
      throw new Error("invalid yandex disk url");
    }
    const resource = await fetchResource(ctx, target);
    if (!resource) {
      throw new Error("file not found");
    }
    if ((resource.type ?? "") === "dir") {
      throw new Error("this yandex disk link is a folder; crawl it with the folder decrypter");
    }
    const downloadUrl = resource.file ?? (await fetchDownloadUrl(ctx, target));
    return { url: downloadUrl, filename: resource.name };
  },
});
