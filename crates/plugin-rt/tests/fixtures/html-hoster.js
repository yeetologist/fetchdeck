// sdk/index.ts
function defineHosterPlugin(plugin) {
  return plugin;
}

// fixtures/html-hoster/index.ts
var SAMPLE_HTML = '<div class="card"><span class="title">Alpha <b>Beta</b></span><a data-dl="yes" href="https://cdn.invalid/item.zip">Download</a></div>';
var html_hoster_default = defineHosterPlugin({
  manifest: {
    id: "test.html-hoster",
    name: "Test HTML Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^https://html-fixture\\.invalid/"]
  },
  canHandle() {
    return true;
  },
  async checkOnline(ctx, url) {
    if (url.endsWith("/invalid-selector")) {
      ctx.html.select(SAMPLE_HTML, ":::invalid");
    }
    const titles = ctx.html.select(SAMPLE_HTML, ".title");
    return {
      state: titles.length === 1 ? "online" : "offline",
      filename: titles[0]?.text
    };
  },
  async resolveDownload(ctx, url) {
    if (url.endsWith("/invalid-selector")) {
      ctx.html.select(SAMPLE_HTML, ":::invalid");
    }
    const titles = ctx.html.select(SAMPLE_HTML, ".title");
    const links = ctx.html.select(SAMPLE_HTML, 'a[data-dl="yes"]');
    const link = links[0];
    const title = titles[0];
    return {
      url: link?.attrs.href ?? "",
      filename: title?.text,
      headers: {
        "x-inner-html": title?.html ?? "",
        "x-data-dl": link?.attrs["data-dl"] ?? ""
      }
    };
  }
});
export {
  html_hoster_default as default
};
