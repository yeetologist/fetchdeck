import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hdpussy\\.xxx/video/([a-f0-9]{32})/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

type Media = { found: false } | { found: true; mediaUrl: string; filename: string; page: string };

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    return { found: false };
  }
  const page = `https://hdpussy.xxx/video/${fid}/`;
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || />\s*This page not found/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hdpussy returned HTTP ${resp.status}`);
  }
  // shortcut: the site sometimes redirects to an ad domain; we fail and let the user retry instead of looping.
  if (!URL_RE.test(resp.finalUrl)) {
    throw new Error("hdpussy redirected to an external site, retry later");
  }
  const html = resp.text;
  const mediaUrl =
    /file\s*:\s*"(https?:\/\/[^<>"]+)"/.exec(html)?.[1] ??
    /<source src="(https?:\/\/[^"]+)" type="video\/mp4"/.exec(html)?.[1];
  if (!mediaUrl) {
    return { found: false };
  }
  const raw =
    /<div class="title-box">([^<>"]*?)</.exec(html)?.[1] ??
    /<title>([^<>"]*?)\| HD Pussy XXX<\/title>/.exec(html)?.[1];
  const title = (raw && decodeHtmlEntities(raw).trim()) || fid;
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${title}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "hdpussy",
    name: "HD Pussy XXX",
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
      throw new Error("media not found on hdpussy");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
