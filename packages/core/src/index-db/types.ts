import type { AuthDb, AuthStore } from "./auth-store.js";

export type ObjectType =
  | "user"
  | "channel"
  | "tag"
  | "project"
  | "agent"
  | "skill"
  | "task"
  | "run"
  | "proposal"
  | "report"
  | "notification"
  | "chat";

export type AssigneeKind = "user" | "agent" | "none";

export type ObjectRow = {
  id: string;
  type: ObjectType;
  slug: string | null;
  title: string | null;
  status: string | null;
  projectSlug: string | null;
  channelSlug: string | null;
  assigneeKind: AssigneeKind;
  assigneeSlug: string | null;
  path: string;
  updatedAt: string;
  isDeleted: boolean;
};

export type ScheduleRow = {
  taskId: string;
  cronExpression: string;
  timezone: string;
  paused: boolean;
  nextFireAt: string;
};

export type ListQuery = {
  type?: ObjectType;
  status?: string;
  channelSlug?: string;
  projectSlug?: string;
  tagSlug?: string;
  assignee?: string;
  search?: string;
  includeDeleted?: boolean;
  recurring?: boolean;
};

export interface SearchIndex {
  /** Sign-in rows. They live only in this database, so an index rebuild must leave them alone. */
  auth: AuthStore;
  authDb: AuthDb;
  upsert(row: ObjectRow): Promise<void>;
  remove(id: string): Promise<void>;
  get(id: string): Promise<ObjectRow | null>;
  list(query: ListQuery): Promise<ObjectRow[]>;
  replaceTags(objectId: string, tagSlugs: string[]): Promise<void>;
  upsertSchedule(row: ScheduleRow): Promise<void>;
  removeSchedule(taskId: string): Promise<void>;
  dueSchedules(nowIso: string): Promise<ScheduleRow[]>;
  nextSchedule(): Promise<ScheduleRow | null>;
  counts(): Promise<Record<string, number>>;
  close(): Promise<void>;
}
