import path from "node:path";
import { openPostgresIndex } from "./postgres.js";
export async function openIndex(home, config) {
    if (config.index.driver === "sqlite") {
        const sqlitePath = path.isAbsolute(config.index.sqlitePath)
            ? config.index.sqlitePath
            : path.join(home, config.index.sqlitePath);
        const { openSqliteIndex } = await import("./sqlite.js");
        return await openSqliteIndex(sqlitePath);
    }
    const url = process.env.CRONHOUSE_DATABASE_URL || config.index.postgresUrl;
    if (!url) {
        throw new Error("Postgres index requires postgresUrl or CRONHOUSE_DATABASE_URL");
    }
    return openPostgresIndex(url);
}
