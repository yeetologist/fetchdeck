// sdk/index.ts
function defineHosterPlugin(plugin) {
  return plugin;
}

// fixtures/captcha-hoster/index.ts
var TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
var captcha_hoster_default = defineHosterPlugin({
  manifest: {
    id: "test.captcha-hoster",
    name: "Captcha Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/captcha/"]
  },
  canHandle(url) {
    return url.includes("/captcha/");
  },
  async checkOnline(_ctx, _url) {
    return { state: "online", filename: "captcha.bin" };
  },
  async resolveDownload(ctx, url) {
    const answer = await ctx.captcha.solve({
      kind: "image",
      mime: "image/png",
      dataBase64: TINY_PNG_BASE64,
      hint: "type the word"
    });
    if (url.includes("/captcha/spin")) {
      for (;; ) {}
    }
    return {
      url: `${url.replace("/captcha/", "/files/")}?answer=${encodeURIComponent(answer)}`,
      filename: "captcha.bin"
    };
  }
});
export {
  captcha_hoster_default as default
};
