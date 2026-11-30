import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:beta|chan|idol|www)\\.sankakucomplex\\.com/(?:[a-z]{2}/)?(?:post/show|posts)/([A-Za-z0-9]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const API_HEADERS = {
  Origin: "https://www.sankakucomplex.com",
  Referer: "https://www.sankakucomplex.com/",
} as const;

interface SankakuPost {
  readonly id?: string;
  readonly file_type?: string;
  readonly file_ext?: string;
  readonly file_size?: number;
  readonly file_url?: string | null;
  readonly is_premium?: boolean;
}

const MIME_EXT: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

function resolveExtension(post: SankakuPost): string {
  const mime = post.file_type?.toLowerCase();
  if (mime && mime in MIME_EXT) {
    return MIME_EXT[mime];
  }
  if (post.file_ext) {
    return post.file_ext.replace(/^\./, "");
  }
  return "png";
}

async function fetchPost(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | {
      found: true;
      filename: string;
      sizeBytes?: number;
      downloadUrl?: string;
      accountRequired: boolean;
    }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const postId = match[1];
  const apiUrl = `https://sankakuapi.com/v2/posts?lang=en&page=1&limit=1&tags=id_range:${encodeURIComponent(postId)}`;
  const resp = await ctx.http.fetch(apiUrl, { headers: API_HEADERS });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status === 429) {
    return { found: true, filename: `${postId}.png`, accountRequired: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sankakucomplex API returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("sankakucomplex API returned invalid JSON");
  }
  if (!Array.isArray(parsed)) {
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as { code?: string }).code === "snackbar__content-belongs-to-premium-client"
    ) {
      return { found: true, filename: `${postId}.png`, accountRequired: true };
    }
    return { found: false };
  }
  const post = parsed[0] as SankakuPost | undefined;
  if (!post || String(post.id ?? "") !== postId) {
    return { found: false };
  }
  const ext = resolveExtension(post);
  const filename = `${postId}.${ext}`;
  const sizeBytes =
    typeof post.file_size === "number" && post.file_size >= 0 ? post.file_size : undefined;
  const downloadUrl = post.file_url ?? undefined;
  return {
    found: true,
    filename,
    sizeBytes,
    downloadUrl,
    accountRequired: Boolean(post.is_premium) || !downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sankakucomplex",
    name: "Sankaku Complex",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchPost(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchPost(ctx, url);
    if (!info.found) {
      throw new Error("post not found on sankakucomplex");
    }
    if (info.accountRequired || !info.downloadUrl) {
      throw new Error("sankakucomplex post requires an account");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
      headers: { Referer: "https://www.sankakucomplex.com/" },
    };
  },
});
