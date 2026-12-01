import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://web\\.archive\\.org/web/(\\d+)(?:[a-z]{2}_|\\*)?/(.+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");
// Archived links on a capture page whose original URL ends in a file extension other than a web page.
const FILE_RE =
  /(?:https?:\/\/web\.archive\.org)?\/web\/\d+(?:[a-z]{2}_)?\/(https?:\/\/[^"'\s<>#]+\.(?!s?html?\b|php\b|aspx?\b|jsp\b|css\b|js\b|gif\b|png\b|ico\b|svg\b)[a-z0-9]{2,5})(?=["'\s<>?#])/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "webarchive",
    name: "Wayback Machine",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const m = URL_RE.exec(url);
    if (m === null) {
      throw new Error("unsupported web.archive.org URL");
    }
    const [, ts, target] = m;
    const fileUrl = `https://web.archive.org/web/${ts}if_/${target}`;
    const head = await ctx.http.fetch(fileUrl, { method: "HEAD" });
    if (head.status === 404) {
      throw new Error("capture not found on web.archive.org");
    }
    if (head.status < 200 || head.status >= 300) {
      throw new Error(`web.archive.org returned HTTP ${head.status}`);
    }
    if (!/text\/html/i.test(head.headers["content-type"] ?? "")) {
      return [head.finalUrl];
    }
    // shortcut: an archived web page yields only its archived file links; YouTube captures are not resolved.
    const page = await ctx.http.fetch(fileUrl);
    if (isChallenge(page)) {
      throw blockedError();
    }
    const html = decodeHtmlEntities(page.text);
    const files = [
      ...new Set(
        [...html.matchAll(FILE_RE)].map((f) => `https://web.archive.org/web/${ts}if_/${f[1]}`),
      ),
    ];
    if (files.length === 0) {
      throw new Error("archived page has no downloadable files");
    }
    return files;
  },
});
