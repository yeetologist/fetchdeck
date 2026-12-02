import { defineDecrypterPlugin } from "../../sdk/index.ts";

const VIDEO_URL_RE = /^https?:\/\/(?:www\.)?rutube\.ru\/video\/([a-f0-9]{32}|\d{3,})/i;
const EMBED_URL_RE = /^https?:\/\/(?:www\.)?rutube\.ru\/(?:play\/|video\/)?embed\/([a-z0-9]+)/i;
const TRACKS_URL_RE = /^https?:\/\/(?:www\.)?rutube\.ru\/tracks\/(\d+)\.html/i;
const MOBILE_URL_RE = /^https?:\/\/video\.rutube\.ru\/([a-f0-9]{32}|\d{3,})/i;

/** Canonical `/video/<id>` form of any public rutube player/track/embed link. */
function videoId(url: string): string | null {
  for (const pattern of [VIDEO_URL_RE, EMBED_URL_RE, TRACKS_URL_RE, MOBILE_URL_RE]) {
    const match = pattern.exec(url);
    if (match) {
      return match[1];
    }
  }
  return null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "rutube-video",
    name: "RUTUBE Links",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?rutube\\.ru/(?:video/[a-f0-9]{32}|video/\\d{3,}|(?:play/|video/)?embed/[a-z0-9]+|tracks/\\d+\\.html).*$",
      "^https?://video\\.rutube\\.ru/(?:[a-f0-9]{32}|\\d{3,}).*$",
    ],
  },

  canHandle(url: string): boolean {
    return /rutube\.ru/i.test(url) && videoId(url) !== null;
  },

  async decryptLinks(_ctx, url) {
    const id = videoId(url);
    if (!id) {
      throw new Error("invalid rutube video url");
    }
    const privateValue = /[?&]p=([A-Za-z0-9\-_]+)/.exec(url)?.[1];
    const suffix = privateValue ? `?p=${privateValue}` : "";
    return [`https://rutube.ru/video/${id}/${suffix}`];
  },
});
