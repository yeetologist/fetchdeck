// sdk/index.ts
function accountError(kind, message) {
  return new Error(`[fetchdeck-account:${kind}] ${message}`);
}
function defineHosterPlugin(plugin) {
  return plugin;
}

// fixtures/account-hoster/index.ts
var badLoginCalls = 0;
var account_hoster_default = defineHosterPlugin({
  manifest: {
    id: "test.account-hoster",
    name: "Account Test Hoster",
    version: "0.0.1",
    kind: "hoster",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/acct/"]
  },
  canHandle(url) {
    return url.includes("/acct/");
  },
  async login(_ctx, account) {
    if (account.username === "invalid") {
      return { valid: false };
    }
    if (account.username === "flaky") {
      throw new Error("network unreachable");
    }
    if (account.username === "bad") {
      badLoginCalls += 1;
      if (badLoginCalls === 1) {
        return { valid: true, premium: true };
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
        expiresAt: 4102444800000,
        trafficLeftBytes: 1048576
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
    if (account.username === "quota") {
      throw accountError("quota", "daily quota exceeded");
    }
    if (account.username === "good") {
      return { url: url.replace("/acct/", "/premium/"), filename: "premium.bin" };
    }
    throw accountError("invalid", "unknown account");
  }
});
export {
  account_hoster_default as default
};
