import { createXfsHoster, XFS_SITES } from "../../lib/xfilesharing.ts";

export default createXfsHoster({
  id: "xfilesharing",
  name: "XFileSharingPro",
  version: "0.1.1",
  sites: XFS_SITES,
});
