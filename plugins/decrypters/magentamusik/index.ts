import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PAGE_URL_RE = /^https?:\/\/(?:www\.)?(?:magenta-musik-360|magentamusik)\.de\/([^?#]*)/i;
const ID_IN_URL_RE = /-(\d{10,})(?:-\d+)?$/;
const EXCLUDED_PREFIXES = ["artists", "collection", "genre", "uploads"];
const PLAYER_VERSION = "58935";
const DETAILS_VERSION_FALLBACK = "58938";
const API_BASE = "https://wcps.t-online.de/cvss/magentamusic/vodclient/v2";

interface Representation {
  readonly type?: string;
  readonly quality?: string;
  readonly contentPackages?: readonly { readonly media?: { readonly href?: string } }[];
}

interface PlayerResponse {
  readonly content?: {
    readonly feature?: {
      readonly metadata?: { readonly title?: string; readonly originalTitle?: string };
      readonly representations?: readonly Representation[];
    };
  };
}

async function readPage(ctx: HostContext, url: string): Promise<string | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`magentamusik page returned HTTP ${resp.status}`);
  }
  return resp.text;
}

interface Asset {
  readonly itemId: string;
  readonly detailsVersion: string;
}

async function findAsset(ctx: HostContext, url: string): Promise<Asset | null> {
  const direct = ID_IN_URL_RE.exec(url)?.[1];
  if (direct) {
    return { itemId: direct, detailsVersion: DETAILS_VERSION_FALLBACK };
  }
  const html = await readPage(ctx, url);
  if (html === null) {
    return null;
  }
  const detailsVersion =
    /odplayer%2Fv3%2Fseriesdetails%2F(\d+)%2F\d+/.exec(html)?.[1] ?? DETAILS_VERSION_FALLBACK;
  const itemId =
    /class="dtag-web-player o-video__player"[^>]*data-asset-id="[A-Z_]*(\d+)"/i.exec(html)?.[1] ??
    /"assetId"\s*:\s*"DMM_MOVIE_(\d+)"/i.exec(html)?.[1];
  return itemId ? { itemId, detailsVersion } : null;
}

async function readPlayer(ctx: HostContext, asset: Asset): Promise<PlayerResponse | null> {
  const referer = `${API_BASE}/assetdetails/${asset.detailsVersion}/DMM_MOVIE_${asset.itemId}`;
  const url = `${API_BASE}/player/${PLAYER_VERSION}/${asset.itemId}/Main%20Movie?referrer=${encodeURIComponent(referer)}`;
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`magentamusik player returned HTTP ${resp.status}`);
  }
  return parseJsonObject<PlayerResponse>(resp.text, "magentamusik player");
}

/** The representation page is a SMIL document whose `src` is the HLS master playlist. */
async function readHlsUrl(ctx: HostContext, href: string): Promise<string> {
  const resp = await ctx.http.fetch(href);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`magentamusik stream page returned HTTP ${resp.status}`);
  }
  const raw = /src\s*=\s*"(https?:\/\/[^"]*m3u8[^"]*)"/i.exec(resp.text)?.[1];
  if (!raw) {
    throw new Error("magentamusik stream page has no m3u8");
  }
  return decodeHtmlEntities(raw);
}

function selectedRepresentations(
  representations: readonly Representation[],
): readonly Representation[] {
  const usable = representations.filter(
    (rep) =>
      (rep.type ?? "").toLowerCase() === "hlsstreaming" && rep.contentPackages?.[0]?.media?.href,
  );
  // VR variants are opt-in; when a title only exists as VR it is still taken.
  const flat = usable.filter((rep) => (rep.quality ?? "").toUpperCase() !== "VR");
  return flat.length > 0 ? flat : usable;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "magentamusik",
    name: "Magenta Musik",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      // Rust `regex` has no lookahead: the `artists|collection|genre|uploads` exclusion lives in
      // `canHandle`.
      "^https?://(?:www\\.)?(?:magenta-musik-360|magentamusik)\\.de/[\\w\\-/]+",
    ],
  },

  canHandle(url: string): boolean {
    const path = PAGE_URL_RE.exec(url)?.[1];
    if (path === undefined) {
      return false;
    }
    const first = path.split("/")[0].toLowerCase();
    return !EXCLUDED_PREFIXES.includes(first);
  },

  async decryptLinks(ctx, url) {
    const asset = await findAsset(ctx, url);
    if (!asset) {
      throw new Error("magentamusik item not found");
    }
    const player = await readPlayer(ctx, asset);
    const feature = player?.content?.feature;
    const title = feature?.metadata?.title;
    if (!feature || !title) {
      throw new Error("magentamusik item not found");
    }
    const titleComplete = `${title}-${feature.metadata?.originalTitle ?? asset.itemId}`;
    const links: { url: string; filename: string }[] = [];
    for (const rep of selectedRepresentations(feature.representations ?? [])) {
      const href = rep.contentPackages?.[0]?.media?.href;
      if (!href) {
        continue;
      }
      const quality = rep.quality ?? "unknown";
      links.push({
        url: await readHlsUrl(ctx, href),
        filename: safeName(`${titleComplete}_${quality}`, `magentamusik-${asset.itemId}`, ".mp4"),
      });
    }
    if (links.length === 0) {
      throw new Error("magentamusik item has no HLS stream");
    }
    return { packageName: titleComplete, links };
  },
});
