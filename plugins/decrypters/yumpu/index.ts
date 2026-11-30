import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const OLD_PATTERN =
  "^https?://(?:www\\.)?yumpu\\.com/[a-z]{2}/document/read/(\\d+)/([a-z0-9-]+)(?:[/?#].*)?$";
const NEW_PATTERN =
  "^https?://(?:www\\.)?yumpu\\.com/[\\w-]+/[a-z]{2}/issue/(\\d+)-([\\w-]+)(?:/read)?(?:[/?#].*)?$";
const OLD_RE = new RegExp(OLD_PATTERN, "i");
const NEW_RE = new RegExp(NEW_PATTERN, "i");

const API_BASE = "https://api.yumpu.news/1.0";

interface YumpuDetailsResponse {
  readonly success?: boolean;
  readonly message?: string;
  readonly data?: {
    readonly title?: string;
    readonly group?: {
      readonly name?: string;
    };
    readonly details?: {
      readonly base_path?: string;
      readonly directories?: {
        readonly large?: string;
      };
      readonly signed_images?: {
        readonly large?: readonly string[];
      };
    };
  };
}

function extractCookie(headers: Readonly<Record<string, string>>, name: string): string | null {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "set-cookie") {
      const match = new RegExp(`(?:^|[,;\\s])${name}=([^;\\s,]+)`).exec(value);
      if (match) {
        return match[1];
      }
    }
  }
  return null;
}

function parseDocUrl(url: string): { id: string; slug: string } | null {
  const newMatch = NEW_RE.exec(url);
  if (newMatch) {
    return { id: newMatch[1], slug: newMatch[2] };
  }
  const oldMatch = OLD_RE.exec(url);
  if (oldMatch) {
    return { id: oldMatch[1], slug: oldMatch[2] };
  }
  return null;
}

function randomHex32(): string {
  let out = "";
  for (let i = 0; i < 32; i += 1) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "yumpu",
    name: "Yumpu",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [OLD_PATTERN, NEW_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseDocUrl(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const parsed = parseDocUrl(url);
    if (!parsed) {
      throw new Error("invalid yumpu url");
    }

    const pageResp = await ctx.http.fetch(url);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("yumpu document not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`yumpu returned HTTP ${pageResp.status}`);
    }

    const token = extractCookie(pageResp.headers, "yn_caT");
    if (!token) {
      throw new Error("missing yumpu guest token cookie");
    }

    const connectResp = await ctx.http.fetch(`${API_BASE}/auth/access/connect`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fp_token: randomHex32(), country: "DE" }),
    });
    if (isChallenge(connectResp)) {
      throw blockedError();
    }

    const detailsResp = await ctx.http.fetch(`${API_BASE}/documents/${parsed.id}/details`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (isChallenge(detailsResp)) {
      throw blockedError();
    }
    if (detailsResp.status === 404) {
      throw new Error("yumpu document not found");
    }
    if (detailsResp.status < 200 || detailsResp.status >= 300) {
      throw new Error(`yumpu api returned HTTP ${detailsResp.status}`);
    }

    const payload = parseJsonObject<YumpuDetailsResponse>(detailsResp.text, "yumpu details");
    if (!payload.success || !payload.data) {
      throw new Error(payload.message || "yumpu api request failed");
    }

    const doc = payload.data;
    const basePath = doc.details?.base_path?.replace(/\/+$/, "");
    const dir = doc.details?.directories?.large?.replace(/^\/+|\/+$/g, "");
    const images = doc.details?.signed_images?.large ?? [];
    if (!basePath || !dir || images.length === 0) {
      throw new Error("no pages found in yumpu document");
    }

    let title = decodeHtmlEntities((doc.title || parsed.slug).trim());
    const groupName = doc.group?.name?.trim();
    if (groupName && !title.includes(groupName)) {
      title = `${groupName} - ${title}`;
    }

    const padWidth = String(images.length).length;
    const links: DecryptedLink[] = images.map((img, idx) => ({
      url: `${basePath}/${dir}/${img}`,
      filename: `${String(idx + 1).padStart(padWidth, "0")}_${title}.jpg`,
    }));

    return { packageName: title, links };
  },
});
