import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SET_URL_RE = /^https?:\/\/(?:www\.)?flickr\.com\/photos\/([^/]+)\/(?:sets|albums)\/(\d+)/i;
const GALLERY_URL_RE = /^https?:\/\/(?:www\.)?flickr\.com\/photos\/([^/]+)\/galleries\/(\d+)/i;
const GROUP_URL_RE = /^https?:\/\/(?:www\.)?flickr\.com\/groups\/([^/?#]+)/i;
const USER_URL_RE = /^https?:\/\/(?:www\.)?flickr\.com\/photos\/([^/?#]+)\/?(?:[?#].*)?$/i;
const API_BASE = "https://api.flickr.com/services/rest";
const FALLBACK_API_KEY = "d4164f487cc0c73caae134d4644b3410";
const PER_PAGE = 500;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nested(
  source: JsonObject | undefined,
  ...path: readonly string[]
): JsonObject | undefined {
  let current: unknown = source;
  for (const key of path) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[key];
  }
  return isObject(current) ? current : undefined;
}

/** `12345@N04` style ids are already the API id; names need one lookup call. */
function looksLikeInternalId(value: string): boolean {
  return /^\d+@N\d+$/i.test(value);
}

async function apiCall(
  ctx: HostContext,
  params: Readonly<Record<string, string>>,
): Promise<JsonObject> {
  const query = Object.entries({
    ...params,
    api_key: FALLBACK_API_KEY,
    format: "json",
    nojsoncallback: "1",
  })
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  const resp = await ctx.http.fetch(`${API_BASE}?${query}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`flickr API returned HTTP ${resp.status}`);
  }
  return parseJsonObject<JsonObject>(resp.text, "flickr");
}

async function internalUserId(ctx: HostContext, username: string): Promise<string> {
  if (looksLikeInternalId(username)) {
    return username;
  }
  const entries = await apiCall(ctx, {
    method: "flickr.urls.lookupUser",
    url: `https://www.flickr.com/photos/${username}/`,
  });
  const id = textField(nested(entries, "user"), "id");
  if (!id) {
    throw new Error(`flickr user ${username} not found`);
  }
  return id;
}

async function internalGroupId(ctx: HostContext, group: string): Promise<string> {
  if (looksLikeInternalId(group)) {
    return group;
  }
  const entries = await apiCall(ctx, {
    method: "flickr.urls.lookupGroup",
    url: `https://www.flickr.com/groups/${group}/`,
  });
  const id = textField(nested(entries, "group"), "id");
  if (!id) {
    throw new Error(`flickr group ${group} not found`);
  }
  return id;
}

interface Page {
  readonly photos: readonly JsonObject[];
  readonly pages: number;
}

function pageOf(entries: JsonObject, mapName: string): Page {
  const container = isObject(entries[mapName]) ? entries[mapName] : undefined;
  const raw = container?.photo;
  const photos = Array.isArray(raw) ? raw.filter(isObject) : raw && isObject(raw) ? [raw] : [];
  const pages = Number(container?.pages ?? 1);
  return { photos, pages: Number.isFinite(pages) && pages > 0 ? pages : 1 };
}

/** Every page of one listing; `first` already holds page 1 when it was fetched together with the info call. */
async function allPages(
  ctx: HostContext,
  params: Readonly<Record<string, string>>,
  mapName: string,
  first: JsonObject | null,
): Promise<readonly JsonObject[]> {
  const photos: JsonObject[] = [];
  const firstPage = pageOf(first ?? (await apiCall(ctx, params)), mapName);
  photos.push(...firstPage.photos);
  let totalPages = firstPage.pages;
  let page = 1;
  while (page < totalPages) {
    page += 1;
    const entries = await apiCall(ctx, { ...params, page: String(page) });
    const parsed = pageOf(entries, mapName);
    photos.push(...parsed.photos);
    totalPages = parsed.pages;
  }
  return photos;
}

function ownerUrl(photo: JsonObject, fallback: string): string {
  return textField(photo, "pathalias") ?? textField(photo, "owner") ?? fallback;
}

function photoLinks(photos: readonly JsonObject[], fallbackUser: string): DecryptedLink[] {
  const links: DecryptedLink[] = [];
  for (const photo of photos) {
    const id = photo.id === undefined ? undefined : String(photo.id);
    if (!id) {
      continue;
    }
    links.push({ url: `https://www.flickr.com/photos/${ownerUrl(photo, fallbackUser)}/${id}` });
  }
  return links;
}

type Listing =
  | { readonly kind: "set"; readonly user: string; readonly id: string }
  | { readonly kind: "gallery"; readonly user: string; readonly id: string }
  | { readonly kind: "group"; readonly name: string }
  | { readonly kind: "user"; readonly name: string };

function parseListing(url: string): Listing | null {
  const set = SET_URL_RE.exec(url);
  if (set) {
    return { kind: "set", user: set[1], id: set[2] };
  }
  const gallery = GALLERY_URL_RE.exec(url);
  if (gallery) {
    return { kind: "gallery", user: gallery[1], id: gallery[2] };
  }
  const group = GROUP_URL_RE.exec(url);
  if (group) {
    return { kind: "group", name: group[1] };
  }
  const user = USER_URL_RE.exec(url);
  // `/photos/<user>/<numeric id>` is a single photo and belongs to the hoster plugin.
  return user && !/^\d+$/.test(user[1]) ? { kind: "user", name: user[1] } : null;
}

async function crawlSet(
  ctx: HostContext,
  listing: Extract<Listing, { kind: "set" }>,
): Promise<{ title: string; photos: readonly JsonObject[] }> {
  const info = await apiCall(ctx, { method: "flickr.photosets.getInfo", photoset_id: listing.id });
  const set = isObject(info.photoset) ? info.photoset : undefined;
  const title = textField(nested(set, "title"), "_content") ?? listing.id;
  const photos = await allPages(
    ctx,
    { method: "flickr.photosets.getPhotos", photoset_id: listing.id, per_page: String(PER_PAGE) },
    "photoset",
    null,
  );
  return { title, photos };
}

async function crawlGallery(
  ctx: HostContext,
  listing: Extract<Listing, { kind: "gallery" }>,
): Promise<{ title: string; photos: readonly JsonObject[] }> {
  const params = {
    method: "flickr.galleries.getPhotos",
    gallery_id: listing.id,
    per_page: String(PER_PAGE),
  };
  // The info flag is only valid on the first request; later pages must not repeat it.
  const first = await apiCall(ctx, { ...params, get_gallery_info: "1" });
  const gallery = nested(first, "gallery");
  const title =
    textField(nested(gallery, "title"), "_content") ?? textField(gallery, "title") ?? listing.id;
  const photos = await allPages(ctx, params, "photos", first);
  return { title, photos };
}

async function crawlGroup(
  ctx: HostContext,
  listing: Extract<Listing, { kind: "group" }>,
): Promise<{ title: string; photos: readonly JsonObject[] }> {
  const params = {
    method: "flickr.groups.pools.getPhotos",
    group_id: await internalGroupId(ctx, listing.name),
    per_page: String(PER_PAGE),
  };
  const first = await apiCall(ctx, { ...params, get_group_info: "1" });
  const title = textField(nested(first, "group"), "name") ?? listing.name;
  const photos = await allPages(ctx, params, "photos", first);
  return { title, photos };
}

async function crawlUser(
  ctx: HostContext,
  listing: Extract<Listing, { kind: "user" }>,
): Promise<{ title: string; photos: readonly JsonObject[] }> {
  const userId = await internalUserId(ctx, listing.name);
  const photos = await allPages(
    ctx,
    { method: "flickr.people.getPublicPhotos", user_id: userId, per_page: String(PER_PAGE) },
    "photos",
    null,
  );
  return { title: listing.name, photos };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "flickr-albums",
    name: "Flickr Albums",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?flickr\\.com/photos/[^/]+/(?:sets|albums)/\\d+.*$",
      "^https?://(?:www\\.)?flickr\\.com/photos/[^/]+/galleries/\\d+.*$",
      "^https?://(?:www\\.)?flickr\\.com/groups/[^/?#]+.*$",
      "^https?://(?:www\\.)?flickr\\.com/photos/[^/?#]+/?(?:[?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return parseListing(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const listing = parseListing(url);
    if (!listing) {
      throw new Error("invalid flickr url");
    }
    // shortcut: favorites and the per-user album index (`/photos/<user>/albums/`) are not crawled yet.
    const crawled =
      listing.kind === "set"
        ? await crawlSet(ctx, listing)
        : listing.kind === "gallery"
          ? await crawlGallery(ctx, listing)
          : listing.kind === "group"
            ? await crawlGroup(ctx, listing)
            : await crawlUser(ctx, listing);
    if (crawled.photos.length === 0) {
      throw new Error("flickr listing is empty");
    }
    const fallbackUser =
      listing.kind === "set" || listing.kind === "gallery" ? listing.user : "flickr";
    return {
      packageName: `${listing.kind === "set" ? "Set" : listing.kind === "gallery" ? "Gallery" : listing.kind === "group" ? "Groups" : "User"} - ${crawled.title}`,
      links: photoLinks(crawled.photos, fallbackUser),
    };
  },
});
