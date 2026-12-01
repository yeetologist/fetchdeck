import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const USER_URL_RE =
  /^https?:\/\/(?:(?:next|app)\.)?photobucket\.com\/(?:u|user)\/([^/?#]+)(?:[/?#].*)?$/i;
const ALBUM_URL_RE =
  /^https?:\/\/(?:(?:next|app)\.)?photobucket\.com\/u\/([^/?#]+)\/a\/([a-f0-9-]+)(?:[/?#].*)?$/i;
const API_URL = "https://app.photobucket.com/api/graphql/v2";
const PAGE_SIZE = 40;
const MAX_PAGES = 25;

const QUERIES = {
  GetAllPublicAlbums:
    "query GetAllPublicAlbums($sortBy: Sorter!, $owner: String) { getAllPublicAlbums(sortBy: $sortBy, owner: $owner) { id title imageCount } }",
  GetPublicAlbumDetails:
    "query GetPublicAlbumDetails($albumId: String!, $owner: String, $password: String) { getPublicAlbumDetails(albumId: $albumId, owner: $owner, password: $password) { id title description nestedAlbumsCount imageCount } }",
  GetPublicAlbumImagesV2:
    "query GetPublicAlbumImagesV2($albumId: String!, $sortBy: Sorter, $scrollPointer: String, $pageSize: Int, $password: String) { getPublicAlbumImagesV2(albumId: $albumId, sortBy: $sortBy, scrollPointer: $scrollPointer, pageSize: $pageSize, password: $password) { scrollPointer items { id title originalFilename isVideoType originalImage { url size } } } }",
  GetPublicSubAlbumsV2:
    "query GetPublicSubAlbumsV2($albumId: String!, $sortBy: Sorter, $pageSize: Int, $scrollPointer: String, $nestedImagesCount: Int, $username: String) { getPublicSubAlbumsV2(albumId: $albumId, sortBy: $sortBy, pageSize: $pageSize, scrollPointer: $scrollPointer, nestedImagesCount: $nestedImagesCount, username: $username) { scrollPointer items { id title imageCount } } }",
} as const;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberField(source: JsonObject | undefined, key: string): number | undefined {
  const value = source?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function objects(source: unknown): JsonObject[] {
  return Array.isArray(source) ? source.filter(isObject) : [];
}

async function graphql(
  ctx: HostContext,
  operationName: keyof typeof QUERIES,
  variables: JsonObject,
): Promise<JsonObject> {
  const resp = await ctx.http.fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Accept: "*/*",
      "apollographql-client-name": "photobucket-web",
      "apollographql-client-version": "1.26.0",
      origin: "https://next.photobucket.com",
      referer: "https://next.photobucket.com/",
    },
    body: JSON.stringify({ operationName, variables, query: QUERIES[operationName] }),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("album not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`photobucket api returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("photobucket api returned invalid JSON");
  }
  if (!isObject(parsed) || "errors" in parsed) {
    throw new Error("album not found");
  }
  return parsed;
}

function dataOf(payload: JsonObject, key: string): JsonObject | undefined {
  const data = isObject(payload.data) ? payload.data : undefined;
  return isObject(data?.[key]) ? data[key] : undefined;
}

function arrayOf(payload: JsonObject, key: string): JsonObject[] {
  const data = isObject(payload.data) ? payload.data : undefined;
  return objects(data?.[key]);
}

function albumUrl(user: string, albumId: string): string {
  return `https://photobucket.com/u/${user}/a/${albumId}`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "photobucket-album",
    name: "Photobucket Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:(?:next|app)\\.)?photobucket\\.com/(?:u/[^/?#]+(?:/a/[a-f0-9-]+)?|user/[^/?#]+)(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return ALBUM_URL_RE.test(url) || USER_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const album = ALBUM_URL_RE.exec(url);
    if (album) {
      return crawlAlbum(ctx, album[1], album[2]);
    }
    const user = USER_URL_RE.exec(url)?.[1];
    if (!user) {
      throw new Error("invalid photobucket url");
    }
    const payload = await graphql(ctx, "GetAllPublicAlbums", {
      sortBy: { field: "TITLE", desc: false },
      owner: user,
    });
    // `getAllPublicAlbums` returns the albums directly, without an `items` wrapper.
    const entries = arrayOf(payload, "getAllPublicAlbums");
    if (entries.length === 0) {
      throw new Error("user has no public albums");
    }
    return entries
      .map((entry) => stringField(entry, "id"))
      .filter((id) => id !== undefined)
      .map((id) => albumUrl(user, id));
  },
});

async function crawlAlbum(
  ctx: HostContext,
  user: string,
  albumId: string,
): Promise<{
  packageName?: string;
  links: { url: string; filename?: string; sizeBytes?: number }[];
}> {
  const info = dataOf(
    await graphql(ctx, "GetPublicAlbumDetails", { albumId, owner: user }),
    "getPublicAlbumDetails",
  );
  if (!info) {
    throw new Error("album not found");
  }
  const imageCount = numberField(info, "imageCount") ?? 0;
  const nestedCount = numberField(info, "nestedAlbumsCount") ?? 0;
  if (imageCount === 0 && nestedCount === 0) {
    throw new Error("album is empty");
  }

  const links: { url: string; filename?: string; sizeBytes?: number }[] = [];
  let scrollPointer: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const images = dataOf(
      await graphql(ctx, "GetPublicAlbumImagesV2", {
        albumId,
        pageSize: PAGE_SIZE,
        sortBy: page === 0 ? null : { field: "DATE", desc: true },
        scrollPointer: scrollPointer ?? null,
        password: "",
      }),
      "getPublicAlbumImagesV2",
    );
    for (const item of objects(images?.items)) {
      const media = isObject(item.originalImage) ? item.originalImage : undefined;
      const mediaUrl = stringField(media, "url");
      if (mediaUrl) {
        links.push({
          url: mediaUrl,
          filename: stringField(item, "originalFilename") ?? stringField(item, "title"),
          sizeBytes: numberField(media, "size"),
        });
      }
    }
    scrollPointer = stringField(images ?? undefined, "scrollPointer");
    if (!scrollPointer || links.length >= imageCount) {
      break;
    }
  }

  if (nestedCount > 0) {
    let subPointer: string | undefined;
    let found = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const subAlbums = dataOf(
        await graphql(ctx, "GetPublicSubAlbumsV2", {
          albumId,
          nestedImagesCount: 0,
          pageSize: 14,
          scrollPointer: subPointer ?? null,
          sortBy: { field: "TITLE", desc: false },
          username: user,
        }),
        "getPublicSubAlbumsV2",
      );
      const items = objects(subAlbums?.items);
      for (const item of items) {
        const id = stringField(item, "id");
        if (id) {
          links.push({ url: albumUrl(user, id) });
        }
      }
      found += items.length;
      subPointer = stringField(subAlbums ?? undefined, "scrollPointer");
      if (!subPointer || found >= nestedCount) {
        break;
      }
    }
  }

  const title = stringField(info, "title");
  return {
    packageName: title ? `${user}/${title}` : user,
    links,
  };
}
