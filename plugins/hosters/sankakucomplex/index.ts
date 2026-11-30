import { headerValue, parseJsonObject } from "../../lib/common.ts";
import { form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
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

const OIDC_URL =
  "https://login.sankakucomplex.com/oidc/auth?response_type=code&scope=openid&client_id=sankaku-channel-legacy&redirect_uri=https%3A%2F%2Fchan.sankakucomplex.com%2Fsso%2Fcallback&route=login";
const AUTH_URL = "https://login.sankakucomplex.com/auth/token";
const EXCHANGE_URL = "https://sankakuapi.com/sso/token-exchange?lang=en";
const HOME_URL = "https://chan.sankakucomplex.com/en/users/home";

interface SankakuPost {
  readonly id?: string;
  readonly file_type?: string;
  readonly file_ext?: string;
  readonly file_size?: number;
  readonly file_url?: string | null;
  readonly is_premium?: boolean;
}

interface AuthResponse {
  readonly success?: boolean;
  readonly code?: string;
  readonly access_token?: string;
  readonly refresh_token?: string;
}

interface ExchangeResponse {
  readonly success?: boolean;
  readonly access_token?: string;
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
  session?: string,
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
  const headers =
    session === undefined ? API_HEADERS : { ...API_HEADERS, Authorization: `Bearer ${session}` };
  const resp = await ctx.http.fetch(apiUrl, { headers });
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

/** Username + password through the OIDC form, traded for an API token. */
async function fetchApiToken(
  ctx: HostContext,
  username: string,
  password: string,
): Promise<{
  premium: boolean;
  apiToken?: string;
}> {
  const start = await ctx.http.fetch(OIDC_URL);
  if (isChallenge(start)) {
    throw blockedError();
  }
  if (start.status < 200 || start.status >= 300) {
    throw new Error(`sankaku login page returned HTTP ${start.status}`);
  }
  const grant = /(?:^|[;,\s])_grant=([^;,\s]+)/.exec(
    headerValue(start.headers, "set-cookie") ?? "",
  )?.[1];
  if (!grant) {
    throw new Error("sankaku login grant not found");
  }

  const auth = await ctx.http.fetch(AUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: "https://login.sankakucomplex.com",
      Referer: OIDC_URL,
    },
    body: JSON.stringify({
      login: username,
      mfaParams: { login: username },
      password,
    }),
  });
  if (isChallenge(auth)) {
    throw blockedError();
  }
  const token = parseJson<AuthResponse>(auth.text);
  if (token?.success !== true || !token.access_token) {
    // shortcut: a 2FA prompt is out of scope; only the plain credential check is `invalid`.
    if (token?.success === false) {
      throw accountError("invalid", token.code ?? "sankaku rejected the login");
    }
    throw new Error(`sankaku login returned HTTP ${auth.status}`);
  }
  const accessToken = token.access_token;

  const interaction = await ctx.http.fetch(
    `https://login.sankakucomplex.com/oidc/interaction/${encodeURIComponent(grant)}/login`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: OIDC_URL,
      },
      body: form({ access_token: accessToken, state: "lang=en&theme=white" }),
    },
  );
  if (isChallenge(interaction)) {
    throw blockedError();
  }
  if (interaction.status < 200 || interaction.status >= 300) {
    throw new Error(`sankaku OIDC login returned HTTP ${interaction.status}`);
  }

  const home = await ctx.http.fetch(HOME_URL, {
    headers: {
      Cookie: `accessToken=${accessToken}; position=0; refreshToken=${token.refresh_token ?? ""}`,
    },
  });
  if (isChallenge(home)) {
    throw blockedError();
  }
  if (home.status < 200 || home.status >= 300) {
    throw new Error(`sankaku account page returned HTTP ${home.status}`);
  }
  if (!/\/users\/logout/.test(home.text)) {
    // The credentials were accepted above, so a missing logout link is a site change, not a bad login.
    throw new Error("sankaku login did not reach the account page");
  }
  const premium = /Subscription Level\s*:\s*<a[^>]*>\s*Plus\s*</i.test(home.text);

  const exchange = await ctx.http.fetch(EXCHANGE_URL, {
    method: "POST",
    headers: {
      ...API_HEADERS,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      access_token: accessToken,
      client_id: "sankaku-web-app",
      url: "https://www.sankakucomplex.com",
    }),
  });
  if (isChallenge(exchange)) {
    throw blockedError();
  }
  const api = parseJsonObject<ExchangeResponse>(exchange.text, "sankaku token exchange");
  if (api.success !== true || !api.access_token) {
    throw new Error("sankaku token exchange failed");
  }
  return { premium, apiToken: api.access_token };
}

export default defineHosterPlugin({
  manifest: {
    id: "sankakucomplex",
    name: "Sankaku Complex",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Paid accounts keep the API token, which also unlocks premium-only posts.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const { premium, apiToken } = await fetchApiToken(ctx, account.username, account.password);
      return {
        valid: true,
        premium,
        session: premium ? apiToken : undefined,
      };
    });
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

  async resolveDownload(ctx, url, account) {
    const info = await fetchPost(ctx, url, account?.session);
    if (!info.found) {
      throw new Error("post not found on sankakucomplex");
    }
    // A premium post is fine once the account session unlocked it.
    if (!info.downloadUrl || (info.accountRequired && account?.session === undefined)) {
      throw new Error("sankakucomplex post requires an account");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
      headers: { Referer: "https://www.sankakucomplex.com/" },
    };
  },
});
