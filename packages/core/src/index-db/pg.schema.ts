import { boolean, index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

export const objects = pgTable(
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
    isDeleted: boolean("is_deleted").notNull().default(false),
  },
  (t) => [
    index("idx_objects_type_status").on(t.type, t.status),
    index("idx_objects_project").on(t.projectSlug),
    index("idx_objects_channel").on(t.channelSlug),
    index("idx_objects_assignee").on(t.assigneeKind, t.assigneeSlug),
    uniqueIndex("uq_objects_type_slug").on(t.type, t.slug),
  ],
);

export const objectTags = pgTable(
  "object_tags",
  {
    objectId: text("object_id").notNull(),
    tagSlug: text("tag_slug").notNull(),
  },
  (t) => [uniqueIndex("uq_object_tags").on(t.objectId, t.tagSlug), index("idx_object_tags_tag").on(t.tagSlug)],
);

export const schedules = pgTable("schedules", {
  taskId: text("task_id").primaryKey(),
  cronExpression: text("cron_expression").notNull(),
  timezone: text("timezone").notNull(),
  paused: boolean("paused").notNull().default(false),
  nextFireAt: text("next_fire_at").notNull(),
});
