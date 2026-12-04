import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?pro\\.sh/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const CANDIDATE_RE = /<a[^>]+href="(https?:\/\/[^"]+)"/gi;

function collectLinks(html: string): string[] {
  const urls: string[] = [];
  for (const match of html.matchAll(CANDIDATE_RE)) {
    const url = decodeHtmlEntities(match[1]);
    if (!urls.includes(url) && !/^https?:\/\/(?:www\.)?pro\.sh\//i.test(url)) {
      urls.push(url);
    }
  }
  return urls;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pro-sh",
    name: "PRO.sh",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const target = url.replace(/^http:\/\//i, "https://");
    const pageUrl = target.replace(/[?#].*$/, "");
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("link not found on pro.sh");
    }
    if (resp.status < 200 || resp.status >= 400) {
      throw new Error(`pro.sh returned HTTP ${resp.status}`);
    }

    if (
      resp.finalUrl &&
      !/^https?:\/\/(?:www\.)?pro\.sh\/?$/i.test(resp.finalUrl) &&
      resp.finalUrl !== pageUrl
    ) {
      const links: DecryptedLink[] = [{ url: resp.finalUrl }];
      return { links };
    }

    const urls = collectLinks(resp.text);
    if (urls.length === 0) {
      throw new Error("pro.sh link target not found");
    }
    const links: DecryptedLink[] = urls.map((link) => ({ url: link }));
    return { links };
  },
});
