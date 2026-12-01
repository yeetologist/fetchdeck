import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { base64ToBytes } from "../../lib/mega.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(sweetporn\\.org|sitesrip\\.org|pornrips\\.org|hdpornclub\\.biz)/(?:\\d{4}/\\d{2}/)?([a-z0-9-]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

// Links point through anonymurl.biz?rdrct=<base64 target>; unwrap to the real file host link.
function unwrap(href: string): string {
  const b64 = /[?&]rdrct=([A-Za-z0-9+/=_-]+)/.exec(href)?.[1];
  if (!b64) {
    return href;
  }
  try {
    return String.fromCharCode(...base64ToBytes(b64));
  } catch {
    return href;
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "sweetporn",
    name: "SweetPorn / SitesRip / PornRips / HDPornClub",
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
      throw new Error("unsupported sweetporn url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`${match[1]} returned HTTP ${resp.status}`);
    }
    // shortcut: the /goto? thumbnail links (image hosts) are not emitted, only the file links; add them if wanted.
    const ids = [
      ...new Set([...resp.text.matchAll(/get_download_link\('([^<>"']+)/g)].map((m) => m[1])),
    ];
    const links: string[] = [];
    for (const id of ids) {
      const file = await ctx.http.fetch(`https://${match[1].toLowerCase()}/get_file.php`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: url,
        },
        body: `id=${encodeURIComponent(id)}`,
      });
      const { htmlcode } = parseJsonObject<{ htmlcode?: string }>(file.text, "sweetporn get_file");
      // Some items say "This File not Available for Downloading!" and carry no link.
      const href = htmlcode && /<a href="([^"]+)"/.exec(htmlcode)?.[1];
      if (href) {
        links.push(unwrap(decodeHtmlEntities(href)));
      }
    }
    if (links.length === 0) {
      throw new Error("no download links in post");
    }
    return {
      packageName: match[2].replace(/-/g, " ").trim(),
      links: [...new Set(links)],
    };
  },
});
