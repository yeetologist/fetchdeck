import { bestMedia, fetchMediaList, mediaDefinition } from "../../lib/aylo.ts";
import { cookieHeader } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:(?:www|[a-z]{2})\.)?(tube8\.(?:com|es|fr))\/.+\/(\d+)\/?$/i;

function jsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

async function fetchVideo(ctx: HostContext, url: string, account?: AccountCredentials) {
  const [, host = "", id = ""] = URL_RE.exec(url) ?? [];
  const headers = account?.session ? { cookie: account.session } : undefined;
  const page = await fetchPage(
    ctx,
    `https://www.${host.toLowerCase()}/porn-video/${id}/`,
    host,
    headers,
  );
  if (!page?.finalUrl.includes(id) || page.text.length <= 100) return null;
  if (page.text.includes('class="video-removed-div"')) return null;
  if (page.text.includes('class="geo-blocked-container"')) throw new Error("GEO-blocked");
  const raw = /"video_title":"([^"]+)/.exec(page.text)?.[1];
  const title = raw ? jsonString(raw) : /<title>([^<]+)</.exec(page.text)?.[1];
  return { text: page.text, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "tube8",
    name: "Tube8",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const resp = await ctx.http.fetch("https://www.tube8.com/ajax2/login/", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-requested-with": "XMLHttpRequest",
      },
      body: `username=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}&rememberme=NO`,
    });
    if (/invalid|0\|/.test(resp.text)) throw accountError("invalid", "login failed");
    return { valid: true, premium: false, session: cookieHeader(resp.headers) ?? "" };
  },
  async checkOnline(ctx, url, account) {
    const v = await fetchVideo(ctx, url, account);
    return v ? { state: "online", filename: v.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url, account) {
    const v = await fetchVideo(ctx, url, account);
    if (!v) throw new Error("video not found");
    const first = bestMedia(mediaDefinition(v.text));
    if (!first?.videoUrl) throw new Error("tube8 page has no stream");
    // The player API returns HLS masters; the core picks the variant.
    const pick = bestMedia(await fetchMediaList(ctx, first.videoUrl));
    if (!pick?.videoUrl) throw new Error("tube8 media API has no stream");
    return { url: pick.videoUrl, filename: v.filename };
  },
});
