import type { Database, SqlValue } from "sql.js";

interface Ran {
  columns: string[];
  rows: SqlValue[][];
  changes: number;
  lastRowId: number;
}

/** D1 turns booleans into 1 and 0 and refuses anything it can't store, undefined included; so does this. */
function bindable(value: unknown): SqlValue {
  if (value === null || typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  throw new TypeError(`D1_TYPE_ERROR: Type '${typeof value}' not supported`);
}

function asObject(columns: readonly string[], row: readonly SqlValue[]): Record<string, unknown> {
  const object: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    object[column] = row[index] ?? null;
  });
  return object;
}

/** Runs synchronous work as D1's asynchronous API: its result resolves, its error rejects. */
function settle<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

const RUN = Symbol("run now");

/**
 * A D1 database over an in-memory SQLite database (sql.js), for the demo, which runs the Worker's
 * code in the browser. It covers what infrared uses: prepared statements with bound values,
 * `first`, `all`, `run`, `raw`, `batch` (in one transaction) and `exec`. Everything runs
 * synchronously, so a batch never interleaves with another query.
 */
export function d1Over(sqlite: Database): D1Database {
  const counters = (): { total: number; lastRowId: number } => {
    const [row] = sqlite.exec("SELECT total_changes(), last_insert_rowid()");
    const values = row?.values[0] ?? [0, 0];
    return { total: Number(values[0]), lastRowId: Number(values[1]) };
  };

  const execute = (sql: string, values: readonly unknown[]): Ran => {
    const before = counters().total;
    const statement = sqlite.prepare(sql);
    try {
      statement.bind(values.map(bindable));
      const columns = statement.getColumnNames();
      const rows: SqlValue[][] = [];
      while (statement.step()) rows.push(statement.get());
      const after = counters();
      return { columns, rows, changes: after.total - before, lastRowId: after.lastRowId };
    } finally {
      statement.free();
    }
  };

  const result = (ran: Ran): D1Result<Record<string, unknown>> => ({
    success: true,
    results: ran.rows.map((row) => asObject(ran.columns, row)),
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: ran.rows.length,
      rows_written: ran.changes,
      last_row_id: ran.lastRowId,
      changed_db: ran.changes > 0,
      changes: ran.changes,
    },
  });

  const statement = (sql: string, values: readonly unknown[]): D1PreparedStatement => {
    const prepared = {
      bind: (...next: unknown[]) => statement(sql, next),
      first: (column?: string) =>
        settle(() => {
          const ran = execute(sql, values);
          const [row] = ran.rows;
          if (row === undefined) return null;
          const object = asObject(ran.columns, row);
          if (column === undefined) return object;
          if (!(column in object))
            throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${column})`);
          return object[column];
        }),
      all: () => settle(() => result(execute(sql, values))),
      run: () => settle(() => result(execute(sql, values))),
      raw: (options?: { columnNames?: boolean }) =>
        settle(() => {
          const ran = execute(sql, values);
          return options?.columnNames === true ? [ran.columns, ...ran.rows] : ran.rows;
        }),
      [RUN]: () => result(execute(sql, values)),
    };
    return prepared as unknown as D1PreparedStatement;
  };

  const database = {
    prepare: (sql: string) => statement(sql, []),
    batch: (statements: D1PreparedStatement[]) =>
      settle(() => {
        sqlite.run("BEGIN");
        try {
          const results = statements.map((each) => runNow(each));
          sqlite.run("COMMIT");
          return results;
        } catch (error) {
          sqlite.run("ROLLBACK");
          throw error;
        }
      }),
    exec: (sql: string) =>
      settle(() => {
        sqlite.exec(sql);
        return { count: 0, duration: 0 };
      }),
    withSession: () => database,
    dump: () => settle(() => sqlite.export().buffer),
  };
  return database as unknown as D1Database;
}

/** Runs one of d1Over's statements at once. countingD1 hands a batch its original statements. */
function runNow(statement: D1PreparedStatement): D1Result {
  const own = (statement as unknown as { [RUN]?: () => D1Result })[RUN];
  if (own === undefined) throw new Error("D1 batch: a statement from another database");
  return own();
}
