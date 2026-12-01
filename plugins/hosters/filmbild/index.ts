import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = '^https?://(?:www\\.)?bild\\.de/video/[^<>"]+\\.bild\\.html';
const URL_RE = new RegExp(URL_PATTERN, "i");

async function info(
  ctx: HostContext,
  url: string,
): Promise<{ page: HttpResponse; filename: string } | null> {
  const page = await ctx.http.fetch(url);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || !page.text.includes("window._videoJSON")) {
    return null;
  }
  const title = /"title"\s*:\s*"([^<>"]*?)"/.exec(page.text)?.[1];
  if (!title) {
    throw new Error("bild video has no title");
  }
  const sub = /"headline"\s*:\s*"([^<>"]*?)"/.exec(page.text)?.[1];
  const name = decodeHtmlEntities(title).trim();
  return {
    page,
    filename: `${sub ? `${name} - ${decodeHtmlEntities(sub).trim()}` : name}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filmbild",
    name: "BILD Video",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    return r ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r) {
      throw new Error("video not found");
    }
    const media = /"src"\s*:\s*"(https?:\/\/[^"]*\.mp4)"\s*,\s*"type"\s*:\s*"video\/mp4"/.exec(
      r.page.text,
    )?.[1];
    if (!media) {
      throw new Error("bild video has no mp4 source");
    }
    return { url: media, filename: r.filename };
  },
});
