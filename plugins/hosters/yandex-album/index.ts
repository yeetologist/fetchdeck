import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ALBUM_URL_RE = /^https?:\/\/yadi\.sk\/a\/[A-Za-z0-9_-]+\/([a-f0-9]{24})/i;
const MODELS_RE = /<script id="models-client" type="application\/json">([\s\S]*?)<\/script>/;
const OFFLINE_MARKERS = [
  'class="not-found-public__caption"',
  'class="error__icon error__icon_blocked"',
  '_file-blocked"',
  "A complaint was received regarding this file",
  "File blocked",
];
const MODELS_ENDPOINT = "https://disk.yandex.ru/album-models/?_m=do-get-resource-url";

interface SizeVersion {
  readonly name?: string;
  readonly url?: string;
}

interface Resource {
  readonly item_id?: string;
  readonly name?: string;
  readonly error?: string;
  readonly meta?: {
    readonly size?: number;
    readonly sizes?: readonly SizeVersion[];
  };
}

interface ModelsEntry {
  readonly model?: string;
  readonly data?: { readonly resources?: readonly Resource[] };
}

interface AlbumPage {
  readonly offline: boolean;
  readonly resources: readonly Resource[];
  readonly publicKey?: string;
  readonly sk?: string;
}

function itemId(url: string): string | null {
  const match = ALBUM_URL_RE.exec(url);
  return match ? match[1].toLowerCase() : null;
}

/** `//cdn…` protocol-relative photo/video URLs of the album page. */
function absolute(url: string): string {
  return url.startsWith("//") ? `https:${url}` : url;
}

function pickVersion(resource: Resource): string | null {
  let fallback: string | null = null;
  for (const version of resource.meta?.sizes ?? []) {
    if (typeof version.url !== "string" || version.url.length === 0) {
      continue;
    }
    if ((version.name ?? "").toUpperCase() === "ORIGINAL") {
      return absolute(version.url);
    }
    fallback ??= absolute(version.url);
  }
  return fallback;
}

function findResource(resources: readonly Resource[], id: string): Resource | null {
  return resources.find((resource) => String(resource.item_id ?? "").toLowerCase() === id) ?? null;
}

async function fetchAlbum(ctx: HostContext, url: string): Promise<AlbumPage> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // The share page answers 500 for deleted albums.
  if (
    resp.status === 404 ||
    resp.status === 500 ||
    OFFLINE_MARKERS.some((m) => resp.text.includes(m))
  ) {
    return { offline: true, resources: [] };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yandex album returned HTTP ${resp.status}`);
  }
  const json = MODELS_RE.exec(resp.text)?.[1];
  if (!json) {
    return { offline: false, resources: [] };
  }
  let models: readonly ModelsEntry[];
  try {
    const parsed: unknown = JSON.parse(decodeHtmlEntities(json));
    models = Array.isArray(parsed) ? (parsed as readonly ModelsEntry[]) : [];
  } catch {
    throw new Error("yandex album returned invalid page JSON");
  }
  const resources = models.find((entry) => entry.model === "resources")?.data?.resources ?? [];
  return {
    offline: false,
    resources,
    publicKey: /"public_key"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1],
    sk: /"sk"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1],
  };
}

/** Rare video case: the page model has no size list, so the album API is asked for the file URL. */
async function fetchModelUrl(
  ctx: HostContext,
  page: AlbumPage,
  id: string,
): Promise<string | null> {
  if (!page.publicKey || !page.sk) {
    return null;
  }
  const body =
    `_model.0=do-get-resource-url&id.0=${encodeURIComponent(`/album/${page.publicKey}:${id}`)}` +
    `&idClient=undefined${Date.now()}&version=77.3&sk=${encodeURIComponent(page.sk)}`;
  const resp = await ctx.http.fetch(MODELS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (resp.status < 200 || resp.status >= 300) {
    return null;
  }
  const file = /"file"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1];
  return file ? absolute(file.replace(/\\\//g, "/")) : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "yandex-album",
    name: "Yandex Photo Albums",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://yadi\\.sk/a/[A-Za-z0-9_-]+/[a-f0-9]{24}.*$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return ALBUM_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const id = itemId(url);
    if (!id) {
      throw new Error("invalid yandex album url");
    }
    const page = await fetchAlbum(ctx, url);
    if (page.offline) {
      return { state: "offline" };
    }
    const resource = findResource(page.resources, id);
    if (!resource) {
      // The album is public but this item is not in the first page model.
      return { state: "unknown" };
    }
    return {
      state: "online",
      filename: resource.name,
      sizeBytes:
        typeof resource.meta?.size === "number" && Number.isFinite(resource.meta.size)
          ? resource.meta.size
          : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const id = itemId(url);
    if (!id) {
      throw new Error("invalid yandex album url");
    }
    const page = await fetchAlbum(ctx, url);
    if (page.offline) {
      throw new Error("album not found");
    }
    const resource = findResource(page.resources, id);
    const direct = resource ? pickVersion(resource) : null;
    const filename = resource?.name;
    const stream = direct ?? (await fetchModelUrl(ctx, page, id));
    if (!stream) {
      throw new Error("album item not found");
    }
    return { url: stream, filename };
  },
});
