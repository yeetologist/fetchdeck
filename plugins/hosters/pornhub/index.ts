import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.|[a-z]{2}\.)?(pornhub(?:premium)?\.(?:com|org))\/(?:view_video\.php\?viewkey=|embed\/|(photo|(?:embed)?gif)\/)([a-z0-9]+)/i;
const URL_PATTERN = URL_RE.source;
const OFFLINE_RE =
  /class="removed"|>\s*This video has been removed\s*<|class="video-wrapper\s+video-disabled|>\s*Video has been flagged for verification|id="iconLocked"/;
const BASE = "https://www.pornhub.com";

interface Media {
  readonly videoUrl?: string;
  readonly format?: string;
  readonly quality?: unknown;
}

function height(m: Media): number {
  return typeof m.quality === "string" ? Number.parseInt(m.quality, 10) || 0 : 0;
}

function best(list: readonly Media[]): Media | undefined {
  return list.filter((m) => m.videoUrl).sort((a, b) => height(b) - height(a))[0];
}

function headers(account?: AccountCredentials): Record<string, string> {
  const cookie = ["platform=pc", "accessAgeDisclaimerPH=1", account?.session].filter(Boolean);
  return { cookie: cookie.join("; ") };
}

function origin(url: string, account?: AccountCredentials): string {
  const host = URL_RE.exec(url)?.[1]?.toLowerCase() ?? "";
  return host.includes("premium") && account?.session ? "https://www.pornhubpremium.com" : BASE;
}

/** Best progressive MP4 from the `get_media` list, else the best HLS definition. */
async function videoUrl(ctx: HostContext, text: string, base: string, acc?: AccountCredentials) {
  const defs = /"mediaDefinitions"\s*:\s*(\[.*?\])\s*,\s*"/s.exec(text)?.[1];
  const list = defs ? (JSON.parse(defs) as Media[]) : [];
  const mp4 = list.find((d) => d.format === "mp4" && d.videoUrl);
  if (mp4?.videoUrl) {
    const api = resolveRelativeUrl(base, mp4.videoUrl) ?? mp4.videoUrl;
    const resp = await ctx.http.fetch(api, { headers: headers(acc) });
    const pick = resp.text.trim().startsWith("[")
      ? best(JSON.parse(resp.text) as Media[])
      : undefined;
    if (pick?.videoUrl) return pick.videoUrl;
  }
  const hls = best(list.filter((d) => d.format === "hls"));
  return hls?.videoUrl ? (resolveRelativeUrl(base, hls.videoUrl) ?? hls.videoUrl) : undefined;
}

function photoUrl(text: string): { url: string; ext: string } | undefined {
  const gif = /<video class="centerImageVid"[^>]*>\s+<source src="(https:\/\/[^"]+)/.exec(
    text,
  )?.[1];
  if (gif) return { url: decodeHtmlEntities(gif), ext: ".mp4" };
  const section = /<div id="photoImageSection">[\s\S]*?<\/div>/.exec(text)?.[0] ?? "";
  const img =
    /<img src="([^<>"]+)"/.exec(section)?.[1] ??
    /name="twitter:image:src" content="(https?[^<>"]*?\.[A-Za-z]{3,5})"/.exec(text)?.[1];
  return img ? { url: decodeHtmlEntities(img), ext: urlExt(img, ".png") } : undefined;
}

async function fetchItem(ctx: HostContext, url: string, account?: AccountCredentials) {
  const [, , kind = "", id = ""] = URL_RE.exec(url) ?? [];
  const k = kind.toLowerCase();
  const path = k === "photo" ? `photo/${id}` : k ? `gif/${id}` : `view_video.php?viewkey=${id}`;
  const page = await fetchPage(ctx, `${origin(url, account)}/${path}`, "pornhub", headers(account));
  if (!page || OFFLINE_RE.test(page.text)) return null;
  if (
    /\/premium\/login|Upgrade to Pornhub Premium|'Buy on video player'/.test(
      page.finalUrl + page.text,
    )
  ) {
    throw accountError("invalid", "premium account or purchase required");
  }
  if (/profile\/private-lock\.png/.test(page.text)) throw new Error("private content");
  return { page, id, kind: k };
}

async function resolveItem(ctx: HostContext, url: string, account?: AccountCredentials) {
  const item = await fetchItem(ctx, url, account);
  if (!item) return null;
  const { page, id, kind } = item;
  if (kind === "photo") {
    const p = photoUrl(page.text);
    return { media: p?.url, filename: `${id}${p?.ext ?? ".jpg"}` };
  }
  if (kind) {
    // shortcut: webm only (the default format); add gif when a format preference exists.
    const webm = [...page.text.matchAll(/data-webm="(https?:\/\/[^"]+)"/g)].find((m) =>
      m[1]?.includes(id),
    )?.[1];
    const title = /data-gif-title\s*=\s*"(.*?)"/.exec(page.text)?.[1];
    return { media: webm, filename: safeName(title ? `${title}_${id}` : id, id, ".webm") };
  }
  const title =
    /<title>\s*([^<>]*?)\s*-\s*Pornhub(?:\.com)?\s*<\/title>/.exec(page.text)?.[1] ??
    /<meta property\s*=\s*"og:title"\s*content\s*=\s*"(.*?)"/.exec(page.text)?.[1];
  return {
    filename: safeName(title, id, ".mp4"),
    media: () => videoUrl(ctx, page.text, page.finalUrl, account),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornhub",
    name: "Pornhub",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  // shortcut: free-domain form login without 2FA; premium-domain cookies come from the redirect chain only.
  async login(ctx, account) {
    const form = await ctx.http.fetch(`${BASE}/login`, { headers: headers() });
    const fields = collectFormFields(
      ctx,
      /<form[^>]*>(?:(?!<\/form>)[\s\S])*?name="email"[\s\S]*?<\/form>/.exec(form.text)?.[0] ?? "",
    );
    fields.set("email", account.username);
    fields.set("password", account.password);
    fields.set("remember_me", "on");
    const base = cookieHeader(form.headers);
    const resp = await ctx.http.fetch(`${BASE}/front/authenticate`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-requested-with": "XMLHttpRequest",
        ...(base ? { cookie: base } : {}),
      },
      body: encodeFormBody(fields),
    });
    const data = parseJsonObject<{
      success?: unknown;
      message?: string;
      twoStepVerification?: number;
    }>(resp.text, "pornhub login");
    if (data.twoStepVerification === 1)
      throw accountError("invalid", "2FA accounts are not supported");
    if (Number(data.success) !== 1) throw accountError("invalid", data.message ?? "login failed");
    const session = [base, cookieHeader(resp.headers)].filter(Boolean).join("; ");
    const home = await ctx.http.fetch(`${BASE}/`, { headers: headers({ ...account, session }) });
    if (!home.text.includes("/user/logout")) throw accountError("invalid", "login failed");
    return { valid: true, premium: home.text.includes("/user/manage/start"), session };
  },
  async checkOnline(ctx, url, account) {
    const r = await resolveItem(ctx, url, account);
    return r ? { state: "online", filename: r.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url, account) {
    const r = await resolveItem(ctx, url, account);
    if (!r) throw new Error("content not found");
    const media = typeof r.media === "function" ? await r.media() : r.media;
    if (!media) throw new Error("pornhub page has no stream");
    return { url: media, filename: r.filename };
  },
});
