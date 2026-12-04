import { cookieHeader, decodeHtmlEntities, headerValue, parseHumanSize } from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?makinamania\\.(?:com|net)/(?:(?:download/|descargar-)[^?#]+(?:[?#].*)?|index\\.php\\?action=dlattach;topic=\\d+(?:\\.0)?;attach=\\d+(?:[&#].*)?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const ATTACH_RE =
  /^https?:\/\/(?:www\.)?makinamania\.(?:com|net)\/index\.php\?action=dlattach;topic=\d+(?:\.0)?;attach=\d+(?:[&#].*)?(?:[/?#].*)?$/i;
const LOGIN_URL = "https://www.makinamania.net/index.php?action=login2";

function normalizePageUrl(url: string): string {
  return url.replace(/^http:\/\//i, "https://");
}

function cleanFilename(name: string): string {
  return decodeHtmlEntities(name)
    .replace(/_\(MAKINAMANIA\.COM\)/gi, "")
    .trim();
}

function filenameFromHeaders(headers: Readonly<Record<string, string>>): string | undefined {
  const cd = headerValue(headers, "content-disposition");
  if (!cd) {
    return undefined;
  }
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(cd);
  if (utf8Match?.[1]) {
    try {
      return cleanFilename(decodeURIComponent(utf8Match[1].trim()));
    } catch {
      return cleanFilename(utf8Match[1].trim());
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(cd);
  return plainMatch?.[1] ? cleanFilename(plainMatch[1]) : undefined;
}

function filenameFromUrl(url: string): string | undefined {
  const clean = url.split(/[?#]/)[0];
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  if (!last || last === "descarga.php") {
    return undefined;
  }
  try {
    return cleanFilename(decodeURIComponent(last));
  } catch {
    return cleanFilename(last);
  }
}

function authHeaders(session?: string): Record<string, string> {
  return session ? { Cookie: session } : {};
}

function extractGateUrl(html: string): string | undefined {
  const jsMatch = /javascript:download\('(https?:\/\/[^"']+)'\)/i.exec(html);
  if (jsMatch?.[1]) {
    return decodeHtmlEntities(jsMatch[1]);
  }
  const machinesMatch =
    /["'](https?:\/\/machines\.[^/]+\/descargas\/descarga\.php\?id=[^"']+)["']/i.exec(html);
  if (machinesMatch?.[1]) {
    return decodeHtmlEntities(machinesMatch[1]);
  }
  return undefined;
}

function extractPageMeta(
  ctx: HostContext,
  html: string,
): { filename?: string; sizeBytes?: number } {
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const filename = ogTitle ? cleanFilename(ogTitle) : undefined;
  const sizeRaw =
    /(?:&nbsp;|\u00a0|\s)*Tama(?:ñ|n|.)o\s*:\s*([^<\r\n]+)/i.exec(html)?.[1] ?? undefined;
  const sizeBytes = parseHumanSize(sizeRaw);
  return { filename, sizeBytes };
}

async function resolveAttach(
  ctx: HostContext,
  url: string,
  session?: string,
): Promise<{ found: false } | { found: true; filename?: string; sizeBytes?: number }> {
  const resp = await ctx.http.fetch(url, {
    method: "HEAD",
    headers: authHeaders(session),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`makinamania returned HTTP ${resp.status}`);
  }
  const contentType = headerValue(resp.headers, "content-type") ?? "";
  if (contentType.toLowerCase().includes("text/html")) {
    return { found: false };
  }
  const lenRaw = headerValue(resp.headers, "content-length");
  const parsedLen = lenRaw ? Number.parseInt(lenRaw, 10) : Number.NaN;
  const sizeBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined;
  return {
    found: true,
    filename: filenameFromHeaders(resp.headers) ?? filenameFromUrl(resp.finalUrl || url),
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "makinamania",
    name: "MakinaMania",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.username.trim().length === 0 || account.password.length === 0) {
        throw accountError("invalid", "makinamania username and password are required");
      }
      const body =
        `user=${encodeURIComponent(account.username)}` +
        `&passwrd=${encodeURIComponent(account.password)}` +
        `&cookielength=999&hash_passwrd=`;
      const resp = await ctx.http.fetch(LOGIN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const location = headerValue(resp.headers, "location") ?? "";
      const finalUrl = resp.finalUrl ?? "";
      const loggedIn =
        location.includes("sa=check") ||
        finalUrl.includes("sa=check") ||
        /action=logout/i.test(resp.text);
      if (!loggedIn) {
        throw accountError("invalid", "makinamania rejected the credentials");
      }
      const session = cookieHeader(resp.headers);
      if (!session) {
        throw new Error("makinamania login returned no session cookies");
      }
      return {
        valid: true,
        premium: false,
        session,
      };
    });
  },

  async checkOnline(ctx, url, account) {
    if (!URL_RE.test(url)) {
      return { state: "offline" };
    }
    const pageUrl = normalizePageUrl(url);
    if (ATTACH_RE.test(pageUrl)) {
      const attach = await resolveAttach(ctx, pageUrl, account?.session);
      return attach.found
        ? { state: "online", filename: attach.filename, sizeBytes: attach.sizeBytes }
        : { state: "offline" };
    }
    const resp = await ctx.http.fetch(pageUrl, {
      headers: authHeaders(account?.session),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      (resp.finalUrl ?? "").includes("descargas-busca=")
    ) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`makinamania returned HTTP ${resp.status}`);
    }
    const meta = extractPageMeta(ctx, resp.text);
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid makinamania url");
    }
    const pageUrl = normalizePageUrl(url);
    if (ATTACH_RE.test(pageUrl)) {
      const attach = await resolveAttach(ctx, pageUrl, account?.session);
      if (!attach.found) {
        throw new Error("attachment not found on makinamania");
      }
      return {
        url: pageUrl,
        filename: attach.filename,
        headers: account?.session ? { Cookie: account.session } : undefined,
      };
    }

    const pageResp = await ctx.http.fetch(pageUrl, {
      headers: authHeaders(account?.session),
    });
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (
      pageResp.status === 404 ||
      pageResp.status === 410 ||
      (pageResp.finalUrl ?? "").includes("descargas-busca=")
    ) {
      throw new Error("file not found on makinamania");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`makinamania returned HTTP ${pageResp.status}`);
    }

    const meta = extractPageMeta(ctx, pageResp.text);
    const gateUrl = extractGateUrl(pageResp.text);
    if (!gateUrl) {
      if (!account?.session) {
        throw new Error("makinamania: account required to download this file");
      }
      throw new Error("makinamania download link not found");
    }

    const gateResp = await ctx.http.fetch(gateUrl, {
      method: "HEAD",
      headers: {
        ...authHeaders(account?.session),
        Referer: pageResp.finalUrl || pageUrl,
      },
    });
    if (isChallenge(gateResp)) {
      throw blockedError();
    }
    if (
      gateResp.status === 404 ||
      gateResp.status === 410 ||
      /No se ha encontrado el archivo/i.test(gateResp.text)
    ) {
      throw new Error("file not found on makinamania");
    }
    if (gateResp.status < 200 || gateResp.status >= 400) {
      throw new Error(`makinamania download gate returned HTTP ${gateResp.status}`);
    }

    const directUrl =
      headerValue(gateResp.headers, "location") ??
      (gateResp.finalUrl && gateResp.finalUrl !== gateUrl ? gateResp.finalUrl : undefined);
    if (!directUrl) {
      throw new Error("makinamania redirect target not found");
    }

    const finalFilename =
      filenameFromHeaders(gateResp.headers) ?? filenameFromUrl(directUrl) ?? meta.filename;

    return {
      url: decodeHtmlEntities(directUrl),
      filename: finalFilename,
    };
  },
});
