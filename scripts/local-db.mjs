import {DatabaseSync} from "node:sqlite";
import {readdirSync, readFileSync} from "node:fs";

export function localDatabase(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys=ON");
  const migrationDir = new URL("../drizzle/", import.meta.url);
  const migrations = readdirSync(migrationDir).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  const applied = db.prepare("PRAGMA user_version").get().user_version;
  for (const [index, file] of migrations.entries()) {
    if (index < applied) continue;
    db.exec("BEGIN");
    try {
      db.exec(readFileSync(new URL(file, migrationDir), "utf8"));
      db.exec("PRAGMA user_version=" + (index + 1) + "; COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const statement = (sql, values = []) => {
    const runNow = () => ({meta: {changes: db.prepare(sql).run(...values).changes}});
    return {
      bind: (...params) => statement(sql, params),
      first: async () => db.prepare(sql).get(...values) || null,
      runNow,
      run: async () => runNow(),
      all: async () => ({results: db.prepare(sql).all(...values)})
    };
  };
  return {
    prepare: statement,
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map(query => query.runNow());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close()
  };
}
