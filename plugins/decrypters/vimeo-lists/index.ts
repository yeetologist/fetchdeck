import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const LIST_URL_RE =
  /^https?:\/\/(?:www\.)?vimeo\.com\/(?:[A-Za-z0-9_-]+\/videos|groups\/[A-Za-z0-9_-]+|showcase\/\d+.*?)$/i;
const TITLE_RE = /<title>([^<]*)<\/title>/i;
const CLIP_ID_RE = /(?:vimeo\.com\/|\/video\/|clip_id["']?\s*[:=]\s*["']?)(\d{5,})/g;

export default defineDecrypterPlugin({
  manifest: {
    id: "vimeo-lists",
    name: "Vimeo Lists",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?vimeo\\.com/(?:[A-Za-z0-9_-]+/videos|groups/[A-Za-z0-9_-]+|showcase/\\d+.*?)$",
    ],
  },

  canHandle(url: string): boolean {
    return LIST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("vimeo page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`vimeo returned HTTP ${resp.status}`);
    }
    // shortcut: only the first page of a list is read; add the paging request when long channels matter.
    const ids = [...new Set([...resp.text.matchAll(CLIP_ID_RE)].map((match) => match[1]))];
    if (ids.length === 0) {
      throw new Error("no videos found on this vimeo page");
    }
    const title = TITLE_RE.exec(resp.text)?.[1]?.trim();
    return {
      packageName: title && title.length > 0 ? title : url,
      links: ids.map((id) => `https://vimeo.com/${id}`),
    };
  },
});
