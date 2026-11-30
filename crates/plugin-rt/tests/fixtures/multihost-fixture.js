// sdk/index.ts
function hostUnavailableError(message) {
  return new Error(`[fetchdeck-account:host-unavailable] ${message}`);
}
function defineMultihostPlugin(plugin) {
  return plugin;
}

// fixtures/multihost-fixture/index.ts
var busyCalls = 0;
var multihost_fixture_default = defineMultihostPlugin({
  manifest: {
    id: "test.multihost",
    name: "Multihost Test Service",
    version: "0.0.1",
    kind: "multihost",
    urlPatterns: []
  },
  async login(_ctx, account) {
    if (account.username === "invalid") {
      return { valid: false };
    }
    return { valid: true, premium: true, hosts: ["covered.test", "127.0.0.1"] };
  },
  async resolveDownload(_ctx, _url, account) {
    if (account.username === "busy" && busyCalls++ === 0) {
      throw hostUnavailableError("host temporarily unsupported");
    }
    if (account.username === "broken") {
      throw new Error("service API returned garbage");
    }
    return {
      url: `${account.password}/premium/item.bin`,
      filename: `mh-${account.username}.bin`
    };
  }
});
export {
  multihost_fixture_default as default
};
