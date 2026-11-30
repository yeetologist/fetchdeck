// sdk/index.ts
function defineHosterPlugin(plugin) {
  return plugin;
}

// fixtures/future-hoster/index.ts
var future_hoster_default = defineHosterPlugin({
  manifest: {
    id: "test.future-hoster",
    name: "Future Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://future.invalid/"],
    minHostApi: 3
  },
  async checkOnline() {
    return { state: "online" };
  },
  async resolveDownload(_ctx, url) {
    return { url };
  }
});
export {
  future_hoster_default as default
};
