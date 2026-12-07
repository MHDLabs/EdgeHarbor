'use strict';
// Database access over @libsql/client. Production URLs are remote libSQL
// (libsql:// or https://); file: URLs are local-development/test only and are
// rejected by config validation in production.
//
// API: execute(sql, args) for one statement; batch(statements) applies a list
// atomically (used for migrations); transaction(fn) runs fn(tx) inside one
// interactive write transaction on the same connection.
// shortcut: interactive transactions hold the single writer on remote libSQL
// and must stay short and sequential (Phase 1 auth flows only). Upgrade to
// batch-only writes if concurrent transactions are ever needed.
const { createClient } = require('@libsql/client');

function normalizeResult(result) {
  return {
    rows: result.rows || [],
    rowsAffected: typeof result.rowsAffected === 'number' ? result.rowsAffected : 0,
    lastInsertRowid: result.lastInsertRowid,
  };
}

function createDatabase({ databaseUrl, authToken }) {
  const client = createClient({ url: databaseUrl, authToken });
  let closed = false;

  async function execute(sql, args) {
    if (closed) throw new Error('database closed');
    const result = args === undefined ? await client.execute(sql) : await client.execute({ sql, args });
    return normalizeResult(result);
  }

  async function batch(statements) {
    if (closed) throw new Error('database closed');
    const prepared = statements.map((s) => (typeof s === 'string' ? s : { sql: s.sql, args: s.args }));
    const results = await client.batch(prepared);
    return results.map(normalizeResult);
  }

  async function transaction(fn) {
    if (closed) throw new Error('database closed');
    const tx = await client.transaction('write');
    const txApi = {
      execute: async (sql, args) => normalizeResult(
        args === undefined ? await tx.execute(sql) : await tx.execute({ sql, args })),
    };
    try {
      const value = await fn(txApi);
      await tx.commit();
      return value;
    } catch (err) {
      try { await tx.rollback(); } catch { /* rollback failure: original error wins */ }
      throw err;
    }
  }

  async function ping() {
    await execute('SELECT 1');
  }

  function close() {
    if (closed) return;
    closed = true;
    client.close();
  }

  return { execute, batch, transaction, ping, close, isClosed: () => closed };
}

module.exports = { createDatabase };
