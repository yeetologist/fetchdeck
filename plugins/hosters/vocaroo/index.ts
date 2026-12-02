import { defineHosterPlugin } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?vocaroo\\.com/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MEDIA_BASE = "https://media1.vocaroo.com/mp3/";
const HEADERS = { Referer: "https://vocaroo.com/" };

function mediaUrl(url: string): { id: string; url: string } {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    throw new Error("invalid vocaroo url");
  }
  return { id, url: `${MEDIA_BASE}${id}` };
}

export default defineHosterPlugin({
  manifest: {
    id: "vocaroo",
    name: "Vocaroo",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const media = mediaUrl(url);
    const resp = await ctx.http.fetch(media.url, { method: "HEAD", headers: HEADERS });
    if (resp.status === 403 || resp.status === 404) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`vocaroo media returned HTTP ${resp.status}`);
    }
    const length = Number(resp.headers["content-length"] ?? 0);
    return {
      state: "online",
      filename: `${media.id}.mp3`,
      sizeBytes: Number.isFinite(length) && length > 0 ? length : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const media = mediaUrl(url);
    const resp = await ctx.http.fetch(media.url, { method: "HEAD", headers: HEADERS });
    if (resp.status === 403 || resp.status === 404) {
      throw new Error("vocaroo recording not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`vocaroo media returned HTTP ${resp.status}`);
    }
    return { url: media.url, filename: `${media.id}.mp3`, headers: HEADERS };
  },
});
