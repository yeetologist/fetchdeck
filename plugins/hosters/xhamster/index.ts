import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import {
  correctXhUrl,
  decryptStreamUrl,
  XH_HEADERS,
  XH_HOSTS,
  xhInitials,
} from "../../lib/xhamster.ts";
import { accountError, defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const PATHS =
  "(?:(?:[a-z]{2}/)?videos/[A-Za-z0-9_-]+|(?:[a-z]{2}/)?shorts/[A-Za-z0-9_-]+|moments/[a-z0-9_-]+-[A-Za-z0-9]+|movies/\\d+/[^/]+\\.html|(?:x?embed\\.php\\?video=|embed/)[A-Za-z0-9-]+)";
const URL_RE = new RegExp(`^https?://(?:[a-z0-9-]+\\.)?${XH_HOSTS}/${PATHS}`, "i");
const EMBED_RE = /\/(?:x?embed\.php\?video=|embed\/)([A-Za-z0-9-]+)/i;
const PREMIUM_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?faphouse2?\.com\//i;

type Json = Record<string, unknown>;
interface Source {
  url: string;
  height: number;
}

function walk(obj: unknown, path: string): unknown {
  let cur = obj;
  for (const key of path.split("/")) {
    cur = cur && typeof cur === "object" ? (cur as Json)[key] : undefined;
  }
  return cur;
}

/** Hosts ending in `-h` must be swapped for the per-quality host listed in `hostMap`. */
function rewriteHost(
  url: string,
  sourcePath: string,
  quality: string,
  hostMap: Json,
): string | null {
  const m = /^https?:\/\/(([^./]+)\.([^/]+))/.exec(url);
  if (!m?.[2]?.endsWith("-h")) return url;
  const codec = sourcePath.includes("av1") ? "av1" : "h264";
  const hls = /\.m3u8/i.test(url);
  for (const [key, value] of Object.entries(hostMap)) {
    if (typeof value !== "string" || !key.includes(codec)) continue;
    if (hls ? key.includes("hls") : key.includes("standard") && key.includes(quality)) {
      return url.replace(m[1], `${value}.${m[3]}`);
    }
  }
  return null;
}

async function xorKey(ctx: HostContext, html: string): Promise<string | undefined> {
  const player = /src\s*=\s*"([^"]*xplayer\.js)"/.exec(html)?.[1];
  if (!player) return undefined;
  const js = await ctx.http.fetch(player);
  return /substring\(4\)\s*,\s*\w+\s*=\s*["'](xh[^'"]+)["']\s*,/.exec(js.text)?.[1];
}

async function pickStream(ctx: HostContext, html: string, page: string): Promise<string | null> {
  const json = xhInitials(html);
  if (!json) return null;
  const hostMap = (json.hostMap as Json | undefined) ?? {};
  const found: Source[] = [];
  const mp4 = walk(json, "videoModel/sources/mp4") as Json | undefined;
  for (const [q, u] of Object.entries(mp4 ?? {})) {
    const height = Number.parseInt(q, 10);
    if (typeof u === "string" && height > 0) found.push({ url: u, height });
  }
  let key: string | undefined;
  const decrypt = async (raw: string) => {
    if (!/^(?:https?:|\/|(?:[a-f0-9]{2})+$)/i.test(raw) && key === undefined) {
      key = (await xorKey(ctx, html)) ?? "xh7999";
    }
    return decryptStreamUrl(raw, page, key);
  };
  let hls: string | null = null;
  for (const player of ["xplayerSettings2", "xplayerSettings"]) {
    for (const codec of ["mp4", "h264", "av1"]) {
      const path = `${player}/sources/standard/${codec}`;
      const list = walk(json, path);
      if (!Array.isArray(list)) continue;
      for (const src of list as Json[]) {
        if (typeof src.url !== "string") continue;
        const quality = String(src.quality ?? "");
        const url = rewriteHost(await decrypt(src.url), path, quality, hostMap);
        if (!url) continue;
        if (/\.m3u8/i.test(url)) hls ??= url;
        else if (/^\d+p?$/i.test(quality))
          found.push({ url, height: Number.parseInt(quality, 10) });
      }
    }
    const hlsRaw = walk(json, `${player}/sources/hls/h264/url`);
    if (!hls && typeof hlsRaw === "string") {
      hls = rewriteHost(await decrypt(hlsRaw), "hls/h264", "", hostMap);
    }
  }
  found.sort((a, b) => b.height - a.height);
  // shortcut: always the best progressive height (no quality preference), HLS only when none.
  return found[0]?.url ?? hls;
}

function titleOf(html: string, url: string): string {
  const entity = /"videoEntity"\s*:\s*\{[^{}]*"title"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(html)?.[1];
  if (entity) {
    try {
      return JSON.parse(entity) as string;
    } catch {
      // fall through to the page title
    }
  }
  const t =
    /class="video__title">\s*([^<]+?)\s*<\/h1>/.exec(html)?.[1] ??
    /<meta property\s*=\s*"og:title"\s*content\s*=\s*"([^"]+)"/.exec(html)?.[1] ??
    /<title[^>]*>([^<>"]*?)\s*[-|]\s*xHamster[^<]*<\/title>/.exec(html)?.[1];
  return t
    ? decodeHtmlEntities(t)
    : (/\/(?:videos|movies|moments|shorts)\/([^/?#]+)/.exec(url)?.[1] ?? "xhamster");
}

type Inspected =
  | { state: "offline" }
  | { state: "online"; mediaUrl: string | null; filename: string; page: string };

async function inspect(ctx: HostContext, rawUrl: string): Promise<Inspected> {
  let url = correctXhUrl(rawUrl);
  const embed = EMBED_RE.exec(url)?.[1];
  if (embed) url = url.replace(/^(https:\/\/[^/]+).*$/, `$1/videos/${embed}`);
  const resp = await ctx.http.fetch(url, { headers: XH_HEADERS });
  const html = resp.text;
  if (
    [404, 410, 452].includes(resp.status) ||
    /<title>\s*Page was deleted\s*<\/title>/.test(html)
  ) {
    return { state: "offline" };
  }
  if (resp.status === 451) throw new Error("xhamster: unavailable for legal reasons (HTTP 451)");
  if (resp.status === 423) {
    if (/This video is visible for|friends only|password/i.test(html)) {
      throw new Error("xhamster: friends-only or password-protected video");
    }
    throw new Error("xhamster: server error 423");
  }
  if (resp.status < 200 || resp.status >= 300)
    throw new Error(`xhamster returned HTTP ${resp.status}`);
  if (/>\s*This video was deleted\s*</.test(html)) return { state: "offline" };
  if (/<div class="text">\s*In order to watch this video please prove you are a human/.test(html)) {
    // shortcut: reCAPTCHA gate not solved; upgrade once the host offers recaptcha tokens here.
    throw new Error("xhamster: captcha required");
  }
  const title = titleOf(html, resp.finalUrl);
  if (PREMIUM_RE.test(url)) {
    // shortcut: premium (faphouse) full videos need the paid API; free users get the trailer like the site.
    const trailer =
      /id="video-trailer"[^<]*data-fallback="(http[^<>"]+)"/.exec(html)?.[1] ??
      /id="video-trailer"[^<]*src="(http[^"]+)"/.exec(html)?.[1] ??
      null;
    return {
      state: "online",
      mediaUrl: trailer,
      filename: safeName(title, "faphouse", ".mp4"),
      page: url,
    };
  }
  const mediaUrl = await pickStream(ctx, html, resp.finalUrl);
  const ext = mediaUrl && /\.webm(?:[?/]|$)/i.test(mediaUrl) ? ".webm" : ".mp4";
  return {
    state: "online",
    mediaUrl,
    filename: safeName(title, "xhamster", ext),
    page: resp.finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "xhamster",
    name: "xHamster",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const home = await fetchPage(ctx, "https://xhamster.com/", "xhamster", XH_HEADERS);
    if (home && /class\s*=\s*"user-section-row"/.test(home.text))
      return { valid: true, premium: false };
    const id = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join(
      "",
    );
    const body = JSON.stringify([
      {
        name: "authorizedUserModelSync",
        requestData: {
          model: { id: null, $id: id, modelName: "authorizedUserModel", itemState: "unchanged" },
          trusted: true,
          username: account.username,
          password: account.password,
          remember: 1,
          redirectURL: null,
          captcha: "",
          "g-recaptcha-response": "",
        },
      },
    ]);
    const resp = await ctx.http.fetch("https://xhamster.com/x-api", {
      method: "POST",
      headers: {
        ...XH_HEADERS,
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body,
    });
    if (/"secondFactorRequired":\s*true/.test(resp.text)) {
      throw accountError("invalid", "xhamster: two-factor login is not supported");
    }
    if (/showCaptcha":true/.test(resp.text)) {
      // shortcut: login reCAPTCHA (v3 enterprise) not solved; log in via the website/cookies until supported.
      throw accountError("invalid", "xhamster: login needs a captcha");
    }
    const check = await fetchPage(ctx, "https://xhamster.com/", "xhamster", XH_HEADERS);
    if (!check || !/class\s*=\s*"user-section-row"/.test(check.text)) {
      throw accountError("invalid", "xhamster: wrong username or password");
    }
    // shortcut: faphouse premium subscription is not detected; account counts as free.
    return { valid: true, premium: false };
  },
  async checkOnline(ctx, url) {
    const r = await inspect(ctx, url);
    return r.state === "offline" ? r : { state: "online", filename: r.filename };
  },
  async resolveDownload(ctx, url) {
    const r = await inspect(ctx, url);
    if (r.state === "offline") throw new Error("xhamster: video not found");
    if (!r.mediaUrl) throw new Error("xhamster: no playable stream found");
    return { url: r.mediaUrl, filename: r.filename, headers: { Referer: r.page } };
  },
});
