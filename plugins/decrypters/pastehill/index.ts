import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { base64ToBytes } from "../../lib/mega.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?pastehill\\.com/(?:(?:download|embed)/)?([a-z0-9]+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

function linksIn(text: string): string[] {
  return [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
}

function base64Utf8(b64: string): string {
  let pct = "";
  for (const b of base64ToBytes(b64)) {
    pct += `%${b.toString(16).padStart(2, "0")}`;
  }
  return decodeURIComponent(pct);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pastehill",
    name: "PasteHill",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const slug = URL_RE.exec(url)?.[1];
    if (!slug) {
      throw new Error("unsupported pastehill URL");
    }
    const page = `https://pastehill.com/${slug}`;
    const resp = await ctx.http.fetch(page);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("paste not found on pastehill");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pastehill returned HTTP ${resp.status}`);
    }
    // shortcut: password-protected pastes are not unlocked, add a password prompt when a link needs it.
    if (/id="unlock_form"/i.test(resp.text)) {
      throw blockedError();
    }
    const token = /name="csrf-token" content="([^"]+)"/i.exec(resp.text)?.[1];
    if (!token) {
      throw new Error("pastehill page without csrf token");
    }
    const api = await ctx.http.fetch("https://pastehill.com/get-paste", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: page,
      },
      body: `slug=${encodeURIComponent(slug)}&_token=${encodeURIComponent(token)}`,
    });
    const data = parseJsonObject<{ status?: string; content?: string }>(
      api.text,
      "pastehill paste",
    );
    if (data.status === "error" || typeof data.content !== "string") {
      throw new Error("pastehill returned no paste content");
    }
    const links = linksIn(decodeHtmlEntities(base64Utf8(data.content)));
    if (links.length === 0) {
      throw new Error("pastehill paste contained no links");
    }
    const title = /name="twitter:title" content="([^"]+)"/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
