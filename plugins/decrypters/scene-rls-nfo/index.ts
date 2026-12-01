import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://nfo\\.scene-rls\\.(?:com|net)/view/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const SELF_HOST_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?scene-rls\.(?:com|net)(?:\/|$)/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "scene-rls-nfo",
    name: "Scene-RLS NFO",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    if (!URL_RE.test(url)) {
      throw new Error("invalid scene-rls nfo url");
    }

    let resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.text.trim().length < 100) {
      throw new Error("nfo entry not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`scene-rls nfo returned HTTP ${resp.status}`);
    }

    if (/Click to Show Links|>\s*Download Links\s*</i.test(resp.text)) {
      const form = ctx.html
        .select(resp.text, "form")
        .find((el) => /Click to Show Links|Download Links/i.test(el.html));
      if (form) {
        const fields = collectFormFields(ctx, form.html);
        if (!fields.has("submit")) {
          const btnMatch = /<button[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/i.exec(
            form.html,
          );
          if (btnMatch) {
            fields.set(btnMatch[1], btnMatch[2]);
          } else {
            fields.set("submit", "submit");
          }
        }
        const action = form.attrs.action?.trim() ?? "";
        const target = action
          ? resolveRelativeUrl(resp.finalUrl || url, action)
          : resp.finalUrl || url;
        if (!target) {
          throw new Error("invalid scene-rls form action");
        }
        resp = await ctx.http.fetch(target, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: resp.finalUrl || url,
          },
          body: encodeFormBody(fields),
        });
        if (isChallenge(resp)) {
          throw blockedError();
        }
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`scene-rls POST returned HTTP ${resp.status}`);
        }
      }
    }

    const titleMatch = /<h[12][^>]*>([^<]+)<\/h[12]>/i.exec(resp.text);
    const packageName = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : undefined;

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    for (const anchor of ctx.html.select(resp.text, "a[href]")) {
      const href = anchor.attrs.href?.trim();
      if (!href || !/^https?:\/\//i.test(href)) {
        continue;
      }
      const clean = decodeHtmlEntities(href);
      if (SELF_HOST_RE.test(clean) || seen.has(clean)) {
        continue;
      }
      seen.add(clean);
      links.push({ url: clean });
    }

    if (links.length === 0) {
      throw new Error("no external links found in nfo page");
    }

    return { packageName, links };
  },
});
