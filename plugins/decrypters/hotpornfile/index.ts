import { decodeHtmlEntities } from "../../lib/common.ts";
import { parseJson } from "../../lib/multihost.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?hotpornfile\\.org/(?!page(?:/|$))([^/]+)/(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DEFAULT_SITEKEY = "0x4AAAAAACGxJ80GkzeneMgr";
const AJAX_URL = "https://www.hotpornfile.org/wp-admin/admin-ajax.php";

interface UnlockResponse {
  readonly next?: string;
  readonly result?: string;
  readonly links?: string;
  readonly error?: unknown;
}

function generateCid(): string {
  const hex = "0123456789abcdef";
  let suffix = "";
  for (let i = 0; i < 16; i++) {
    suffix += hex[Math.floor(Math.random() * hex.length)];
  }
  return `1002XXXX${suffix}`;
}

function cleanTitle(raw: string | undefined, slug: string): string {
  if (!raw) {
    return decodeHtmlEntities(slug).replace(/-/g, " ").trim();
  }
  return decodeHtmlEntities(raw)
    .replace(/\s*-\s*Hotpornfile\s*$/i, "")
    .replace(/\s*-\s*Rapidgator and ddownload\.com download\s*\/\s*stream/gi, "")
    .trim();
}

export default defineDecrypterPlugin({
  manifest: {
    id: "hotpornfile",
    name: "Hotpornfile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?hotpornfile\\.org/[^/]+/\\d+/?(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid hotpornfile url");
    }
    const slug = match[1];
    const postId = match[2];
    const pageUrl = `https://www.hotpornfile.org/${slug}/${postId}`;

    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("hotpornfile post not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`hotpornfile returned HTTP ${pageResp.status}`);
    }

    const rawTitle =
      ctx.html.select(pageResp.text, "title")[0]?.text.trim() ??
      /<title>\s*([^<]+?)\s*<\/title>/i.exec(pageResp.text)?.[1];
    const packageName = cleanTitle(rawTitle, slug) || undefined;
    const siteKey =
      ctx.html
        .select(pageResp.text, ".cf-turnstile[data-sitekey]")[0]
        ?.attrs["data-sitekey"]?.trim() ?? DEFAULT_SITEKEY;

    let cid: string | undefined;
    let token: string | undefined;
    let linksHtml: string | undefined;
    let captchaAttempts = 0;

    for (let attempt = 0; attempt < 6; attempt++) {
      if (!token) {
        if (captchaAttempts >= 2) {
          throw new Error("hotpornfile captcha rejected");
        }
        captchaAttempts++;
        token = await ctx.captcha.solve({
          kind: "token",
          provider: "turnstile",
          siteKey,
          pageUrl: pageResp.finalUrl || pageUrl,
        });
      }

      const bodyParts = [
        "action=unlock_links",
        "type=download",
        `postId=${encodeURIComponent(postId)}`,
        `cid=${encodeURIComponent(cid ?? "null")}`,
      ];
      if (cid) {
        bodyParts.push("fb=true");
      }
      bodyParts.push(`challenge=${encodeURIComponent(token)}`);
      bodyParts.push("fjdw=true");

      const ajaxResp = await ctx.http.fetch(AJAX_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: pageResp.finalUrl || pageUrl,
        },
        body: bodyParts.join("&"),
      });
      if (isChallenge(ajaxResp)) {
        throw blockedError();
      }
      if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
        throw new Error(`hotpornfile ajax returned HTTP ${ajaxResp.status}`);
      }

      const data = parseJson<UnlockResponse>(ajaxResp.text);
      if (!data || typeof data !== "object") {
        throw new Error("hotpornfile ajax returned invalid JSON");
      }

      const next = data.next?.toLowerCase();
      if (next === "completed" && typeof data.result === "string") {
        linksHtml = data.result;
        break;
      }
      if (next === "links" && typeof data.links === "string") {
        linksHtml = data.links;
        break;
      }
      if (next === "ash") {
        cid = generateCid();
        continue;
      }
      if (next === "challenge") {
        token = undefined;
        continue;
      }
      break;
    }

    if (!linksHtml) {
      throw new Error("hotpornfile download links not found");
    }

    const links: string[] = [];
    const seen = new Set<string>();
    for (const m of linksHtml.matchAll(/["'](https?:\/\/[^"']+)["']/gi)) {
      const link = decodeHtmlEntities(m[1]).trim();
      if (!seen.has(link)) {
        seen.add(link);
        links.push(link);
      }
    }
    if (links.length === 0) {
      throw new Error("hotpornfile download links not found");
    }

    return { packageName, links };
  },
});
