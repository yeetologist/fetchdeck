import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?huaban\\.com/pins/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface NextPinData {
  readonly props?: {
    readonly pageProps?: {
      readonly pin?: {
        readonly file?: {
          readonly key?: string;
          readonly type?: string;
        };
      };
    };
  };
}

function extFromMime(mime: string | undefined): string {
  if (!mime) {
    return ".jpg";
  }
  const lower = mime.toLowerCase();
  if (lower.includes("png")) {
    return ".png";
  }
  if (lower.includes("gif")) {
    return ".gif";
  }
  if (lower.includes("webp")) {
    return ".webp";
  }
  return ".jpg";
}

async function fetchPin(
  ctx: HostContext,
  pinId: string,
): Promise<{ found: false } | { found: true; imageUrl: string; filename: string }> {
  const resp = await ctx.http.fetch(`https://huaban.com/pins/${pinId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`huaban returned HTTP ${resp.status}`);
  }

  const contentId = /data-content-id=["'](\d+)["']/i.exec(resp.text)?.[1];
  if (contentId && contentId !== pinId) {
    return { found: false };
  }

  const nextScript = ctx.html.select(resp.text, 'script#__NEXT_DATA__[type="application/json"]')[0];
  const rawJson = nextScript?.text.trim();
  if (!rawJson) {
    return { found: false };
  }
  const parsed = parseJsonObject<NextPinData>(rawJson, "huaban pin");
  const file = parsed.props?.pageProps?.pin?.file;
  if (!file?.key) {
    return { found: false };
  }

  const ext = extFromMime(file.type);
  return {
    found: true,
    imageUrl: `https://hbimg.huaban.com/${file.key}`,
    filename: `${pinId}${ext}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "huaban",
    name: "Huaban",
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
    const result = await fetchPin(ctx, match[1]);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid huaban pin url");
    }
    const result = await fetchPin(ctx, match[1]);
    if (!result.found) {
      throw new Error("pin not found on huaban");
    }
    return {
      url: result.imageUrl,
      filename: result.filename,
    };
  },
});
