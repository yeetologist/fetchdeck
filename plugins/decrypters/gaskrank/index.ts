import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PAGE_URL_RE = /^https?:\/\/(?:www\.)?gaskrank\.tv\/tv\/.+(?:\/filme[^/]+\.htm|\/)$/i;
const CLIP_RE = /class\s*=\s*"gkVidPu\d+"\s*href\s*=\s*"(\/[^"]*\.htm)"/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "gaskrank",
    name: "Gaskrank",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?gaskrank\\.tv/tv/.+(?:/filme[^/]+\\.htm|/)(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return PAGE_URL_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("gaskrank page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gaskrank page returned HTTP ${resp.status}`);
    }

    const clips = [...resp.text.matchAll(CLIP_RE)]
      .map((match) => resolveRelativeUrl(resp.finalUrl, match[1]))
      .filter((clip): clip is string => clip !== null);
    if (clips.length === 0) {
      throw new Error("gaskrank page has no clips");
    }
    const links = [...new Set(clips)].map((clip) => ({ url: clip }));
    const title = decodeHtmlEntities(/<title>([^<]+)/i.exec(resp.text)?.[1] ?? "").trim();
    return title.length > 0 ? { packageName: title, links } : { links };
  },
});
