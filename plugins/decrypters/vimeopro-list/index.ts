import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?vimeopro\\.com/[^/]+/[^/]+(?:/video/\\d+)?/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEO_ID_RE = /\/video\/(\d+)/;
const IFRAME_RE = /<iframe\s[^>]*src\s*=\s*"((?:https:)?\/\/player\.vimeo\.com\/video\/\d+[^"]*)"/i;
const VIDEO_PATH_RE = /\/[^/\s"'<>]+\/[^/\s"'<>]+\/video\/(\d+)/g;
const PORTFOLIO_RE = /portfolio_id\s*=\s*(\d+)/;

async function fetchPage(ctx: HostContext, url: string): Promise<string> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("vimeopro page not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vimeopro returned HTTP ${resp.status}`);
  }
  return resp.text;
}

function toPlayerUrl(player: string, portfolioId: string | undefined): string {
  let url = player.startsWith("//") ? `https:${player}` : player;
  if (portfolioId && !/[?&]portfolio_id=/.test(url)) {
    url += `${url.includes("?") ? "&" : "?"}portfolio_id=${portfolioId}`;
  }
  return url;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "vimeopro-list",
    name: "Vimeo Pro",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const firstPage = await fetchPage(ctx, url);
    const videoId = VIDEO_ID_RE.exec(url)?.[1];
    let player = IFRAME_RE.exec(firstPage)?.[1];
    if (!player && videoId) {
      player = new RegExp(
        `<iframe\\s[^>]*src\\s*=\\s*"((?:https:)?//player\\.vimeo\\.com/video/${videoId}[^"]*)"`,
        "i",
      ).exec(firstPage)?.[1];
    }
    if (!player) {
      throw new Error("no vimeo player on this vimeopro page");
    }

    if (videoId) {
      const portfolio = PORTFOLIO_RE.exec(firstPage)?.[1] ?? PORTFOLIO_RE.exec(player)?.[1];
      return [toPlayerUrl(player, portfolio)];
    }

    const portfolio = PORTFOLIO_RE.exec(player)?.[1] ?? PORTFOLIO_RE.exec(firstPage)?.[1];
    const root = url.replace(/[?#].*$/, "").replace(/\/+$/, "");
    const ids = new Set<string>();
    let html = firstPage;
    // shortcut: paging stops after 50 pages without new ids; extend if huge portfolios matter.
    for (let page = 1; page <= 50; page++) {
      let added = false;
      for (const match of html.matchAll(VIDEO_PATH_RE)) {
        if (!ids.has(match[1])) {
          ids.add(match[1]);
          added = true;
        }
      }
      if (!added) {
        break;
      }
      html = await fetchPage(ctx, `${root}/page/${page + 1}`);
    }
    if (ids.size === 0) {
      throw new Error("no videos found on this vimeopro page");
    }
    return [...ids].map((id) => `https://player.vimeo.com/video/${id}?portfolio_id=${portfolio}`);
  },
});
