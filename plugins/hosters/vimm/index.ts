import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?vimm\\.net/vault/(?:\\?p=play&id=)?(\\d+)(?:#\\?media_id=(\\d+))?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VimmMedia {
  readonly ID?: string | number;
  readonly GoodTitle?: string;
  readonly Zipped?: string | number;
}

function decodeBase64Utf8(b64: string): string | null {
  try {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const clean = b64.replace(/[\s=]+/g, "");
    let bits = 0;
    let bitLen = 0;
    const bytes: number[] = [];
    for (let i = 0; i < clean.length; i++) {
      const idx = alphabet.indexOf(clean[i]);
      if (idx < 0) {
        return null;
      }
      bits = (bits << 6) | idx;
      bitLen += 6;
      if (bitLen >= 8) {
        bitLen -= 8;
        bytes.push((bits >> bitLen) & 0xff);
      }
    }
    return String.fromCharCode(...bytes);
  } catch {
    return null;
  }
}

async function fetchVaultPage(
  ctx: HostContext,
  vaultId: string,
  solveTurnstile: boolean,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string }> {
  const pageUrl = `https://vimm.net/vault/${vaultId}`;
  let resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }

  const turnstileForm = ctx.html.select(resp.text, "form#turnstile-form")[0];
  if (turnstileForm) {
    if (!solveTurnstile) {
      return { found: true, html: resp.text, finalUrl: resp.finalUrl || pageUrl };
    }
    const siteKey =
      ctx.html.select(resp.text, ".cf-turnstile[data-sitekey]")[0]?.attrs["data-sitekey"] ??
      /data-sitekey=["']([^"']+)["']/i.exec(resp.text)?.[1];
    if (!siteKey) {
      throw blockedError("missing vimm turnstile key");
    }
    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey,
      pageUrl: resp.finalUrl || pageUrl,
    });
    const fields = collectFormFields(ctx, turnstileForm.html);
    fields.set("cf-turnstile-response", token);
    const action = turnstileForm.attrs.action
      ? (resolveRelativeUrl(
          resp.finalUrl || pageUrl,
          decodeHtmlEntities(turnstileForm.attrs.action),
        ) ?? pageUrl)
      : pageUrl;
    resp = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: resp.finalUrl || pageUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
  }

  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vimm.net returned HTTP ${resp.status}`);
  }
  if (/>\s*Download unavailable/i.test(resp.text)) {
    return { found: false };
  }
  return { found: true, html: resp.text, finalUrl: resp.finalUrl || pageUrl };
}

function parseMediaEntry(
  html: string,
  requestedMediaId: string | undefined,
): { mediaId?: string; filename?: string; sizeBytes?: number } {
  const arrMatch = /(?:var|const|let)\s+(?:allMedia|media)\s*=\s*(\[[\s\S]*?\]);/i.exec(html);
  if (arrMatch) {
    try {
      const list = JSON.parse(arrMatch[1]) as unknown;
      if (Array.isArray(list) && list.length > 0) {
        const chosen =
          (requestedMediaId
            ? list.find((m) => String((m as VimmMedia)?.ID ?? "") === requestedMediaId)
            : undefined) ?? (list[0] as VimmMedia);
        if (chosen && typeof chosen === "object") {
          const item = chosen as VimmMedia;
          const mediaId = item.ID !== undefined ? String(item.ID) : undefined;
          const decoded = item.GoodTitle ? decodeBase64Utf8(item.GoodTitle) : null;
          const title = (decoded ?? item.GoodTitle ?? "").trim();
          const filename = title
            ? title.toLowerCase().endsWith(".7z")
              ? title
              : `${title}.7z`
            : undefined;
          const kb = item.Zipped !== undefined ? Number.parseInt(String(item.Zipped), 10) : 0;
          const sizeBytes = Number.isFinite(kb) && kb > 0 ? kb * 1024 : undefined;
          return { mediaId, filename, sizeBytes };
        }
      }
    } catch {
      // Fall back to form input below.
    }
  }
  const inputId = /name=["']mediaId["'][^>]*value=["'](\d+)["']/i.exec(html)?.[1];
  return { mediaId: requestedMediaId ?? inputId };
}

export default defineHosterPlugin({
  manifest: {
    id: "vimm",
    name: "Vimm's Lair",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const result = await fetchVaultPage(ctx, match[1], false);
    if (!result.found) {
      return { state: "offline" };
    }
    if (ctx.html.select(result.html, "form#turnstile-form").length > 0) {
      return { state: "unknown", filename: `${match[1]}.7z` };
    }
    const entry = parseMediaEntry(result.html, match[2]);
    return {
      state: "online",
      filename: entry.filename ?? `${match[1]}.7z`,
      sizeBytes: entry.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid vimm.net url");
    }
    const result = await fetchVaultPage(ctx, match[1], true);
    if (!result.found) {
      throw new Error("rom not found on vimm.net");
    }
    const entry = parseMediaEntry(result.html, match[2]);
    const dlHostMatch = /["']([^"']*(?:download|dl)\d+\.vimm\.net\/[^"']*)["']/i.exec(result.html);
    if (!dlHostMatch || !entry.mediaId) {
      throw new Error("vimm.net download url not found");
    }
    const base = resolveRelativeUrl(result.finalUrl, decodeHtmlEntities(dlHostMatch[1]));
    if (!base) {
      throw new Error("invalid vimm.net download url");
    }
    const sep = base.includes("?") ? "&" : "?";
    return {
      url: `${base}${sep}mediaId=${encodeURIComponent(entry.mediaId)}`,
      filename: entry.filename ?? `${match[1]}.7z`,
      headers: { Referer: result.finalUrl },
    };
  },
});
