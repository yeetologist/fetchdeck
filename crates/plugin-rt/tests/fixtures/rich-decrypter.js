// sdk/index.ts
function defineDecrypterPlugin(plugin) {
  return plugin;
}

// fixtures/rich-decrypter/index.ts
var rich_decrypter_default = defineDecrypterPlugin({
  manifest: {
    id: "test.rich-decrypter",
    name: "Test Rich Decrypter",
    version: "0.0.1",
    kind: "decrypter",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/album/"]
  },
  canHandle() {
    return true;
  },
  async decryptLinks(_ctx, url) {
    if (url.includes("/album/broken")) {
      throw new Error("album is rate limited");
    }
    const match = url.match(/^(https?:\/\/[^/]+)/);
    const origin = match ? match[1] : "";
    return {
      packageName: "Sample Album",
      links: [
        { url: `${origin}/files/a.bin`, filename: "a.bin", sizeBytes: 3 },
        `${origin}/files/b.bin`
      ]
    };
  }
});
export {
  rich_decrypter_default as default
};
