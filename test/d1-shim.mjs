// Un D1 mínimo sobre node:sqlite (Node 22) para probar el Worker sin Miniflare: prepare/bind/first/all/run/raw y
// batch como transacción, con las migraciones de worker/migrations aplicadas.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = new URL('../worker/migrations/', import.meta.url);

const norm = (value) => {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
};

export function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }

  class Statement {
    constructor(sql, params = []) {
      this.sql = sql;
      this.params = params;
    }
    bind(...params) {
      return new Statement(this.sql, params.map(norm));
    }
    exec() {
      const statement = sqlite.prepare(this.sql);
      if (statement.columns().length) return { success: true, results: statement.all(...this.params).map((row) => ({ ...row })), meta: { changes: 0 } };
      const result = statement.run(...this.params);
      return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    }
    async all() {
      return this.exec();
    }
    async run() {
      return this.exec();
    }
    async first(column) {
      const row = this.exec().results[0];
      if (!row) return null;
      return column ? row[column] : row;
    }
    async raw() {
      return this.exec().results.map((row) => Object.values(row));
    }
  }

  return {
    sqlite,
    prepare: (sql) => new Statement(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((statement) => statement.exec());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}
