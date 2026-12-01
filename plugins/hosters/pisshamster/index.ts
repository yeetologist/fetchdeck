import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?pisshamster\\.com/(\\d+)-[^/?#]+/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

// shortcut: category pages share the <id>-<slug> URL shape and report offline (no player), fine for now.
async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string }> {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // The first <source> is the high quality one.
  const mediaUrl = /<source\s[^>]*src="(https?:\/\/[^"]+)"/.exec(resp.text)?.[1];
  if (resp.status !== 200 || !mediaUrl) {
    return { found: false };
  }
  const title = /<title>([^<]*?)(?:\s*-\s*Pisshamster\.com)?<\/title>/i.exec(resp.text)?.[1];
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${title ? decodeHtmlEntities(title).trim() : id}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pisshamster",
    name: "Pisshamster",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("video not found on pisshamster");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: url },
    };
  },
});
