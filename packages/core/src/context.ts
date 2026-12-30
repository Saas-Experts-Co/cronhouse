import type { InstallationConfig } from "./schemas/config.js";
import type { SearchIndex } from "./index-db/types.js";
import type { User } from "./schemas/user.js";

/** The signed-in person behind a daemon request. */
export type Actor = {
  userId: string;
  slug: string;
  role: User["role"];
};

export type Ctx = {
  home: string;
  config: InstallationConfig;
  index: SearchIndex;
  /** Unset for the local CLI and the scheduler, which have full access. */
  actor?: Actor;
};
