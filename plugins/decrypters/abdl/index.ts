import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?abdl\\.st/video/([\\w-]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TURNSTILE_SITEKEY = "0x4AAAAAABgccoPrNI6Z55n_";
const MULTIPART_BOUNDARY = "----FetchDeckBoundary7MA4YWxkTrZu0gW";

interface VerifyResponse {
  readonly success?: boolean;
  readonly k2sLink?: string;
  readonly error?: string;
}

function extractSlug(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function buildMultipart(fields: ReadonlyArray<readonly [string, string]>): string {
  return `${fields
    .map(
      ([name, value]) =>
        `--${MULTIPART_BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    )
    .join("")}--${MULTIPART_BOUNDARY}--\r\n`;
}

function parseVerifyResponse(text: string): VerifyResponse | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const direct = JSON.parse(trimmed) as unknown;
    if (direct !== null && typeof direct === "object" && !Array.isArray(direct)) {
      return direct as VerifyResponse;
    }
  } catch {
    // Fall back to line-delimited payload parsing.
  }
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.replace(/^\d+:/, "").trim();
    if (!line.startsWith("{")) {
      continue;
    }
    try {
      const entry = JSON.parse(line) as unknown;
      if (
        entry !== null &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        "success" in entry
      ) {
        return entry as VerifyResponse;
      }
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "abdl",
    name: "ABDL.ST",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const slug = extractSlug(url);
    if (!slug) {
      throw new Error("invalid abdl url");
    }

    const pageUrl = `https://abdl.st/video/${slug}`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || /<title>\s*Video Not Found\s*<\/title>/i.test(pageResp.text)) {
      throw new Error("abdl video not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`abdl returned HTTP ${pageResp.status}`);
    }

    const rawTitle =
      ctx.html.select(pageResp.text, "h1")[0]?.text.trim() ??
      ctx.html.select(pageResp.text, "title")[0]?.text.trim();
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle)
          .replace(/\s*[-|]\s*ABDL\.ST.*$/i, "")
          .trim() || undefined
      : undefined;

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey: TURNSTILE_SITEKEY,
      pageUrl: pageResp.finalUrl || pageUrl,
    });

    const verifyResp = await ctx.http.fetch("https://abdl.st/api/verify-turnstile", {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${MULTIPART_BOUNDARY}`,
        Origin: "https://abdl.st",
        Referer: pageResp.finalUrl || pageUrl,
      },
      body: buildMultipart([
        ["turnstile-token", token],
        ["video-slug", slug],
      ]),
    });
    if (isChallenge(verifyResp)) {
      throw blockedError();
    }
    if (verifyResp.status < 200 || verifyResp.status >= 300) {
      throw new Error(`abdl verify-turnstile returned HTTP ${verifyResp.status}`);
    }

    const parsed = parseVerifyResponse(verifyResp.text);
    const link = parsed?.k2sLink?.trim();
    if (!parsed?.success || !link || !/^https?:\/\//i.test(link)) {
      throw new Error(parsed?.error ? `abdl: ${parsed.error}` : "abdl video link not found");
    }

    return {
      packageName,
      links: [link],
    };
  },
});
