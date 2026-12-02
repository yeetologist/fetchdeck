import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CHANNEL_URL_RE = /^https?:\/\/(?:[a-z0-9]+\.)?ok\.ru\/video\/c(\d+)/i;
const PLAYLIST_URL_RE = /^https?:\/\/(?:[a-z0-9]+\.)?ok\.ru\/profile\/\d+\/video\/(c\d+)/i;

interface AlbumPage {
  readonly packageName: string;
  readonly videoIds: readonly string[];
  readonly titles: ReadonlyMap<string, string>;
}

function titleMap(page: string): Map<string, string> {
  const titles = new Map<string, string>();
  const pattern = /\/video\/(\d+)"[^>]*?\stitle="([^<>"]+)"/g;
  for (let match = pattern.exec(page); match !== null; match = pattern.exec(page)) {
    titles.set(match[1], decodeHtmlEntities(match[2]).trim());
  }
  return titles;
}

async function fetchAlbum(ctx: HostContext, url: string): Promise<AlbumPage> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("album not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ok.ru returned HTTP ${resp.status}`);
  }
  const channel = CHANNEL_URL_RE.exec(url);
  const playlist = PLAYLIST_URL_RE.exec(url);
  const albumName =
    (channel ? /class="album-info_name textWrap">([^<>"]+)/.exec(resp.text)?.[1] : undefined) ??
    (playlist ? /class="channel-panel_n ellip">([^<>"]+)</.exec(resp.text)?.[1] : undefined);
  const videoIds = [
    ...new Set(
      (resp.text.match(/\/video\/(\d+)/g) ?? []).map((link) => link.split("/").pop() ?? ""),
    ),
  ].filter((id) => id.length > 0);
  return {
    packageName: albumName
      ? decodeHtmlEntities(albumName).trim()
      : (channel?.[1] ?? playlist?.[1] ?? ""),
    videoIds,
    titles: titleMap(resp.text),
  };
}

/** Channel (`/video/c<id>`) and user playlist (`/profile/<id>/video/c<id>`) listings of ok.ru. */
export default defineDecrypterPlugin({
  manifest: {
    id: "okru-list",
    name: "Odnoklassniki Albums",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:[a-z0-9]+\\.)?ok\\.ru/video/c\\d+.*$",
      "^https?://(?:[a-z0-9]+\\.)?ok\\.ru/profile/\\d+/video/c\\d+.*$",
    ],
  },

  canHandle(url: string): boolean {
    return CHANNEL_URL_RE.test(url) || PLAYLIST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    // shortcut: only the first page of a channel/playlist is crawled; add the gwt pagination
    // loop (`POST /video/c<id>` with `st.lastelem`) when long albums matter.
    const album = await fetchAlbum(ctx, url);
    if (album.videoIds.length === 0) {
      throw new Error("no videos found in this ok.ru album");
    }
    const links: DecryptedLink[] = album.videoIds.map((id) => ({
      url: `https://ok.ru/video/${id}`,
      filename: `${album.titles.get(id) ?? id}.mp4`,
    }));
    return { packageName: album.packageName, links };
  },
});
