import { defineHosterPlugin } from "../../sdk/index.ts";

// Test-only hoster exercising the host contract: fetch, redirects, cookies, errors, limits.
export default defineHosterPlugin({
  manifest: {
    id: "test.hoster",
    name: "Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/"],
  },

  canHandle(url: string): boolean {
    return !url.endsWith("/unhandled") && !url.includes("/folder");
  },

  async checkOnline(ctx, url) {
    if (url.endsWith("/throw")) {
      throw new Error("boom");
    }
    if (url.endsWith("/spin")) {
      let n = 0;
      while (n >= 0) {
        n += 1;
      }
    }
    if (url.endsWith("/oom")) {
      const hog: number[][] = [];
      while (hog.length >= 0) {
        hog.push(new Array(100_000).fill(1));
      }
    }
    const response = await ctx.http.fetch(url, { method: "HEAD" });
    ctx.log.info(`HEAD ${url} -> ${response.status}`);
    if (response.status !== 200) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: response.headers["x-name"],
      sizeBytes: Number(response.headers["content-length"]),
    };
  },

  async resolveDownload(ctx, url) {
    const response = await ctx.http.fetch(url);
    return { url: response.finalUrl, filename: response.text.trim(), headers: { Referer: url } };
  },
});
