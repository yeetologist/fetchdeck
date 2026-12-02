import { defineHosterPlugin } from "../../sdk/index.ts";

export default defineHosterPlugin({
  manifest: {
    id: "test.future-hoster",
    name: "Future Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://future.invalid/"],
    minHostApi: 3,
  },

  async checkOnline() {
    return { state: "online" };
  },

  async resolveDownload(_ctx, url) {
    return { url };
  },
});
