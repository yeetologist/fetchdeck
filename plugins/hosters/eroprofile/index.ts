import { cookieHeader, decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { ACCOUNT_RE, eroHeaders, eroTitle } from "../../lib/eroprofile.ts";
import { safeName, urlExt } from "../../lib/tube.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?eroprofile\\.com/(?:m|p)/(videos|photos)/view/([A-Za-z0-9_-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.eroprofile.com";
const VIDEO_GONE =
  />\s*Video not found|>\s*The video could not be found|<title>\s*EroProfile<\/title>|>\s*Video processing failed|>\s*Album not found/;
const PHOTO_GONE =
  />\s*Photo not found|>\s*The photo could not be found|<title>\s*EroProfile\s*<\/title>|>\s*Album not found/;

type Item =
  | { readonly state: "offline" }
  | { readonly state: "account" }
  | {
      readonly state: "online";
      readonly filename: string;
      readonly media?: string;
      readonly error?: string;
    };

function mediaUrl(text: string, video: boolean): string | undefined {
  const raw = video
    ? (/file\s*:\s*'(https?:\/\/[^<>"]*?)'/.exec(text)?.[1] ??
      /<source\s*src\s*=\s*['"]([^<>"']*?)\/?['"]/.exec(text)?.[1])
    : (/<\s*div\s+class\s*=\s*"(?:viewPhotoContainer|photo-container)">\s*<\s*a\s+href="((?:https?:)?\/\/[^<>"]*?)"/.exec(
        text,
      )?.[1] ??
      /class\s*=\s*"photoPlayer"\s*src\s*=\s*"((?:https?:)?\/\/[^<>"]*?)"/.exec(text)?.[1]);
  return raw ? decodeHtmlEntities(raw).replace(/^\/\//, "https://") : undefined;
}

async function fetchItem(ctx: HostContext, url: string, session?: string): Promise<Item> {
  const [, type = "", id = ""] = URL_RE.exec(url) ?? [];
  const resp = await ctx.http.fetch(`${BASE}/m/${type}/view/${id}`, {
    headers: eroHeaders(session),
  });
  if (isChallenge(resp)) throw blockedError();
  const text = resp.text;
  if (resp.status === 403 || ACCOUNT_RE.test(text)) return { state: "account" };
  const video = type.toLowerCase() === "videos";
  if (resp.status === 404 || (video ? VIDEO_GONE : PHOTO_GONE).test(text)) {
    return { state: "offline" };
  }
  const media = mediaUrl(text, video);
  const ext = video ? ".m4v" : ".jpg";
  return {
    state: "online",
    filename: safeName(eroTitle(text), id, media ? urlExt(media, ext) : ext),
    media,
    error: /<div class="boxCnt message-text-box"[^>]*>([^<]+)<\/div>/.exec(text)?.[1]?.trim(),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "eroprofile",
    name: "EroProfile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const user = encodeURIComponent(account.username);
    const pass = encodeURIComponent(account.password);
    const resp = await ctx.http.fetch(`${BASE}/ajax_v1.php`, {
      method: "POST",
      headers: { ...eroHeaders(), "content-type": "application/x-www-form-urlencoded" },
      body: `p=profile&a=login&username=${user}&password=${pass}`,
    });
    const data = parseJsonObject<{ success?: number; alert?: string }>(
      resp.text,
      "eroprofile login",
    );
    if (data.alert || data.success !== 1) {
      throw accountError("invalid", data.alert ?? "login failed");
    }
    const session = cookieHeader(resp.headers);
    const home = await ctx.http.fetch(`${BASE}/`, { headers: eroHeaders(session) });
    if (!home.text.includes("pageHead.logout()")) throw accountError("invalid", "login failed");
    return { valid: true, premium: false, session };
  },
  async checkOnline(ctx, url, account) {
    const item = await fetchItem(ctx, url, account?.session);
    if (item.state === "offline") return { state: "offline" };
    return item.state === "online"
      ? { state: "online", filename: item.filename }
      : { state: "online" };
  },
  async resolveDownload(ctx, url, account) {
    const item = await fetchItem(ctx, url, account?.session);
    if (item.state === "offline") throw new Error("file not found");
    if (item.state === "account") throw new Error("account required");
    if (!item.media) throw new Error(item.error ?? "eroprofile page has no media URL");
    return { url: item.media, filename: item.filename };
  },
});
