import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DOMAINS = [
  "dood.re",
  "doods.pro",
  "dood.so",
  "doodstream.com",
  "dood.to",
  "doodapi.com",
  "dood.watch",
  "dood.cx",
  "doodstream.co",
  "dood.la",
  "dood.ws",
  "dood.pm",
  "dood.sh",
  "dood.one",
  "dood.tech",
  "dood.wf",
  "dood.yt",
  "dooood.com",
  "ds2play.com",
  "ds2video.com",
  "d0o0d.com",
  "do0od.com",
  "d0000d.com",
  "d000d.com",
  "dood.li",
  "dood.work",
  "dooodster.com",
  "vidply.com",
  "do7go.com",
  "all3do.com",
  "doply.net",
  "vide0.net",
  "vvide0.com",
  "dsvplay.com",
  "myvidplay.com",
  "playmogo.com",
] as const;

const HOSTS = DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS})/(?:d|e)/([a-z0-9]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE =
  /<title>\s*Video not found\s*\|\s*DoodStream\s*<\/title>|<h1>\s*Oops! Sorry\s*<\/h1>\s*<p>\s*File you are looking for is not found|<iframe src="\/e\/"/i;

interface Page {
  readonly html: string;
  readonly finalUrl: string;
  readonly id: string;
}

async function fetchPage(ctx: HostContext, url: string): Promise<Page | null> {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    return null;
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`doodstream returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || url;
  if (OFFLINE_RE.test(resp.text) || !/\/(?:d|e)\/[a-z0-9]+/i.test(finalUrl)) {
    return null;
  }
  return { html: resp.text, finalUrl, id };
}

function fileInfo(page: Page): { filename: string; sizeBytes?: number } {
  const raw =
    /<meta name\s*=\s*"og:title"[^>]*content\s*=\s*"([^<>"]+)"/i.exec(page.html)?.[1] ??
    /<title>\s*([^<>"]*?)<\/title>/i.exec(page.html)?.[1] ??
    page.id;
  const name =
    decodeHtmlEntities(raw)
      .replace(/\s*-\s*DoodStream(?:\.com)?\s*$/i, "")
      .trim() || page.id;
  const size = /class\s*=\s*"size">[\s\S]*?<\/i>\s*([^<>"]+?)\s*</i.exec(page.html)?.[1];
  return {
    filename: /\.mp4$/i.test(name) ? name : `${name}.mp4`,
    sizeBytes: parseHumanSize(size),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "doodstream",
    name: "DoodStream",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchPage(ctx, url);
    if (!page) {
      return { state: "offline" };
    }
    return { state: "online", ...fileInfo(page) };
  },

  async resolveDownload(ctx, url) {
    let page = await fetchPage(ctx, url);
    if (!page) {
      throw new Error("video not found on doodstream");
    }
    const { filename } = fileInfo(page);
    // The /d/ download page only wraps the /e/ player in an iframe.
    const embed = /<iframe[^>]*src="(\/e\/[a-z0-9]+)"/i.exec(page.html)?.[1];
    if (embed) {
      const embedUrl = resolveRelativeUrl(page.finalUrl, embed);
      page = embedUrl ? await fetchPage(ctx, embedUrl) : null;
      if (!page) {
        throw new Error("doodstream embed not found");
      }
    }
    // shortcut: the reCAPTCHA / Turnstile validate gate is not solved, add a captcha step if it becomes mandatory.
    if (/op=validate&gc_response=/.test(page.html)) {
      throw blockedError();
    }
    const passPath = /'(\/pass_md5\/[^<>"']+)'/.exec(page.html)?.[1];
    const token = /[?&]token=([a-z0-9]+)/i.exec(page.html)?.[1];
    const passUrl = passPath ? resolveRelativeUrl(page.finalUrl, passPath) : null;
    if (!passUrl || !token) {
      throw new Error("doodstream pass_md5 not found");
    }
    const pass = await ctx.http.fetch(passUrl, {
      headers: { Referer: page.finalUrl, "X-Requested-With": "XMLHttpRequest" },
    });
    const base = pass.text.trim();
    if (!/^https?:\/\//i.test(base)) {
      throw new Error("doodstream pass_md5 returned no url");
    }
    return {
      url: `${base}?token=${token}&expiry=${Date.now()}`,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
