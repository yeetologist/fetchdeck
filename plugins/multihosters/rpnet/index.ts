import { apiFetch, form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  defineMultihostPlugin,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://premium.rpnet.biz";

/** The account endpoint's only rejection, matched exactly so a plain error text never disables it. */
const AUTH_FAILED = "Invalid authentication.";

interface Download {
  generated?: string;
  filename?: string;
  id?: number;
  error?: string;
}

interface Reply {
  error?: unknown;
  accountInfo?: { premiumExpiry?: number | null; currentServer?: string };
  downloads?: unknown;
  links?: unknown;
}

function apiUrl(params: Readonly<Record<string, string>>): string {
  return `${API}/client_api.php?${form(params)}`;
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`rpnet: unexpected response (HTTP ${resp.status})`);
  }
  const error = body.error;
  if (error === undefined) {
    return body;
  }
  const text = Array.isArray(error) ? error.join(" ") : String(error);
  if (text.trim() === AUTH_FAILED) {
    throw accountError("invalid", "rpnet: wrong customer ID or API key");
  }
  throw new Error(`rpnet: ${text}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "rpnet",
    name: "RPNet",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // Username is the customer ID, password the API key; both go into every call, so no session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check(
        await apiFetch(
          ctx,
          apiUrl({
            username: account.username,
            password: account.password,
            action: "showAccountInformation",
          }),
        ),
      );
      const expiry = info.accountInfo?.premiumExpiry ?? undefined;
      const list = await apiFetch(ctx, `${API}/hostlist.php`);
      return {
        valid: true,
        premium: expiry !== undefined,
        expiresAt: expiry !== undefined && expiry !== null ? expiry * 1000 : undefined,
        hosts: [
          ...new Set(
            list.text
              .split(",")
              .map((host) => host.trim().toLowerCase())
              .filter((host) => host.includes(".")),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const body = check(
      await apiFetch(
        ctx,
        apiUrl({
          username: account.username,
          password: account.password,
          action: "generate",
          links: url,
        }),
      ),
    );
    const raw = body.downloads ?? body.links;
    const entry = (Array.isArray(raw) ? raw[0] : raw) as Download | undefined;
    if (entry === undefined) {
      throw new Error("rpnet: no download entry in response");
    }
    if (entry.error) {
      throw new Error(`rpnet: ${entry.error}`);
    }
    if (!entry.generated) {
      // shortcut: no serverside queue polling; the file is copied to their HDD first, so the host
      // is parked and the next attempt finds the finished transfer.
      throw hostUnavailableError("rpnet: file is still being copied to their storage");
    }
    return entry.filename
      ? { url: entry.generated, filename: entry.filename }
      : { url: entry.generated };
  },
});
