import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ALBUM_URL_PATTERN =
  "^https?://(?:www\\.)?icloud\\.com/sharedalbum/(?:[A-Za-z-]+/)?#([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const ALBUM_URL_RE = new RegExp(ALBUM_URL_PATTERN, "i");
const DEFAULT_HOST = "p135-sharedstreams.icloud.com";

interface DerivativeEntry {
  readonly checksum?: string;
  readonly fileSize?: number | string;
}

interface PhotoEntry {
  readonly photoGuid?: string;
  readonly mediaAssetType?: string;
  readonly derivatives?: Readonly<Record<string, DerivativeEntry>>;
}

interface WebstreamResponse {
  readonly "X-Apple-MMe-Host"?: string;
  readonly streamName?: string;
  readonly userFirstName?: string;
  readonly userLastName?: string;
  readonly photos?: readonly PhotoEntry[];
}

interface AssetItem {
  readonly url_location?: string;
  readonly url_path?: string;
}

interface WebassetResponse {
  readonly items?: Readonly<Record<string, AssetItem>>;
}

function parseSize(value: number | string | undefined): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return 0;
}

function filenameFromAssetUrl(url: string, fallback: string): string {
  const pathPart = url.split("?")[0] ?? "";
  const seg = pathPart.slice(pathPart.lastIndexOf("/") + 1);
  if (!seg) {
    return fallback;
  }
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

async function postSharedStream<T>(
  ctx: HostContext,
  initialHost: string,
  path: string,
  body: string,
): Promise<{ host: string; data: T }> {
  let host = initialHost;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resp = await ctx.http.fetch(`https://${host}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Referer: "https://www.icloud.com/sharedalbum/",
      },
      body,
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("shared album not found");
    }
    if (resp.status !== 200 && resp.status !== 330) {
      throw new Error(`icloud sharedstreams returned HTTP ${resp.status}`);
    }
    const parsed = parseJsonObject<T & { readonly "X-Apple-MMe-Host"?: string }>(
      resp.text,
      "icloud sharedstreams",
    );
    const redirectedHost = parsed["X-Apple-MMe-Host"];
    if (typeof redirectedHost === "string" && redirectedHost.length > 0 && attempt === 0) {
      host = redirectedHost;
      continue;
    }
    return { host, data: parsed };
  }
  throw new Error("icloud sharedstreams redirect loop");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "icloud-album",
    name: "iCloud Shared Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [ALBUM_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return ALBUM_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = ALBUM_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid icloud shared album url");
    }
    const albumId = match[1];

    const { host, data: stream } = await postSharedStream<WebstreamResponse>(
      ctx,
      DEFAULT_HOST,
      `/${albumId}/sharedstreams/webstream`,
      JSON.stringify({ streamCtag: null }),
    );

    const photos = stream.photos ?? [];
    if (photos.length === 0) {
      throw new Error("shared album is empty");
    }

    const bestByChecksum = new Map<
      string,
      { readonly guid: string; readonly sizeBytes: number; readonly ext: string }
    >();
    const photoGuids: string[] = [];
    const derivativesPayload: Record<string, string[]> = {};

    for (const photo of photos) {
      if (!photo.photoGuid || !photo.derivatives) {
        continue;
      }
      let bestChecksum: string | undefined;
      let bestSize = 0;
      for (const entry of Object.values(photo.derivatives)) {
        const size = parseSize(entry?.fileSize);
        if (entry?.checksum && size >= bestSize) {
          bestSize = size;
          bestChecksum = entry.checksum;
        }
      }
      if (!bestChecksum) {
        continue;
      }
      photoGuids.push(photo.photoGuid);
      derivativesPayload[photo.photoGuid] = [bestChecksum];
      bestByChecksum.set(bestChecksum, {
        guid: photo.photoGuid,
        sizeBytes: bestSize,
        ext: photo.mediaAssetType?.toLowerCase() === "video" ? ".mp4" : ".jpg",
      });
    }

    if (photoGuids.length === 0) {
      throw new Error("no downloadable items in shared album");
    }

    const { data: assets } = await postSharedStream<WebassetResponse>(
      ctx,
      host,
      `/${albumId}/sharedstreams/webasseturls`,
      JSON.stringify({ photoGuids, derivatives: derivativesPayload }),
    );

    const items = assets.items ?? {};
    const links: DecryptedLink[] = [];
    for (const [checksum, meta] of bestByChecksum) {
      const item = items[checksum];
      if (!item?.url_location || !item?.url_path) {
        continue;
      }
      const assetUrl = `https://${item.url_location}${item.url_path}`;
      links.push({
        url: assetUrl,
        filename: filenameFromAssetUrl(assetUrl, `${meta.guid}${meta.ext}`),
        sizeBytes: meta.sizeBytes > 0 ? meta.sizeBytes : undefined,
      });
    }

    if (links.length === 0) {
      throw new Error("no asset urls returned by icloud");
    }

    const owner = [stream.userFirstName, stream.userLastName].filter(Boolean).join(" ").trim();
    const title = stream.streamName?.trim();
    const packageName = owner && title ? `${owner} - ${title}` : title || albumId;

    return { packageName, links };
  },
});
