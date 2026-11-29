// sdk/index.ts
function defineDecrypterPlugin(plugin) {
  return plugin;
}

// fixtures/test-decrypter/index.ts
var test_decrypter_default = defineDecrypterPlugin({
  manifest: {
    id: "test.decrypter",
    name: "Test Decrypter",
    version: "0.0.1",
    kind: "decrypter",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/folder"]
  },
  canHandle() {
    return true;
  },
  async decryptLinks(ctx, url) {
    const response = await ctx.http.fetch(url);
    return [...response.text.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  }
});
export {
  test_decrypter_default as default
};
