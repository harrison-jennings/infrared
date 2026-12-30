/** Rows D1 reported reading and writing for the queries run through a counting database. */
export interface D1Totals {
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

/**
 * Wraps a D1 database so every query it runs adds D1's own reported row counts to `totals`. Used
 * to count infrared's usage without a separate analytics source. `first()` runs as `all()`, which
 * reads the same rows and is the only way to see the counts.
 */
export function countingD1(db: D1Database): { db: D1Database; totals: D1Totals } {
  const totals: D1Totals = { queries: 0, rowsRead: 0, rowsWritten: 0 };
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const add = (meta: Partial<D1Meta> | undefined) => {
    totals.queries++;
    totals.rowsRead += meta?.rows_read ?? 0;
    totals.rowsWritten += meta?.rows_written ?? 0;
  };
  const passThrough = (target: object, property: string | symbol): unknown => {
    const value: unknown = Reflect.get(target, property, target);
    return typeof value === "function"
      ? (value as (...args: unknown[]) => unknown).bind(target)
      : value;
  };

  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get(target, property) {
        switch (property) {
          case "bind":
            return (...values: unknown[]) => wrap(target.bind(...values));
          case "all":
            return async () => {
              const result = await target.all();
              add(result.meta);
              return result;
            };
          case "run":
            return async () => {
              const result = await target.run();
              add(result.meta);
              return result;
            };
          case "first":
            return async (column?: string) => {
              const { results, meta } = await target.all();
              add(meta);
              const row = results[0];
              if (row === undefined) return null;
              return column === undefined ? row : (row[column] ?? null);
            };
          default:
            return passThrough(target, property);
        }
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };

  const counted = new Proxy(db, {
    get(target, property) {
      if (property === "prepare") return (query: string) => wrap(target.prepare(query));
      if (property === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(
            statements.map((statement) => originals.get(statement) ?? statement),
          );
          for (const result of results) add(result.meta);
          return results;
        };
      }
      return passThrough(target, property);
    },
  });
  return { db: counted, totals };
}
