import { and, asc, eq, ilike, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { AUTH_PG_SQL, createAuthStore } from "./auth-store.js";
import * as authSchema from "./auth.pg.schema.js";
import * as schema from "./pg.schema.js";
const INIT_SQL = `
CREATE TABLE IF NOT EXISTS objects (
  id text PRIMARY KEY,
  type text NOT NULL,
  slug text,
  title text,
  status text,
  project_slug text,
  channel_slug text,
  assignee_kind text NOT NULL,
  assignee_slug text,
  path text NOT NULL,
  updated_at text NOT NULL,
  is_deleted boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_objects_type_status ON objects (type, status);
CREATE INDEX IF NOT EXISTS idx_objects_project ON objects (project_slug);
CREATE INDEX IF NOT EXISTS idx_objects_channel ON objects (channel_slug);
CREATE INDEX IF NOT EXISTS idx_objects_assignee ON objects (assignee_kind, assignee_slug);
CREATE UNIQUE INDEX IF NOT EXISTS uq_objects_type_slug ON objects (type, slug) WHERE slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS object_tags (
  object_id text NOT NULL,
  tag_slug text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_object_tags ON object_tags (object_id, tag_slug);
CREATE INDEX IF NOT EXISTS idx_object_tags_tag ON object_tags (tag_slug);

CREATE TABLE IF NOT EXISTS schedules (
  task_id text PRIMARY KEY,
  cron_expression text NOT NULL,
  timezone text NOT NULL,
  paused boolean NOT NULL DEFAULT false,
  next_fire_at text NOT NULL
);
`;
function fromRow(row) {
    return {
        id: row.id,
        type: row.type,
        slug: row.slug,
        title: row.title,
        status: row.status,
        projectSlug: row.projectSlug,
        channelSlug: row.channelSlug,
        assigneeKind: row.assigneeKind,
        assigneeSlug: row.assigneeSlug,
        path: row.path,
        updatedAt: row.updatedAt,
        isDeleted: row.isDeleted,
    };
}
export async function openPostgresIndex(url) {
    // The default prints "already exists, skipping" to stdout, which breaks --json.
    const client = postgres(url, { max: 4, onnotice: () => undefined });
    await client.unsafe(INIT_SQL);
    await client.unsafe(AUTH_PG_SQL);
    const db = drizzle(client, { schema });
    const authDb = { provider: "pg", db: drizzle(client, { schema: authSchema }), schema: authSchema };
    return {
        auth: createAuthStore(authDb),
        authDb,
        async upsert(row) {
            await db
                .insert(schema.objects)
                .values({
                id: row.id,
                type: row.type,
                slug: row.slug,
                title: row.title,
                status: row.status,
                projectSlug: row.projectSlug,
                channelSlug: row.channelSlug,
                assigneeKind: row.assigneeKind,
                assigneeSlug: row.assigneeSlug,
                path: row.path,
                updatedAt: row.updatedAt,
                isDeleted: row.isDeleted,
            })
                .onConflictDoUpdate({
                target: schema.objects.id,
                set: {
                    type: row.type,
                    slug: row.slug,
                    title: row.title,
                    status: row.status,
                    projectSlug: row.projectSlug,
                    channelSlug: row.channelSlug,
                    assigneeKind: row.assigneeKind,
                    assigneeSlug: row.assigneeSlug,
                    path: row.path,
                    updatedAt: row.updatedAt,
                    isDeleted: row.isDeleted,
                },
            });
        },
        async remove(id) {
            await db.delete(schema.objectTags).where(eq(schema.objectTags.objectId, id));
            await db.delete(schema.objects).where(eq(schema.objects.id, id));
        },
        async get(id) {
            const [row] = await db.select().from(schema.objects).where(eq(schema.objects.id, id)).limit(1);
            return row ? fromRow(row) : null;
        },
        async list(query) {
            const filters = [];
            if (query.type)
                filters.push(eq(schema.objects.type, query.type));
            if (query.status)
                filters.push(eq(schema.objects.status, query.status));
            if (query.channelSlug)
                filters.push(eq(schema.objects.channelSlug, query.channelSlug));
            if (query.projectSlug)
                filters.push(eq(schema.objects.projectSlug, query.projectSlug));
            if (!query.includeDeleted)
                filters.push(eq(schema.objects.isDeleted, false));
            // Ignores case, as SQLite does.
            if (query.search)
                filters.push(ilike(schema.objects.title, `%${query.search}%`));
            if (query.assignee) {
                const [kind, slug] = query.assignee.split(":");
                if (kind && slug) {
                    filters.push(eq(schema.objects.assigneeKind, kind));
                    filters.push(eq(schema.objects.assigneeSlug, slug));
                }
            }
            let rows = (await db.select().from(schema.objects).where(filters.length ? and(...filters) : undefined)).map(fromRow);
            if (query.tagSlug) {
                const tagged = new Set((await db.select().from(schema.objectTags).where(eq(schema.objectTags.tagSlug, query.tagSlug))).map((t) => t.objectId));
                rows = rows.filter((r) => tagged.has(r.id));
            }
            if (query.recurring) {
                const scheduled = new Set((await db.select().from(schema.schedules)).map((s) => s.taskId));
                rows = rows.filter((r) => scheduled.has(r.id));
            }
            return rows;
        },
        async replaceTags(objectId, tagSlugs) {
            await db.delete(schema.objectTags).where(eq(schema.objectTags.objectId, objectId));
            for (const tagSlug of tagSlugs) {
                await db.insert(schema.objectTags).values({ objectId, tagSlug });
            }
        },
        async upsertSchedule(row) {
            await db
                .insert(schema.schedules)
                .values({
                taskId: row.taskId,
                cronExpression: row.cronExpression,
                timezone: row.timezone,
                paused: row.paused,
                nextFireAt: row.nextFireAt,
            })
                .onConflictDoUpdate({
                target: schema.schedules.taskId,
                set: {
                    cronExpression: row.cronExpression,
                    timezone: row.timezone,
                    paused: row.paused,
                    nextFireAt: row.nextFireAt,
                },
            });
        },
        async removeSchedule(taskId) {
            await db.delete(schema.schedules).where(eq(schema.schedules.taskId, taskId));
        },
        async nextSchedule() {
            const [row] = await db
                .select()
                .from(schema.schedules)
                .where(eq(schema.schedules.paused, false))
                .orderBy(asc(schema.schedules.nextFireAt))
                .limit(1);
            if (!row)
                return null;
            return {
                taskId: row.taskId,
                cronExpression: row.cronExpression,
                timezone: row.timezone,
                paused: row.paused,
                nextFireAt: row.nextFireAt,
            };
        },
        async dueSchedules(nowIso) {
            const rows = await db
                .select()
                .from(schema.schedules)
                .where(and(eq(schema.schedules.paused, false), lte(schema.schedules.nextFireAt, nowIso)));
            return rows.map((s) => ({
                taskId: s.taskId,
                cronExpression: s.cronExpression,
                timezone: s.timezone,
                paused: s.paused,
                nextFireAt: s.nextFireAt,
            }));
        },
        async counts() {
            const rows = await db
                .select({ type: schema.objects.type, n: sql `count(*)` })
                .from(schema.objects)
                .groupBy(schema.objects.type);
            const out = {};
            for (const r of rows)
                out[r.type] = Number(r.n);
            return out;
        },
        async close() {
            await client.end();
        },
    };
}
