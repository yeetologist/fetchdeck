import {
  apiGet,
  fetchMediaPage,
  fetchResults,
  parseSong,
  stringField,
} from "../../lib/audiomack.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const MODERN_URL_RE =
  /^https?:\/\/(?:www\.)?audiomack\.com\/([A-Za-z0-9_-]+)\/song\/([A-Za-z0-9_-]+)(?:[/?#].*)?$/i;
const LEGACY_URL_RE =
  /^https?:\/\/(?:www\.)?audiomack\.com\/(?:api\/music\/url\/)?song\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)(?:[/?#].*)?$/i;

/** Song metadata for the page behind `url`, or undefined when the song is gone. */
async function songOf(ctx: HostContext, url: string) {
  const media = await fetchMediaPage(ctx, url);
  if (!media.found || media.kind !== "song") {
    return undefined;
  }
  const results = await fetchResults(ctx, media);
  return results ? parseSong(results) : undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "audiomack",
    name: "Audiomack",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?audiomack\\.com/(?:[A-Za-z0-9_-]+/song/[A-Za-z0-9_-]+|(?:api/music/url/)?song/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+)(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return MODERN_URL_RE.test(url) || LEGACY_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!MODERN_URL_RE.test(url) && !LEGACY_URL_RE.test(url)) {
      throw new Error("invalid audiomack song url");
    }
    const song = await songOf(ctx, url);
    return song
      ? { state: "online", filename: song.filename, sizeBytes: song.sizeBytes }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    if (!MODERN_URL_RE.test(url) && !LEGACY_URL_RE.test(url)) {
      throw new Error("invalid audiomack song url");
    }
    const song = await songOf(ctx, url);
    if (!song) {
      throw new Error("song not found");
    }
    if (song.downloadUrl || song.streamingUrl) {
      return { url: song.downloadUrl ?? song.streamingUrl ?? "", filename: song.filename };
    }
    if (!song.trackId) {
      throw new Error("song has no stream");
    }
    const play = await apiGet(
      ctx,
      `/music/play/${song.trackId}`,
      song.albumId ? [["album_id", song.albumId]] : [],
      true,
    );
    const signed = stringField(play, "signedUrl");
    if (!signed) {
      throw new Error(
        `audiomack refused the stream: ${stringField(play, "errorcode") ?? ""} ${stringField(play, "message") ?? ""}`.trim(),
      );
    }
    return { url: signed, filename: song.filename };
  },
});
