import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const DL_RE = /^https?:\/\/(?:www\.)?mocha\.my\/dl\/([A-Za-z0-9_-]+)(?:\/([a-f0-9-]{36}))?/i;

function extractTokens(url: string): { shareToken: string; fileId?: string } | null {
  const match = DL_RE.exec(url);
  if (!match) return null;
  return { shareToken: match[1], fileId: match[2] };
}

function parseJson<T>(text: string): T {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object") {
    return parsed as T;
  }
  throw new Error("mocha.my returned invalid JSON");
}

interface ShareInfo {
  readonly share?: {
    readonly isActive?: boolean;
    readonly passwordProtected?: boolean;
    readonly originalName?: string;
    readonly fileSize?: number;
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mocha-my",
    name: "Mocha.my",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?mocha\\.my/dl/[A-Za-z0-9_-]+(?:/[a-f0-9-]{36})?"],
  },

  canHandle(url: string): boolean {
    return DL_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    const tokens = extractTokens(url);
    if (!tokens) return { state: "offline" };

    const apiUrl = `https://api.mocha.my/api/shares/${tokens.shareToken}`;
    const resp = await ctx.http.fetch(apiUrl, {
      headers: { Accept: "application/json" },
    });
    if (isChallenge(resp)) throw blockedError();
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status === 429) {
      return { state: "unknown" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      return { state: "unknown" };
    }

    const data = parseJson<ShareInfo>(resp.text);
    const share = data.share;
    if (!share?.isActive) {
      return { state: "offline" };
    }

    return {
      state: "online",
      filename: share.originalName,
      sizeBytes: typeof share.fileSize === "number" ? share.fileSize : undefined,
    };
  },

  async resolveDownload(_ctx: HostContext, url: string) {
    const tokens = extractTokens(url);
    if (!tokens) throw new Error("invalid mocha.my url");

    // shortcut: download requires Cloudflare Turnstile captcha + ticket system.
    // Build the download URL and let the core attempt it; yt-dlp may handle it.
    const fileId = tokens.fileId;
    const base = `https://api.mocha.my/api/shares/${tokens.shareToken}`;
    const dlUrl = fileId ? `${base}/folder/download?fileId=${fileId}` : `${base}/download`;

    throw new Error(`mocha.my download requires captcha — try with yt-dlp: ${dlUrl}`);
  },
});
