import { apiError, apiFetch, type ErrorCodes, loginOrInvalid } from "../../lib/multihost.ts";
import { accountError, defineMultihostPlugin, type HostContext } from "../../sdk/index.ts";

const API = "https://debriditalia.com/api.php";

// `generate` answers with a plain `ERROR: <code>` body: a rejected login is an account error,
// a missing host / per-host bandwidth cap parks the host. Everything else stays a plain error.
const CODES: ErrorCodes<string> = {
  invalid: ["login_error"],
  hostDown: ["not_supported", "bandwidth_limit"],
  quota: [],
};

/** `check=on` answers XML: `valid` or `expired` for known credentials, `invalid` for a rejection. */
async function checkLogin(
  ctx: HostContext,
  account: { username: string; password: string },
): Promise<{ premium: boolean; expiresAt?: number }> {
  const resp = await apiFetch(
    ctx,
    `${API}?check=on&u=${encodeURIComponent(account.username)}&p=${encodeURIComponent(account.password)}`,
  );
  const status = /<status>\s*([a-z]+)\s*<\/status>/i.exec(resp.text)?.[1]?.toLowerCase();
  if (status === "invalid") {
    throw accountError("invalid", "debriditalia: username or password rejected");
  }
  if (status === undefined) {
    throw new Error(`debriditalia: unexpected login response (HTTP ${resp.status})`);
  }
  const expiration = Number(/<expiration>(\d+)<\/expiration>/.exec(resp.text)?.[1]);
  return {
    premium: status === "valid",
    expiresAt: Number.isFinite(expiration) && expiration > 0 ? expiration * 1000 : undefined,
  };
}

/** `?hosts` is a quoted, comma-separated list without an array wrapper. */
function hostsFrom(text: string): string[] {
  const quoted = text.match(/"([^"]+)"/g) ?? [];
  return [
    ...new Set(
      quoted.map((entry) => entry.slice(1, -1).toLowerCase()).filter((host) => host.includes(".")),
    ),
  ];
}

export default defineMultihostPlugin({
  manifest: {
    id: "debriditalia",
    name: "Debrid Italia",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The API takes the username and password on every call, so there is no session to keep.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = await checkLogin(ctx, account);
      const list = await apiFetch(ctx, `${API}?hosts`);
      return {
        valid: true,
        premium: info.premium,
        expiresAt: info.expiresAt,
        hosts: hostsFrom(list.text),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const resp = await apiFetch(
      ctx,
      `${API}?generate=on&u=${encodeURIComponent(account.username)}&p=${encodeURIComponent(account.password)}&link=${encodeURIComponent(url)}`,
    );
    const text = resp.text.trim();
    if (text.startsWith("ERROR:")) {
      const code = text.slice("ERROR:".length).trim().toLowerCase();
      throw apiError(CODES, code, `debriditalia: ${code}`);
    }
    if (!/^https?:\/\//i.test(text)) {
      throw new Error(`debriditalia: no download link (HTTP ${resp.status})`);
    }
    return { url: text };
  },
});
