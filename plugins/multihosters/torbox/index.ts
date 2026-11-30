import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://api.torbox.app/v1/api";

// Error strings from the public API docs (api-docs.torbox.app).
const CODES: ErrorCodes<string> = {
  invalid: ["BAD_TOKEN", "AUTH_ERROR", "NO_AUTH"],
  // DOWNLOAD_LIMIT_REACHED is a per-host daily limit.
  hostDown: ["UNSUPPORTED_SITE", "DOWNLOAD_LIMIT_REACHED"],
  // All account limits here are temporary, and quota sticks until a manual recheck.
  quota: [],
};

interface Envelope<T> {
  success?: boolean;
  error?: string | null;
  detail?: string;
  data?: T;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Envelope<T>>(resp.text);
  if (body?.success === true && body.data !== undefined && body.data !== null) {
    return body.data;
  }
  const code = body?.error ?? (resp.status === 401 ? "AUTH_ERROR" : undefined);
  throw apiError(
    CODES,
    code,
    `torbox: ${body?.detail ?? `HTTP ${resp.status}`}${code ? ` (${code})` : ""}`,
  );
}

interface WebDownload {
  name?: string;
  download_present?: boolean;
  download_finished?: boolean;
  cached?: boolean;
  files?: { id?: number }[];
}

export default defineMultihostPlugin({
  manifest: {
    id: "torbox",
    name: "TorBox",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from torbox.app/settings.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const user = check<{ plan?: number; premium_expires_at?: string | null }>(
        await apiFetch(ctx, `${API}/user/me`, account.password),
      );
      const hosters = check<{ domains?: string[]; status?: boolean }[]>(
        await apiFetch(ctx, `${API}/webdl/hosters`, account.password),
      );
      const expiresAt = user.premium_expires_at ? Date.parse(user.premium_expires_at) : Number.NaN;
      return {
        valid: true,
        premium: (user.plan ?? 0) > 0,
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
        hosts: hosters.filter((h) => h.status !== false).flatMap((h) => h.domains ?? []),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const key = account.password;
    const created = check<{ webdownload_id?: number }>(
      await apiFetch(ctx, `${API}/webdl/createwebdownload`, key, form({ link: url })),
    );
    const id = String(created.webdownload_id ?? "");
    if (!id) {
      throw new Error("torbox: no web download id in response");
    }
    const item = check<WebDownload>(
      await apiFetch(ctx, `${API}/webdl/mylist?id=${id}&bypass_cache=true`, key),
    );
    if (!item.download_present || !(item.cached || item.download_finished)) {
      // shortcut: no polling while TorBox fetches the file; park the host and retry later. Poll mylist if users need it.
      throw hostUnavailableError("torbox: web download is still being prepared");
    }
    const fileId = item.files?.[0]?.id;
    const query = form({
      token: key,
      web_id: id,
      ...(fileId === undefined ? {} : { file_id: String(fileId) }),
    });
    const link = check<string>(await apiFetch(ctx, `${API}/webdl/requestdl?${query}`, key));
    return { url: link, filename: item.name };
  },
});
