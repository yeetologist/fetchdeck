import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SITE_URL_RE = /^https?:\/\/(?:www\.|m\.)?imgur\.com\//i;
const ALBUM_URL_RE = /^https?:\/\/(?:www\.|m\.)?imgur\.com\/(?:a|t\/[^/]+)\/([A-Za-z0-9]{5,7})/i;
const GALLERY_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?imgur\.com\/gallery\/(?:[a-zA-Z0-9-]+-)?([A-Za-z0-9]{5,7})/i;
const PAGE_URL_RE = /^https?:\/\/(?:www\.|m\.)?imgur\.com\/(?:gallery\/)?([A-Za-z0-9]{5,7})\/?$/i;

type JsonObject = Record<string, unknown>;

interface Item {
  readonly url: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** The site JSON carries `.jpg`-style extensions, occasionally with a query string. */
function normaliseExt(ext: string | undefined): string {
  const clean = (ext ?? "jpg").split("?")[0].replace(/^\.+/, "").toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(clean) ? clean : "jpg";
}

function itemsFrom(payload: unknown): Item[] {
  const images = isObject(payload) && Array.isArray(payload.images) ? payload.images : [];
  const items: Item[] = [];
  for (const entry of images) {
    if (!isObject(entry)) {
      continue;
    }
    const hash = str(entry.hash);
    if (!hash) {
      continue;
    }
    const ext = normaliseExt(str(entry.ext));
    const title = decodeHtmlEntities(str(entry.title) ?? "").trim();
    items.push({
      url: `https://i.imgur.com/${hash}.${ext}`,
      filename: title.length > 0 ? `${hash}_${title}.${ext}` : `${hash}.${ext}`,
      sizeBytes: num(entry.size),
    });
  }
  return items;
}

/** A gallery whose JSON is not a collection is a single image; the page carries its URL. */
async function singleFromPage(ctx: HostContext, pageId: string): Promise<Item> {
  const page = await ctx.http.fetch(`https://imgur.com/${pageId}`);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || page.status === 410) {
    throw new Error("image not found");
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`imgur returned HTTP ${page.status}`);
  }
  const direct =
    /<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i.exec(page.text)?.[1] ??
    /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(page.text)?.[1] ??
    /<link[^>]+rel="image_src"[^>]+href="([^"]+)"/i.exec(page.text)?.[1];
  if (!direct) {
    throw new Error("image not found");
  }
  const ext = /\.([a-z0-9]{2,5})(?:[?"]|$)/i.exec(direct)?.[1] ?? "jpg";
  return { url: direct, filename: `${pageId}.${ext}` };
}

/** Site JSON responses answer `{success, data}`; `data` is an object for collections. */
function collection(resp: { status: number; text: string }, label: string): Item[] | null {
  if (resp.status === 403 || resp.status === 404) {
    throw new Error("album not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`imgur returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<JsonObject>(resp.text, label);
  const data = body.data;
  if (!isObject(data)) {
    return null;
  }
  return itemsFrom(data);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "imgur",
    name: "Imgur",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.|m\\.)?imgur\\.com/(?:a/[A-Za-z0-9]{5,7}|t/[^/]+/[A-Za-z0-9]{5,7})",
      "^https?://(?:www\\.|m\\.)?imgur\\.com/gallery/(?:[a-zA-Z0-9-]+-)?[A-Za-z0-9]{5,7}",
      "^https?://(?:www\\.|m\\.)?imgur\\.com/(?:gallery/)?[A-Za-z0-9]{5,7}/?$",
    ],
  },

  canHandle(url: string): boolean {
    return SITE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const albumId = ALBUM_URL_RE.exec(url)?.[1];
    if (albumId) {
      const resp = await ctx.http.fetch(
        `https://imgur.com/ajaxalbums/getimages/${albumId}/hit.json?all=true`,
      );
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const items = collection(resp, "imgur album");
      if (!items) {
        throw new Error("album not found");
      }
      return { packageName: albumId, links: items };
    }

    const galleryId = GALLERY_URL_RE.exec(url)?.[1];
    if (galleryId) {
      const resp = await ctx.http.fetch(
        `https://imgur.com/gallery/${galleryId}/album_images/hit.json?all=true`,
      );
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const items = collection(resp, "imgur gallery");
      if (!items) {
        return { packageName: galleryId, links: [await singleFromPage(ctx, galleryId)] };
      }
      return { packageName: galleryId, links: items };
    }

    const pageId = PAGE_URL_RE.exec(url)?.[1];
    if (!pageId) {
      throw new Error("invalid imgur url");
    }
    return { packageName: pageId, links: [await singleFromPage(ctx, pageId)] };
  },
});
