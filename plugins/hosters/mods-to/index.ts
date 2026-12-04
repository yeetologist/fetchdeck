import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?mods\\.to/([A-Za-z0-9]{10,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function detectTurnstileKey(html: string): string | undefined {
  return (
    /class="[^"]*cf-turnstile[^"]*"[^>]*data-sitekey="([^"]+)"/i.exec(html)?.[1] ??
    /data-sitekey="([^"]+)"[^>]*class="[^"]*cf-turnstile[^"]*"/i.exec(html)?.[1] ??
    /sitekey\s*[:=]\s*["']([0-9A-Za-z_-]+)["']/i.exec(html)?.[1]
  );
}

async function probePage(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mods.to returned HTTP ${resp.status}`);
  }

  const rawName =
    /<h1\s+class="title-5"[^>]*>([^<]+)</i.exec(resp.text)?.[1] ??
    /<title>([^<]+)/i.exec(resp.text)?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).trim() : fid;
  const rawSize = /<span\s+class="text-1"[^>]*>([^<]+)<\/span>/i.exec(resp.text)?.[1];
  const sizeBytes = parseHumanSize(rawSize);

  return {
    offline: false as const,
    fid,
    pageUrl: resp.finalUrl || url,
    html: resp.text,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mods-to",
    name: "Mods.to",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      throw new Error("mods.to file not found");
    }

    const hash1 = /name="hash"\s+value="([^"]+)"/i.exec(probed.html)?.[1];
    const siteKey = detectTurnstileKey(probed.html);
    if (!hash1 || !siteKey) {
      throw new Error("mods.to hash or captcha sitekey missing");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey,
      pageUrl: probed.pageUrl,
    });

    const step1 = await ctx.http.fetch(
      `https://mods.to/file/${probed.fid}?cf-turnstile-response=${encodeURIComponent(token)}&hash=${encodeURIComponent(decodeHtmlEntities(hash1))}`,
    );
    if (isChallenge(step1)) {
      throw blockedError();
    }
    const hash2 = /name="hash"\s+value="([^"]+)"/i.exec(step1.text)?.[1];
    if (!hash2) {
      throw new Error("mods.to step 2 hash missing");
    }

    const step2 = await ctx.http.fetch(
      `https://mods.to/file-download/${probed.fid}?hash=${encodeURIComponent(decodeHtmlEntities(hash2))}`,
    );
    if (isChallenge(step2)) {
      throw blockedError();
    }
    const hash3 = /name="hash"\s+value="([^"]+)"/i.exec(step2.text)?.[1];
    if (!hash3) {
      throw new Error("mods.to step 3 hash missing");
    }

    const step3 = await ctx.http.fetch(
      `https://mods.to/start/${probed.fid}?hash=${encodeURIComponent(decodeHtmlEntities(hash3))}`,
    );
    if (isChallenge(step3)) {
      throw blockedError();
    }
    const dlLink = /<a\s*id="download-link"[^>]*href="(https:\/\/[^"]+)"/i.exec(step3.text)?.[1];
    if (!dlLink) {
      throw new Error("mods.to final download link not found");
    }

    return {
      url: decodeHtmlEntities(dlLink).trim(),
      filename: probed.filename,
    };
  },
});
