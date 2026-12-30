import initSqlJs from "sql.js";
import { beforeEach, describe, expect, it } from "vitest";
import { countingD1 } from "../../worker/db/counting";
import { d1Over } from "./d1";

const SQL = await initSqlJs();

let db: D1Database;

beforeEach(() => {
  const sqlite = new SQL.Database();
  sqlite.run("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, done INTEGER)");
  db = d1Over(sqlite);
});

describe("d1Over", () => {
  it("binds values and reads rows as D1 does", async () => {
    const insert = db.prepare("INSERT INTO notes (title, done) VALUES (?, ?)");
    const first = await insert.bind("one", true).run();
    await insert.bind("two", false).run();

    expect(first.meta.changes).toBe(1);
    expect(first.meta.last_row_id).toBe(1);
    expect(first.meta.rows_written).toBe(1);
    const all = await db.prepare("SELECT title, done FROM notes ORDER BY id").all();
    expect(all.results).toEqual([
      { title: "one", done: 1 },
      { title: "two", done: 0 },
    ]);
    expect(all.meta.changes).toBe(0);
    expect(await db.prepare("SELECT title FROM notes WHERE id = ?").bind(2).first("title")).toBe(
      "two",
    );
    expect(await db.prepare("SELECT * FROM notes WHERE id = 9").first()).toBeNull();
    expect(await db.prepare("SELECT id, title FROM notes").raw({ columnNames: true })).toEqual([
      ["id", "title"],
      [1, "one"],
      [2, "two"],
    ]);
  });

  it("refuses undefined and a missing column, as D1 does", async () => {
    await expect(
      db.prepare("INSERT INTO notes (title) VALUES (?)").bind(undefined).run(),
    ).rejects.toThrow("D1_TYPE_ERROR");
    await db.prepare("INSERT INTO notes (title) VALUES ('one')").run();
    await expect(db.prepare("SELECT title FROM notes").first("nope")).rejects.toThrow(
      "D1_COLUMN_NOTFOUND",
    );
  });

  it("runs a batch in one transaction, keeping nothing when a statement fails", async () => {
    const insert = db.prepare("INSERT INTO notes (title) VALUES (?)");
    const results = await db.batch([insert.bind("one"), insert.bind("two")]);
    expect(results.map((result) => result.meta.changes)).toEqual([1, 1]);

    await expect(
      db.batch([insert.bind("three"), db.prepare("INSERT INTO notes (title) VALUES (NULL)")]),
    ).rejects.toThrow();
    expect(await db.prepare("SELECT COUNT(*) AS count FROM notes").first("count")).toBe(2);
  });

  it("works under the usage counter the Worker wraps it in", async () => {
    const counted = countingD1(db);
    const insert = counted.db.prepare("INSERT INTO notes (title) VALUES (?)");
    await counted.db.batch([insert.bind("one"), insert.bind("two")]);
    expect(await counted.db.prepare("SELECT COUNT(*) AS count FROM notes").first("count")).toBe(2);
    expect(counted.totals).toEqual({ queries: 3, rowsRead: 1, rowsWritten: 2 });
  });
});
