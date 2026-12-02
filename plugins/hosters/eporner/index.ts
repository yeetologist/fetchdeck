import {
  cookieHeader,
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
} from "../../lib/common.ts";
import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:\w+\.)?eporner\.com\/(?:(?:hd-porn\/|video-)(\w+)|embed\/([A-Za-z0-9]+)|dload\/(\w+)\/\d+\/\d+-\d+p(?:-av1)?\.mp4|(photo)\/([A-Za-z0-9]+))/i;
const URL_PATTERN = URL_RE.source;
const BASE = "https://www.eporner.com";
const AGE_RE =
  /id\s*=\s*"agegate-title"|<title>\s*(?:Altersverifizierung|Eporner Age Verification)/;
// Anonymous users only get official downloads below 1080p.
const FREE_BLOCKED = /\/(?:2160|1440|1080)p?\//;

interface Sources {
  readonly sources?: { readonly mp4?: Record<string, { labelShort?: string; src?: string }> };
}

/** Base-36 form of the player hash, four 32-bit hex blocks. */
export function convertHash(hash: string): string {
  return [0, 8, 16, 24].map((i) => Number.parseInt(hash.slice(i, i + 8), 16).toString(36)).join("");
}

/** Biggest official H.264 download, and whether a better one was withheld. */
function officialDownload(text: string, account?: AccountCredentials) {
  let best: { url: string; size: number } | undefined;
  let skipped = false;
  for (const m of text.matchAll(
    /href="(\/dload\/[^<>"]+)"[^>]*>[^<]* MP4 \((\d+)p, ([^<>")]+)\)<\/a>/g,
  )) {
    const [, path = "", , info = ""] = m;
    if (/av1/i.test(path)) continue;
    if (!account && FREE_BLOCKED.test(path)) {
      skipped = true;
      continue;
    }
    const size = parseHumanSize(info.split(",").pop()?.trim()) ?? 0;
    if (!best || size > best.size) best = { url: `${BASE}${path}`, size };
  }
  return { best, skipped };
}

function playerHash(text: string) {
  const vid = /EP\.video\.player\.vid\s*=\s*'(.*?)'/.exec(text)?.[1];
  const hash = /EP\.video\.player\.hash\s*=\s*'(.*?)'/.exec(text)?.[1];
  return vid && hash?.length === 32 ? { vid, hash } : undefined;
}

async function streamUrl(ctx: HostContext, text: string, headers: Record<string, string>) {
  const player = playerHash(text);
  if (!player) return undefined;
  const resp = await ctx.http.fetch(
    `${BASE}/xhr/video/${player.vid}?hash=${convertHash(player.hash)}&domain=www.eporner.com&pixelRatio=1&playerWidth=0&playerHeight=0&fallback=false&embed=false&supportedFormats=hls,dash,h265,vp9,av1,mp4`,
    { headers },
  );
  const mp4 = parseJsonObject<Sources>(resp.text, "eporner stream").sources?.mp4 ?? {};
  const q = (s: { labelShort?: string }) => Number.parseInt(s.labelShort ?? "", 10) || -1;
  return Object.values(mp4).sort((a, b) => q(b) - q(a))[0]?.src;
}

async function fetchItem(ctx: HostContext, url: string, account?: AccountCredentials) {
  const m = URL_RE.exec(url) ?? [];
  const photo = m[5];
  const id = m[1] ?? m[2] ?? m[3] ?? photo ?? "";
  const headers: Record<string, string> = account?.session ? { cookie: account.session } : {};
  let page = await fetchPage(
    ctx,
    photo ? `${BASE}/photo/${photo}/` : `${BASE}/video-${id}/`,
    "eporner",
    headers,
  );
  if (!page || page.text.includes('id="deletedfile"') || !page.finalUrl.includes(id)) return null;
  if (!photo && AGE_RE.test(page.text)) {
    page = await fetchPage(ctx, `${BASE}/embed/${id}/`, "eporner", headers);
    if (!page) return null;
  }
  if (AGE_RE.test(page.text)) throw new Error("age verification required (use a verified account)");
  const title = /<title>\s*([^<]+?)\s*(?:-\s*EPORNER\s*)?<\/title>/i.exec(page.text)?.[1];
  return { text: page.text, photo: Boolean(photo), id, title, headers };
}

async function resolveItem(ctx: HostContext, url: string, account?: AccountCredentials) {
  const item = await fetchItem(ctx, url, account);
  if (!item) return null;
  if (item.photo) {
    const src =
      /src="(https?:\/\/[^"]+)" autoplay /.exec(item.text)?.[1] ??
      /"contentUrl"\s*:\s*"(.*?\.(?:jpe?g|png))"/.exec(item.text)?.[1] ??
      /class="mainphoto" src="(https?:\/\/[^"]+)/.exec(item.text)?.[1];
    const media = src ? decodeHtmlEntities(src) : undefined;
    return {
      media,
      filename: safeName(item.title, item.id, media ? urlExt(media, ".jpg") : ".jpg"),
    };
  }
  const { best, skipped } = officialDownload(item.text, account);
  const media =
    (skipped || !best ? await streamUrl(ctx, item.text, item.headers) : undefined) ?? best?.url;
  return { media, filename: safeName(item.title, item.id, ".mp4"), size: best?.size };
}

export default defineHosterPlugin({
  manifest: {
    id: "eporner",
    name: "Eporner",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const home = await ctx.http.fetch(`${BASE}/`);
    const csrf = /EP\.user\.csrfToken\s*=\s*'([a-f0-9]+)/.exec(home.text)?.[1] ?? "";
    const base = cookieHeader(home.headers);
    const body = `xhr=1&act=login&login=${encodeURIComponent(account.username)}&pass=${encodeURIComponent(account.password)}&googleToken=&ref=%2F`;
    const resp = await ctx.http.fetch(`${BASE}/xhr/login/`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-requested-with": "XMLHttpRequest",
        "x-csrf-token": csrf,
        ...(base ? { cookie: base } : {}),
      },
      body,
    });
    const session = [base, cookieHeader(resp.headers)].filter(Boolean).join("; ");
    const check = await ctx.http.fetch(`${BASE}/`, { headers: { cookie: session } });
    if (!check.text.includes("/logout")) throw accountError("invalid", "login failed");
    return { valid: true, premium: false, session };
  },
  async checkOnline(ctx, url, account) {
    const item = await fetchItem(ctx, url, account);
    if (!item) return { state: "offline" };
    let sizeBytes: number | undefined;
    if (!item.photo) {
      const { best, skipped } = officialDownload(item.text, account);
      if (best?.size && (!skipped || !playerHash(item.text))) {
        sizeBytes = best.size;
      }
    }
    return {
      state: "online",
      filename: safeName(item.title, item.id, item.photo ? ".jpg" : ".mp4"),
      ...(sizeBytes ? { sizeBytes } : {}),
    };
  },
  async resolveDownload(ctx, url, account) {
    const r = await resolveItem(ctx, url, account);
    if (!r) throw new Error("content not found");
    if (!r.media) throw new Error("eporner page has no stream");
    return { url: r.media, filename: r.filename };
  },
});
