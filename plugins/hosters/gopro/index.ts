import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const GOPRO_RE =
  /^https?:\/\/gopro\.com\/download(?:premium|free)\/([^/]+)\/([^/]+)(?:\/([^/]+))?/i;

export default defineHosterPlugin({
  manifest: {
    id: "gopro",
    name: "GoPro Cloud",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://gopro\\.com/download(?:premium|free)/[^/]+/[^/]+(?:/[^/]+)?"],
  },

  canHandle(url: string): boolean {
    return GOPRO_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    // shortcut: GoPro download URLs are pre-signed; HEAD to verify availability.
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (resp.status === 404 || resp.status === 403 || resp.status === 401) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 400) {
      return { state: "unknown" };
    }
    return { state: "online" };
  },

  async resolveDownload(_ctx: HostContext, url: string) {
    return { url };
  },
});
