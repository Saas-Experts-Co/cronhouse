import { talking } from "./chat.js";
import { org } from "./org.js";
import { people } from "./people.js";
import { running } from "./runs.js";
import { setup } from "./setup.js";
import { signin } from "./signin.js";
import { work } from "./work.js";
import type { Group } from "./world.js";

export const GROUPS: Group[] = [...setup, ...signin, ...people, ...org, ...work, ...running, ...talking];
