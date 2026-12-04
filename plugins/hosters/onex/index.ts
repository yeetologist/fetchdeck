import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?1x\\.com/photo/(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface OneXPhoto {
  readonly imageUrl: string;
  readonly filename: string;
  readonly finalUrl: string;
}

async function fetchPhoto(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; photo: OneXPhoto }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const photoId = match[1];
  const pageUrl = `https://1x.com/photo/${photoId}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*We cannot find that|>\s*404\s*<\/div/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`1x.com returned HTTP ${resp.status}`);
  }

  const imgRe = new RegExp(
    `id\\s*=\\s*["']img-${photoId}["'][^>]*src\\s*=\\s*["'](https?://[^/]+/images[^"']+)["']`,
    "i",
  );
  const rawImg =
    imgRe.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, `img#img-${photoId}[src]`)[0]?.attrs.src?.trim();
  if (!rawImg) {
    throw new Error("1x.com image url not found");
  }
  const imageUrl = decodeHtmlEntities(rawImg);

  const rawTitle = ctx.html.select(resp.text, "title")[0]?.text?.trim();
  const baseTitle = rawTitle ? decodeHtmlEntities(rawTitle).trim() : photoId;
  const extMatch = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(imageUrl);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".jpg";
  const filename = baseTitle.toLowerCase().endsWith(ext) ? baseTitle : `${baseTitle}${ext}`;

  return {
    found: true,
    photo: {
      imageUrl,
      filename,
      finalUrl: resp.finalUrl || pageUrl,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "onex",
    name: "1x.com",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchPhoto(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.photo.filename };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchPhoto(ctx, url);
    if (!result.found) {
      throw new Error("photo not found on 1x.com");
    }
    return {
      url: result.photo.imageUrl,
      filename: result.photo.filename,
      headers: { Referer: result.photo.finalUrl },
    };
  },
});
