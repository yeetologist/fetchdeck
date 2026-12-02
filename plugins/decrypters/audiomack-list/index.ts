import {
  fetchMediaPage,
  fetchResults,
  isObject,
  parseSong,
  stringField,
} from "../../lib/audiomack.ts";
import { decodeHtmlEntities } from "../../lib/common.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const LIST_URL_RE =
  /^https?:\/\/(?:www\.)?audiomack\.com\/(?:[A-Za-z0-9_-]+\/(?:album|playlist)\/[A-Za-z0-9_-]+|(?:embed\d-)?(?:album|playlist)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+)(?:[/?#].*)?$/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "audiomack-list",
    name: "Audiomack Album/Playlist",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?audiomack\\.com/(?:[A-Za-z0-9_-]+/(?:album|playlist)/[A-Za-z0-9_-]+|(?:embed\\d-)?(?:album|playlist)/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+)(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return LIST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const media = await fetchMediaPage(ctx, url);
    if (!media.found || media.kind === "song") {
      throw new Error("album or playlist not found");
    }
    const results = await fetchResults(ctx, media);
    if (!results) {
      throw new Error("album or playlist not found");
    }
    const tracks = Array.isArray(results.tracks) ? results.tracks.filter(isObject) : [];
    const links = tracks
      .map((track, index) => {
        const uploader =
          stringField(track, "uploader_url_slug") ??
          (isObject(track.uploader) ? stringField(track.uploader, "url_slug") : undefined);
        const slug = stringField(track, "url_slug");
        if (!uploader || !slug) {
          return null;
        }
        const song = parseSong(track, media.kind === "playlist" ? index + 1 : undefined);
        return {
          url: `https://audiomack.com/${uploader}/song/${slug}`,
          filename: song.filename,
          sizeBytes: song.sizeBytes,
        };
      })
      .filter((link) => link !== null);
    if (links.length === 0) {
      throw new Error("album or playlist has no tracks");
    }

    const title = stringField(results, "title");
    const artist = stringField(results, "artist");
    const name = media.kind === "playlist" ? title : artist && title ? `${artist}-${title}` : title;
    return {
      packageName: name ? decodeHtmlEntities(name).trim() : undefined,
      links,
    };
  },
});
