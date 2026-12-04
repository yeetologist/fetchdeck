import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:javhd\\.today|javhdz\\.today)/\\d+/([\\w-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_MIRRORS = 10;

async function collectEmbeds(
  ctx: HostContext,
  html: string,
  seen: Set<string>,
  out: DecryptedLink[],
): Promise<void> {
  let sourceHtml = html;
  const iframeMatch =
    /<iframe[^>]+id="main-player"[^>]+src="(https?:\/\/player\.[^/]+\/\d+\/?)"/i.exec(sourceHtml);
  if (iframeMatch) {
    const iframeResp = await ctx.http.fetch(decodeHtmlEntities(iframeMatch[1]));
    if (isChallenge(iframeResp)) {
      throw blockedError();
    }
    if (iframeResp.status >= 200 && iframeResp.status < 300) {
      sourceHtml = iframeResp.text;
    }
  }

  const embedRe = /playEmbed\('(https?:\/\/[^<>"']+)'\)/gi;
  let m = embedRe.exec(sourceHtml);
  while (m !== null) {
    const link = decodeHtmlEntities(m[1]).trim();
    if (!seen.has(link)) {
      seen.add(link);
      out.push({ url: link });
    }
    m = embedRe.exec(sourceHtml);
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "javhd-today",
    name: "Javhd.today",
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
      throw new Error("invalid javhd.today url");
    }
    const packageName = match[1].replace(/-/g, " ").trim();

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      /404 Not Found\s*<|Page not found/i.test(resp.text)
    ) {
      throw new Error("javhd.today page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`javhd.today returned HTTP ${resp.status}`);
    }

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    await collectEmbeds(ctx, resp.text, seen, links);

    const mirrors = new Set<string>();
    const mirrorRe = /["'](\/[\w-]+\/\?link=\d+)["']/gi;
    let m = mirrorRe.exec(resp.text);
    while (m !== null) {
      mirrors.add(m[1]);
      m = mirrorRe.exec(resp.text);
    }

    let crawled = 0;
    for (const mirrorPath of mirrors) {
      if (crawled >= MAX_MIRRORS) {
        break;
      }
      const mirrorUrl = resolveRelativeUrl(resp.finalUrl || url, mirrorPath);
      if (!mirrorUrl) {
        continue;
      }
      crawled += 1;
      const mirrorResp = await ctx.http.fetch(mirrorUrl);
      if (isChallenge(mirrorResp)) {
        throw blockedError();
      }
      if (mirrorResp.status >= 200 && mirrorResp.status < 300) {
        await collectEmbeds(ctx, mirrorResp.text, seen, links);
      }
    }

    if (links.length === 0) {
      throw new Error("no embed links found on javhd.today");
    }

    return { packageName, links };
  },
});
