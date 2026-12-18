import { describe, it, expect, vi, beforeEach } from 'vitest';

interface Sqlite {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number; lastInsertRowid: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
const { DatabaseSync } = process.getBuiltinModule('node:sqlite' as 'node:fs') as unknown as {
  DatabaseSync: new (path: string) => Sqlite;
};
let sqlite: Sqlite;
const statements: string[] = [];
const numbered = (sql: string) => sql.replace(/\$(\d+)/g, '?$1');

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async () => ({
      execute: async (sql: string, params: unknown[] = []) => {
        statements.push(sql);
        const result = sqlite.prepare(numbered(sql)).run(...params);
        return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
      },
      select: async (sql: string, params: unknown[] = []) => sqlite.prepare(numbered(sql)).all(...params),
    }),
  },
}));
vi.mock('@/lib/utils/offlineUtils', () => ({ isTauriApp: () => true, isOnline: () => true }));

import { initDb } from '@/lib/db/client';

const version = () => sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'schema_version'`).all()[0].value;
const photoTables = () => sqlite.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '%colleague_photo%'`).all();

describe('migration v58', () => {
  beforeEach(() => {
    sqlite = new DatabaseSync(':memory:');
    statements.length = 0;
  });

  it('a new install never creates the table of colleague photos', async () => {
    await initDb();
    expect(photoTables()).toEqual([]);
    await initDb(); // a new install gets the latest version number at its second start
    expect(version()).toBe('58');
    expect(photoTables()).toEqual([]);
    expect(statements.filter((s) => /CREATE TABLE[^(]*colleague_photos/.test(s))).toEqual([]);
  });

  it.each(['54', '55', '56', '57'])('drops the photos from a v%s database and keeps the rest', async (from) => {
    await initDb();
    sqlite.exec(`UPDATE app_settings SET value = '${from}' WHERE key = 'schema_version';
      INSERT INTO cloud_belux_users (id, name, email, job_title, synced_at) VALUES ('u1', 'Stevens, Tom', NULL, NULL, 't')`);
    if (from !== '54') {
      sqlite.exec(`CREATE TABLE colleague_photos (user_id TEXT PRIMARY KEY, photo TEXT, fetched_at TEXT NOT NULL);
        INSERT INTO colleague_photos VALUES ('u1', 'data:image/jpeg;base64,AAA', 't'), ('u2', NULL, 't')`);
    }
    await initDb();
    expect(version()).toBe('58');
    expect(photoTables()).toEqual([]);
    expect(sqlite.prepare(`SELECT id FROM cloud_belux_users`).all()).toEqual([{ id: 'u1' }]);
    await initDb();
    expect(photoTables()).toEqual([]);
  });
});
