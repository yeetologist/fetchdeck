import { decodeHtmlEntities, extractLinks } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "(?:controlc\\.com|tinypaste\\.com|tny\\.cz|pasted\\.co|binbox\\.io)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?!tools|terms|api|contact|login|register|press)([a-z0-9]+)(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "pasted",
    name: "ControlC / Pasted.co",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [`^https?://(?:www\\.)?${HOSTS}/[a-z0-9]+(?:[/?#].*)?$`],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid controlc paste url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      />\s*404\s*:\s*Not found|>\s*404 - Not found\s*</i.test(resp.text) ||
      />\s*This page was either removed or never existed at all|>\s*This paste either never existed or was removed/i.test(
        resp.text,
      )
    ) {
      throw new Error("paste not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`paste host returned HTTP ${resp.status}`);
    }
    if (/(Enter the correct password|has been password protected)/i.test(resp.text)) {
      throw new Error("password-protected pastes are not supported");
    }

    const bodyMatch =
      /<div class="paste-content" tabindex="0"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i.exec(resp.text) ??
      /<div[^>]*id=["']paste_content["'][^>]*>([\s\S]*?)<\/div>/i.exec(resp.text);
    if (!bodyMatch) {
      throw new Error("paste content container not found");
    }

    const decoded = decodeHtmlEntities(bodyMatch[1]);
    return extractLinks(decoded);
  },
});
