// sdk/index.ts
function defineHosterPlugin(plugin) {
  return plugin;
}

// fixtures/test-hoster/index.ts
var test_hoster_default = defineHosterPlugin({
  manifest: {
    id: "test.hoster",
    name: "Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/"]
  },
  canHandle(url) {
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
      const hog = [];
      while (hog.length >= 0) {
        hog.push(new Array(1e5).fill(1));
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
      sizeBytes: Number(response.headers["content-length"])
    };
  },
  async resolveDownload(ctx, url) {
    const response = await ctx.http.fetch(url);
    return { url: response.finalUrl, filename: response.text.trim(), headers: { Referer: url } };
  }
});
export {
  test_hoster_default as default
};
