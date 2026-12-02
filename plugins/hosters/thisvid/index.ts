import { createKvsHoster } from "../../lib/kvs.ts";

// shortcut: no account login (site login needs a captcha), restricted videos throw "account required".
export default createKvsHoster({
  id: "thisvid",
  name: "ThisVid",
  version: "0.1.0",
  sites: [{ host: "thisvid.com" }],
  preferYtdlp: true,
});
