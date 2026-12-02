import {
  IWARA_API,
  IWARA_HOSTS,
  type IwaraItem,
  iwaraBaseName,
  iwaraGet,
  iwaraHeaders,
} from "../../lib/iwara.ts";
import { sha1Hex } from "../../lib/sha1.ts";
import { safeName, urlExt } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE = new RegExp(
  `^https?://(?:[A-Za-z0-9]+\\.)?(${IWARA_HOSTS})/(images?|videos?)/([A-Za-z0-9]+)`,
  "i",
);
// Signing salt the web player appends before hashing the file-list URL.
const SALT = "mSvL05GfEmeEmsEYfGCnVpEjYgTJraJN";

interface Quality {
  readonly name?: string;
  readonly src?: { readonly view?: string };
}

function height(name: string | undefined): number {
  if (!name) return -1;
  if (/^preview$/i.test(name)) return 180;
  if (/^source$/i.test(name)) return Number.MAX_SAFE_INTEGER;
  return /^(\d+)p?$/i.test(name) ? Number.parseInt(name, 10) : -1;
}

async function fetchItem(ctx: HostContext, url: string, account?: AccountCredentials) {
  const [, , type = "", id = ""] = URL_RE.exec(url) ?? [];
  const isVideo = type.toLowerCase().startsWith("video");
  const headers = iwaraHeaders(url, account?.session);
  const item = await iwaraGet<IwaraItem>(
    ctx,
    `${IWARA_API}/${isVideo ? "video" : "image"}/${id}`,
    headers,
  );
  if (!item || item.message === "errors.notFound") return null;
  return { id, isVideo, item, headers };
}

/** Best quality from the signed file list behind `fileUrl`. */
async function videoUrl(ctx: HostContext, fileUrl: string, headers: Record<string, string>) {
  const expires = /[?&]expires=([^&#]+)/.exec(fileUrl)?.[1];
  const part = /\/([^/]+)\?.*$/.exec(fileUrl)?.[1];
  if (!expires || !part) throw new Error("iwara: unexpected file URL");
  const resp = await ctx.http.fetch(fileUrl, {
    headers: {
      ...headers,
      origin: "https://www.iwara.tv",
      referer: "https://www.iwara.tv/",
      "x-version": sha1Hex(`${part}_${expires}_${SALT}`),
    },
  });
  if (resp.text.trim() === "[]") throw new Error("video is still processing");
  const list = JSON.parse(resp.text) as Quality[];
  if (!Array.isArray(list)) throw new Error("broken video");
  let best: string | undefined;
  let max = -2;
  for (const q of list) {
    const h = height(q.name);
    const view = q.src?.view;
    if (view && h > max) {
      max = h;
      best = view.startsWith("//") ? `https:${view}` : view;
    }
  }
  return best;
}

export default defineHosterPlugin({
  manifest: {
    id: "iwara",
    name: "Iwara",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const headers = { "content-type": "application/json", referer: "https://www.iwara.tv/login" };
    const resp = await ctx.http.fetch(`${IWARA_API}/user/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email: account.username, password: account.password }),
    });
    const token =
      resp.status === 200 ? (JSON.parse(resp.text) as { token?: string }).token : undefined;
    if (!token) throw accountError("invalid", "login failed");
    const final = await ctx.http.fetch(`${IWARA_API}/user/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: "",
    });
    const access = (JSON.parse(final.text) as { accessToken?: string }).accessToken;
    if (!access) throw accountError("invalid", "login failed");
    return { valid: true, premium: false, session: access };
  },
  async checkOnline(ctx, url, account) {
    const v = await fetchItem(ctx, url, account);
    if (!v) return { state: "offline" };
    return {
      state: "online",
      filename: safeName(iwaraBaseName(v.id, v.item), v.id, v.isVideo ? ".mp4" : ".jpg"),
    };
  },
  async resolveDownload(ctx, url, account) {
    const v = await fetchItem(ctx, url, account);
    if (!v) throw new Error("file not found");
    if (v.item.embedUrl) throw new Error(`externally hosted video: ${v.item.embedUrl}`);
    const file = v.item.files?.[0];
    const media = v.isVideo
      ? v.item.fileUrl && (await videoUrl(ctx, v.item.fileUrl, v.headers))
      : file?.id && file.name
        ? `https://filesq.iwara.tv/image/large/${file.id}/${encodeURIComponent(file.name)}`
        : undefined;
    if (!media) {
      if (v.item.private || v.item.message === "errors.privateVideo") {
        throw new Error("private video (account required)");
      }
      throw new Error("iwara: no download URL");
    }
    const ext = v.isVideo ? ".mp4" : urlExt(media, ".jpg");
    return { url: media, filename: safeName(iwaraBaseName(v.id, v.item), v.id, ext) };
  },
});
