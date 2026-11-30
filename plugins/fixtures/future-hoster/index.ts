import { defineHosterPlugin } from "../../sdk/index.ts";

// Test-only hoster that needs a newer host API than any host has; it must never load.
export default defineHosterPlugin({
  manifest: {
    id: "test.future-hoster",
    name: "Future Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://future.invalid/"],
    minHostApi: 2,
  },

  async checkOnline() {
    return { state: "online" };
  },

  async resolveDownload(_ctx, url) {
    return { url };
  },
});
