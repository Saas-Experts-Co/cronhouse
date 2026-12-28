import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const objects = sqliteTable(
  "objects",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    slug: text("slug"),
    title: text("title"),
    status: text("status"),
    projectSlug: text("project_slug"),
    channelSlug: text("channel_slug"),
    assigneeKind: text("assignee_kind").notNull(),
    assigneeSlug: text("assignee_slug"),
    path: text("path").notNull(),
    updatedAt: text("updated_at").notNull(),
    isDeleted: integer("is_deleted", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    index("idx_objects_type_status").on(t.type, t.status),
    index("idx_objects_project").on(t.projectSlug),
    index("idx_objects_channel").on(t.channelSlug),
    index("idx_objects_assignee").on(t.assigneeKind, t.assigneeSlug),
    uniqueIndex("uq_objects_type_slug").on(t.type, t.slug),
  ],
);

export const objectTags = sqliteTable(
  "object_tags",
  {
    objectId: text("object_id").notNull(),
    tagSlug: text("tag_slug").notNull(),
  },
  (t) => [uniqueIndex("uq_object_tags").on(t.objectId, t.tagSlug), index("idx_object_tags_tag").on(t.tagSlug)],
);

export const schedules = sqliteTable("schedules", {
  taskId: text("task_id").primaryKey(),
  cronExpression: text("cron_expression").notNull(),
  timezone: text("timezone").notNull(),
  paused: integer("paused", { mode: "boolean" }).notNull().default(false),
  nextFireAt: text("next_fire_at").notNull(),
});
