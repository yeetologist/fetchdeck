import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const DL_RE = /^https?:\/\/massengeschmack\.tv\/dl\/.+/;
const DELIVER_RE = /^https?:\/\/[^/]+\.massengeschmack\.tv\/deliver\/.+/;

export default defineHosterPlugin({
  manifest: {
    id: "massengeschmack",
    name: "Massengeschmack TV",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://massengeschmack\\.tv/dl/.+",
      "^https?://[^/]+\\.massengeschmack\\.tv/deliver/.+",
    ],
  },

  canHandle(url: string): boolean {
    return DL_RE.test(url) || DELIVER_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    // Direct URLs stored by the crawler; verify with HEAD.
    const ext = url.split(".").pop()?.toLowerCase();
    if (ext === "m3u8") {
      // HLS playlists need a GET to verify.
      const resp = await ctx.http.fetch(url);
      if (resp.status === 404 || resp.status === 403) {
        return { state: "offline" };
      }
      return { state: "online" };
    }
    // MP4/WEBM direct: use HEAD.
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (resp.status === 404 || resp.status === 403) {
      return { state: "offline" };
    }
    // Attempt filename from URL path.
    const parts = url.split("/");
    const last = parts[parts.length - 1].split("?")[0];
    return {
      state: "online",
      filename: last.includes(".") ? last : undefined,
    };
  },

  async resolveDownload(_ctx: HostContext, url: string) {
    return { url };
  },
});
