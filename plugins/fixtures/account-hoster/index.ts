import { accountError, defineHosterPlugin } from "../../sdk/index.ts";

let badLoginCalls = 0;
const logins: Record<string, number> = {};

// Test-only hoster exercising account login, failover (invalid -> re-login, quota -> next, free fallback),
// premium URL resolution, and sessions (filenames report the session number and logins in this host).
export default defineHosterPlugin({
  manifest: {
    id: "test.account-hoster",
    name: "Account Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/acct/"],
  },

  canHandle(url: string): boolean {
    return url.includes("/acct/");
  },

  async login(_ctx, account) {
    if (account.username === "session" || account.username === "stale") {
      logins[account.username] = (logins[account.username] ?? 0) + 1;
      return { valid: true, session: `tok-${account.username}-${logins[account.username]}` };
    }
    if (account.username === "invalid") {
      return { valid: false };
    }
    if (account.username === "flaky") {
      throw new Error("network unreachable");
    }
    if (account.username === "bad") {
      badLoginCalls += 1;
      if (badLoginCalls === 1) {
        return { valid: true, premium: true, session: "tok-bad-1" };
      }
      return { valid: false };
    }
    if (account.username === "quota") {
      return { valid: true, premium: true, trafficLeftBytes: 0 };
    }
    if (account.username === "good") {
      return {
        valid: true,
        premium: true,
        expiresAt: 4_102_444_800_000,
        trafficLeftBytes: 1_048_576,
      };
    }
    return { valid: false };
  },

  async checkOnline(_ctx, _url) {
    return { state: "online", filename: "acct.bin" };
  },

  async resolveDownload(_ctx, url, account) {
    if (!account) {
      return { url: url.replace("/acct/", "/free/"), filename: "free.bin" };
    }
    if (account.username === "bad") {
      throw accountError("invalid", "session rejected");
    }
    if (account.username === "session" || account.username === "stale") {
      if (account.session === "tok-stale-1") {
        throw accountError("invalid", "session expired");
      }
      // The filename must not contain the session itself (the DB-scan test looks for it).
      const s = account.session?.split("-").pop();
      const name = `${account.username}-s${s}-l${logins[account.username] ?? 0}.bin`;
      return { url: url.replace("/acct/", "/premium/"), filename: name };
    }
    if (account.username === "quota") {
      throw accountError("quota", "daily quota exceeded");
    }
    if (account.username === "good") {
      return { url: url.replace("/acct/", "/premium/"), filename: "premium.bin" };
    }
    throw accountError("invalid", "unknown account");
  },
});
