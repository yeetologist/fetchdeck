import { cookieHeader, decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.)?(playvids|pornflip)\.com\/(?:[a-z]{2}\/)?(?:v\/([A-Za-z0-9_-]+)|([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+))/i;
const URL_PATTERN = URL_RE.source;
const OFFLINE_RE =
  /Video not found<|>This video has been removed|class="play-error"|class="error-sorry"|class="remove-video"/;
const QUALITIES = ["2160", "1080", "720", "480", "360"];

/** Best progressive source the page still advertises, else the HLS master. */
export function pickMedia(text: string): string | undefined {
  const vars = /flashvars="(.*?)"/.exec(text)?.[1];
  const src = vars ? decodeHtmlEntities(vars) : text;
  for (const q of QUALITIES) {
    const url =
      new RegExp(
        `video_vars(?:\\[video_urls\\])?\\[${q}p\\]= ?(https?://[^<>"]*?)(?:&(?!sec)|$)`,
      ).exec(src)?.[1] ??
      new RegExp(`${q}p="(https?://[^"]+)"`).exec(src)?.[1] ??
      new RegExp(`data-src${q}="(https?[^"]+)"`).exec(src)?.[1];
    if (url) return decodeHtmlEntities(url);
  }
  const hls = /source src="(https:\/\/[^"]+)" type="application\/x-mpegURL"/.exec(text)?.[1];
  return hls ? decodeHtmlEntities(hls) : undefined;
}

async function fetchVideo(ctx: HostContext, url: string, account?: AccountCredentials) {
  const [, site = "", v, id, slug] = URL_RE.exec(url) ?? [];
  const path = v ? `v/${v}` : `${id}/${slug}`;
  const headers = account?.session ? { cookie: account.session } : undefined;
  const page = await fetchPage(ctx, `https://www.${site.toLowerCase()}.com/${path}`, site, headers);
  if (!page || OFFLINE_RE.test(page.text)) return null;
  if (page.text.includes('class="title-hide-user"'))
    throw new Error("private video (account required)");
  const title =
    /<meta itemprop="name" content="([^<>"]+)" \/>/.exec(page.text)?.[1] ??
    /id="mediaPlayerTitleLink"[^>]*target="_blank" href="[^"]+"[^>]*>([^<]+)<\/a>/.exec(
      page.text,
    )?.[1] ??
    slug?.replace(/-/g, " ");
  return { text: page.text, filename: safeName(title, v ?? id ?? "video", ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornflip",
    name: "PornFlip / PlayVids",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const base = "https://www.pornflip.com";
    const resp = await ctx.http.fetch(`${base}/de/account/login`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-requested-with": "XMLHttpRequest",
      },
      body: `remember_me=on&back_url=&login=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`,
    });
    if (resp.text.includes('"status":"error"')) throw accountError("invalid", "login failed");
    const session = cookieHeader(resp.headers) ?? "";
    const home = await ctx.http.fetch(`${base}/`, { headers: { cookie: session } });
    if (!session.includes("sunsid") || !/account\/logout/i.test(home.text)) {
      throw accountError("invalid", "login failed");
    }
    return { valid: true, premium: false, session };
  },
  async checkOnline(ctx, url, account) {
    const v = await fetchVideo(ctx, url, account);
    return v ? { state: "online", filename: v.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url, account) {
    const v = await fetchVideo(ctx, url, account);
    if (!v) throw new Error("video not found");
    const media = pickMedia(v.text);
    if (!media) throw new Error("pornflip page has no stream");
    return { url: media, filename: v.filename };
  },
});
