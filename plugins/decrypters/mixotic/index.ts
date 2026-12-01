import { resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?mixotic\\.net/dj-(?:sets|mixes)/([\\w-]+)/(\\d+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "mixotic",
    name: "Mixotic",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid mixotic.net url");
    }
    const kind = /\/dj-sets\//i.test(url) ? "dj-set-download" : "dj-mix-download";
    const page = `https://www.mixotic.net/${kind}/${match[1]}/${match[2]}`;
    const resp = await ctx.http.fetch(page);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`mixotic.net returned HTTP ${resp.status}`);
    }
    // A missing mix serves the home page, which has no files/ links.
    const links = [...resp.text.matchAll(/<a href="(\/?files\/[^"]+)"/gi)].flatMap((m) => {
      const link = resolveRelativeUrl("https://www.mixotic.net/", m[1] ?? "");
      return link ? [{ url: link }] : [];
    });
    if (links.length === 0) {
      throw new Error("mix not found on mixotic.net");
    }
    return { packageName: `Mixotic ${match[2]}`, links };
  },
});
