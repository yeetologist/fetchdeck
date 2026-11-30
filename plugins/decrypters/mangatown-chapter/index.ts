import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?mangatown\\.com/manga/([^/]+)/c(\\d+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "mangatown-chapter",
    name: "MangaTown Chapter",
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
      throw new Error("invalid mangatown chapter url");
    }
    const slug = match[1];
    const chapterStr = match[2];

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /class="mangaread_next_info"/i.test(resp.text) ||
      />\s*The series [^>]* has been licensed/i.test(resp.text)
    ) {
      throw new Error("mangatown chapter not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`mangatown returned HTTP ${resp.status}`);
    }

    const extMatch = /"[^"]*[A-Za-z0-9-]+\.[^/]+\/store\/manga\/[^"]+\d+(\.[A-Za-z0-9]+)/i.exec(
      resp.text,
    );
    const ext = extMatch ? extMatch[1].toLowerCase() : ".jpg";

    let pageMax = 0;
    for (const opt of ctx.html.select(resp.text, "option[value]")) {
      const n = Number.parseInt(opt.text.trim(), 10);
      if (Number.isFinite(n) && n > pageMax) {
        pageMax = n;
      }
    }
    if (pageMax === 0) {
      throw new Error("no pages found in mangatown chapter");
    }

    const chapterPadded = chapterStr.padStart(4, "0");
    const links: DecryptedLink[] = [];
    for (let page = 1; page <= pageMax; page++) {
      const pagePadded = String(page).padStart(3, "0");
      links.push({
        url: `https://www.mangatown.com/manga/${slug}/c${chapterStr}/${page}.html`,
        filename: `${slug}_${chapterPadded}_${pagePadded}${ext}`,
      });
    }

    return {
      packageName: `${slug}_chapter_${chapterStr}`,
      links,
    };
  },
});
