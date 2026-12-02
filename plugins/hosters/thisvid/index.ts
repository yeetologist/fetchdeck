import { createKvsHoster } from "../../lib/kvs.ts";

export default createKvsHoster({
  id: "thisvid",
  name: "ThisVid",
  version: "0.1.0",
  sites: [{ host: "thisvid.com" }],
  preferYtdlp: true,
});
