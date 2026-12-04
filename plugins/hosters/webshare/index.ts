import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9]+\\.)?webshare\\.cz/(?:\\?fhash=([A-Za-z0-9]+)(?:&.*)?|([A-Za-z0-9]{10})(?:[?#].*)?|(?:#/)?file/([A-Za-z0-9]+)(?:/([^/?#]+))?(?:[/?#].*)?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function xmlTag(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const match = re.exec(xml);
  if (!match) {
    return undefined;
  }
  const value = decodeHtmlEntities(match[1]).trim();
  return value.length > 0 ? value : undefined;
}

function parseUrl(url: string): { fid: string; slug?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fid = match[1] ?? match[2] ?? match[3];
  const rawSlug = match[4];
  const slug = rawSlug ? rawSlug.replace(/-([a-z0-9]+)$/i, ".$1") : undefined;
  return { fid, slug };
}

async function postApi(ctx: HostContext, endpoint: string, body: string): Promise<string> {
  const resp = await ctx.http.fetch(`https://webshare.cz/api/${endpoint}/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`webshare.cz API returned HTTP ${resp.status}`);
  }
  return resp.text;
}

async function fetchFileInfo(
  ctx: HostContext,
  fid: string,
  slug?: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
      readonly passwordProtected: boolean;
      readonly filename: string;
      readonly sizeBytes?: number;
    }
> {
  const xml = await postApi(ctx, "file_info", `ident=${encodeURIComponent(fid)}&wst=`);
  const status = xmlTag(xml, "status")?.toUpperCase();
  const code = xmlTag(xml, "code")?.toUpperCase();
  if (code === "FILE_INFO_FATAL_2") {
    return { found: true, passwordProtected: true, filename: slug ?? fid };
  }
  if (code === "FILE_INFO_FATAL_1") {
    return { found: false };
  }
  if (status === "FATAL") {
    const msg = xmlTag(xml, "message") ?? code ?? "unknown error";
    throw new Error(`webshare.cz error: ${msg}`);
  }

  const filename = xmlTag(xml, "name") ?? slug ?? fid;
  const sizeRaw = xmlTag(xml, "size");
  const parsedSize = sizeRaw ? Number.parseInt(sizeRaw, 10) : Number.NaN;
  const sizeBytes = Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : undefined;
  const passwordProtected = xmlTag(xml, "password") === "1";

  return {
    found: true,
    passwordProtected,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "webshare",
    name: "Webshare.cz",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const info = await fetchFileInfo(ctx, parsed.fid, parsed.slug);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid webshare.cz url");
    }
    const info = await fetchFileInfo(ctx, parsed.fid, parsed.slug);
    if (!info.found) {
      throw new Error("file not found on webshare.cz");
    }
    if (info.passwordProtected) {
      throw new Error("webshare.cz file is password protected");
    }

    const xml = await postApi(ctx, "file_link", `ident=${encodeURIComponent(parsed.fid)}&wst=`);
    const link = xmlTag(xml, "link");
    if (!link || !/^https?:\/\//i.test(link)) {
      const msg = xmlTag(xml, "message") ?? xmlTag(xml, "code") ?? "download link missing";
      throw new Error(`webshare.cz error: ${msg}`);
    }

    return {
      url: link,
      filename: info.filename,
    };
  },
});
