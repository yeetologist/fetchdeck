import { defineHosterPlugin } from "../../sdk/index.ts";

export default defineHosterPlugin({
  manifest: {
    id: "example.direct-http",
    name: "Direct HTTP Example",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://.+"],
  },

  canHandle(url: string): boolean {
    return url.startsWith("http://") || url.startsWith("https://");
  },

  async checkOnline(ctx, url) {
    const response = await ctx.http.fetch(url, { method: "HEAD" });
    if (response.status >= 200 && response.status < 400) {
      const lengthHeader = response.headers["content-length"];
      const parsedLength = lengthHeader ? Number.parseInt(lengthHeader, 10) : Number.NaN;
      return {
        state: "online",
        sizeBytes: Number.isFinite(parsedLength) ? parsedLength : undefined,
      };
    }
    return { state: response.status === 404 ? "offline" : "unknown" };
  },

  async resolveDownload(_ctx, url) {
    return { url };
  },
});
