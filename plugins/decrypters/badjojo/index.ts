import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = [
  "badjojo.com",
  "realityxxxtube.com",
  "pornmaki.com",
  "recordedcams.com",
  "shockingmovies.com",
  "amateurgaymovies.com",
  "watchtwinks.com",
  "bisexualmantube.com",
  "realthaisluts.com",
  "xlactating.com",
  "cumloadedgirls.com",
  "nopixeljaps.com",
  "sexyfeet.tv",
  "facialcumtube.com",
];
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS.map((h) => h.replace(/\./g, "\\.")).join("|")})/(\\d+)/([a-z0-9\\-]+)/?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

// shortcut: only the "Source" outbound link is followed; the network has no own media files.
export default defineDecrypterPlugin({
  manifest: {
    id: "badjojo",
    name: "BadJoJo",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || (resp.finalUrl && !URL_RE.test(resp.finalUrl))) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`badjojo returned HTTP ${resp.status}`);
    }
    const raw = /<h4>Source\s*<\/h4>\s*<a href="[^"]+?url=([^"&]+)/i.exec(resp.text)?.[1];
    if (!raw) {
      throw new Error("badjojo page without source link");
    }
    const title = /<title>([^<]*?)(?:\s+-\s+[\w.]+)?<\/title>/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links: [decodeURIComponent(raw)],
    };
  },
});
