import type { InstallationConfig } from "./schemas/config.js";
import type { SearchIndex } from "./index-db/types.js";

export type Ctx = {
  home: string;
  config: InstallationConfig;
  index: SearchIndex;
};
