import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const ARTICLE_URL_RE = /^https?:\/\/(?:www\.)?(?:bbc\.com|bbc\.co\.uk)\/(?!video\/)/i;
const VERSION_ID_RE = /"versionId"\s*:\s*"([a-z][a-z0-9]{7})"/g;
const UNAVAILABLE_MARKER = "This programme is not currently available on BBC iPlayer";

function titleFromHtml(html: string): string | undefined {
  const og = /property="og:title" content="([^"]+)"/.exec(html);
  if (og) {
    return og[1].trim();
  }
  const plain = /<title>([^<]+)<\/title>/.exec(html);
  return plain ? plain[1].trim() : undefined;
}

/** Any page on the BBC site: collect the media ids it embeds, one link per video version. */
export default defineDecrypterPlugin({
  manifest: {
    id: "bbc",
    name: "BBC",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:bbc\\.com|bbc\\.co\\.uk)/(?:news|sport|future|culture|travel|reel|programmes|sounds|iplayer|articles|mediacentre|earth|history|weather|radio)/.+$",
    ],
  },

  canHandle(url: string): boolean {
    return ARTICLE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("bbc page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bbc returned HTTP ${resp.status}`);
    }
    if (resp.text.includes(UNAVAILABLE_MARKER)) {
      throw new Error("this programme is not currently available on BBC iPlayer");
    }

    const title = titleFromHtml(resp.text);
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    for (const match of resp.text.matchAll(VERSION_ID_RE)) {
      const vpid = match[1];
      if (seen.has(vpid)) {
        continue;
      }
      seen.add(vpid);
      links.push({
        url: `https://www.bbc.co.uk/video/${vpid}`,
        filename: title ? `${title}.mp4` : `${vpid}.mp4`,
      });
    }
    if (links.length === 0) {
      throw new Error("no bbc video found on this page");
    }
    return { packageName: title, links };
  },
});
