import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://[\\w.]*?mojevideo\\.sk/video/[a-z0-9]+/[_a-z]+\\.html";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function info(
  ctx: HostContext,
  url: string,
): Promise<{ url: string; filename: string } | null> {
  const page = await ctx.http.fetch(url);
  if (isChallenge(page)) {
    throw blockedError();
  }
  const title = /<title>([\s\S]*?)<\/title>/.exec(page.text)?.[1]?.trim();
  const rvid = /rvid=(\d+)/.exec(page.text)?.[1];
  if (page.status === 404 || !title || !rvid) {
    return null;
  }
  const hash = /vHash=\['([^']+)'/.exec(page.text)?.[1];
  const expires = /vEx='(\d+)'/.exec(page.text)?.[1];
  if (!hash || !expires) {
    throw new Error("mojevideo player hash missing");
  }
  return {
    url: `https://cache01.mojevideo.sk/securevideos69/${rvid}.mp4?md5=${hash}&expires=${expires}`,
    filename: `${decodeHtmlEntities(title)}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mojevideo",
    name: "MojeVideo.sk",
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
    return r;
  },
});
