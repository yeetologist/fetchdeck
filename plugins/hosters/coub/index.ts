import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?coub\\.com/(?:view|embed)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface Coub {
  readonly title?: string;
  readonly raw_video_title?: string;
  readonly created_at?: string;
  readonly file_versions?: {
    readonly share?: { readonly default?: string };
    readonly html5?: { readonly video?: { readonly high?: { readonly url?: string } } };
  };
}

type Info =
  | { readonly found: false }
  | { readonly found: true; readonly filename: string; readonly url: string };

async function info(ctx: HostContext, url: string): Promise<Info> {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    throw new Error("invalid coub url");
  }
  const resp = await ctx.http.fetch(`https://coub.com/api/v2/coubs/${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // Private and deleted items answer 403 with CanCan::AccessDenied.
  if (resp.status === 403 || resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`coub returned HTTP ${resp.status}`);
  }
  const coub = parseJsonObject<Coub>(resp.text, "coub");
  const date = /^\d{4}-\d{2}-\d{2}/.exec(coub.created_at ?? "")?.[0];
  // The share file is a plain mp4; the html5 variant is the muted fallback.
  const media =
    coub.file_versions?.share?.default ?? coub.file_versions?.html5?.video?.high?.url ?? "";
  if (!media) {
    throw new Error("coub item has no video file");
  }
  const title = coub.raw_video_title || coub.title || id;
  return {
    found: true,
    filename: safeName(`${date ? `${date}_` : ""}${title}`, id, ".mp4"),
    url: media,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "coub",
    name: "Coub",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    return r.found ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("coub item not found");
    }
    return { url: r.url, filename: r.filename };
  },
});
