import { defineHosterPlugin } from "../../sdk/index.ts";

// Test-only hoster exercising ctx.wait deadline disarming, bounds validation, and cancellation.
export default defineHosterPlugin({
  manifest: {
    id: "test.wait-hoster",
    name: "Wait Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^https://wait-fixture\\.invalid/"],
  },

  canHandle(): boolean {
    return true;
  },

  async checkOnline(_ctx, _url) {
    return { state: "online", filename: "waited.bin" };
  },

  async resolveDownload(ctx, url) {
    const match = /[?&]s=([^&]+)/.exec(url);
    const seconds = match ? Number(match[1]) : Number.NaN;
    await ctx.wait(seconds);
    return {
      url: "https://cdn.invalid/waited.bin",
      filename: "waited.bin",
    };
  },
});
