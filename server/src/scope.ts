import type { RunResult } from 'better-sqlite3';
import type { Db } from './db.ts';

type Params = Record<string, unknown>;

/**
 * The only way request handlers may touch home-owned data.
 *
 * Every statement must filter on the named parameter `:home_id`, which is always bound
 * to the signed-in member's home — a caller cannot supply or override it. A statement
 * that does not mention `:home_id` is rejected before it runs.
 */
export interface HomeScope {
  readonly homeId: number;
  all<T>(sql: string, params?: Params): T[];
  get<T>(sql: string, params?: Params): T | undefined;
  run(sql: string, params?: Params): RunResult;
}

export function homeScope(db: Db, homeId: number): HomeScope {
  const prepare = (sql: string) => {
    if (!/:home_id\b/.test(sql)) {
      throw new Error(`Scoped query must filter on :home_id: ${sql}`);
    }
    return db.prepare(sql);
  };
  const bind = (params: Params = {}) => ({ ...params, home_id: homeId });

  return {
    homeId,
    all: <T>(sql: string, params?: Params) => prepare(sql).all(bind(params)) as T[],
    get: <T>(sql: string, params?: Params) => prepare(sql).get(bind(params)) as T | undefined,
    run: (sql: string, params?: Params) => prepare(sql).run(bind(params)),
  };
}
