import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

// Direct CDN links only; the site sits behind embeds on other pages.
const URL_PATTERN = "^https?://\\w+\\.anyhentai\\.com/([^/?#]+)\\.mp4(?:\\?.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const HEADERS = { Referer: "https://javhub.net" };

function filenameOf(url: string): string {
  return `${decodeURIComponent(URL_RE.exec(url)?.[1] ?? "video")}.mp4`;
}

async function probe(ctx: HostContext, url: string): Promise<boolean> {
  const resp = await ctx.http.fetch(url, { method: "HEAD", headers: HEADERS });
  if (resp.status === 503) {
    throw new Error("anyhentai: too many connections, close the video player and retry");
  }
  const type = resp.headers["content-type"] ?? "";
  return resp.status >= 200 && resp.status < 300 && !type.includes("text/html");
}

export default defineHosterPlugin({
  manifest: {
    id: "anyhentai",
    name: "Anyhentai",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    return (await probe(ctx, url))
      ? { state: "online", filename: filenameOf(url) }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    if (!(await probe(ctx, url))) {
      throw new Error("file not found on anyhentai");
    }
    return { url, filename: filenameOf(url), headers: HEADERS };
  },
});
