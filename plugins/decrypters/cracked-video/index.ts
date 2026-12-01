import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?cracked\\.com/video_\\d+_[a-z0-9\\-]+\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const YOUTUBE_PLAYER_RE = /id=youtubePlayer\s+src="\/\/(?:www\.)?(youtube\.com\/embed\/[^<>"]+)"/i;
const YOUTUBE_IFRAME_RE = /<iframe[^>]*\ssrc="(?:http:\/\/www\.)?(youtube\.com\/embed\/[^<>"]+)"/i;

async function fetchPage(ctx: HostContext, url: string): Promise<string> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("cracked video not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cracked returned HTTP ${resp.status}`);
  }
  return resp.text;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "cracked-video",
    name: "Cracked Video",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const html = await fetchPage(ctx, url);
    const youtube = YOUTUBE_PLAYER_RE.exec(html)?.[1] ?? YOUTUBE_IFRAME_RE.exec(html)?.[1];
    if (youtube) {
      return [`http://www.${youtube}`];
    }
    // No embedded video: hand the page back so the cracked hoster resolves the direct media file.
    return [url];
  },
});
