import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import config from './config/env';

const temporary = config.environment === 'test';
const databaseUrl = temporary ? process.env.TEST_DATABASE_URL : config.databaseUrl;
const directory = config.dataDirectory;
if (process.env.RENDER && !databaseUrl) throw new Error('DATABASE_URL is required on Render');
if (!temporary && (!databaseUrl || !config.encryptionKey))
  mkdirSync(directory, { recursive: true, mode: 0o700 });

function loadKey() {
  if (config.encryptionKey) return Buffer.from(config.encryptionKey, 'hex');
  if (temporary) return randomBytes(32);
  if (config.environment === 'production')
    throw new Error('Set INTEGRATION_ENCRYPTION_KEY in production');
  const keyPath = path.join(directory, 'development.key');
  if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' });
  return readFileSync(keyPath);
}
const key = loadKey();

const pg = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      max: 5,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 10000,
      allowExitOnIdle: true,
    })
  : undefined;
pg?.on('error', () => console.error('PostgreSQL idle connection failed'));
const sqlite = pg
  ? undefined
  : new (process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')).DatabaseSync(
      temporary ? ':memory:' : path.join(directory, 'agent.sqlite'),
    );

const sequence = pg ? 'rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,' : '';
const schema = `
  CREATE TABLE IF NOT EXISTS establishments (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
    email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL
  )${pg ? '' : ' STRICT'};
  CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    expires ${pg ? 'BIGINT' : 'INTEGER'} NOT NULL
  )${pg ? '' : ' STRICT'};
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
  CREATE TABLE IF NOT EXISTS documents (
    ${sequence}
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    title TEXT NOT NULL, content TEXT NOT NULL
  )${pg ? '' : ' STRICT'};
  CREATE INDEX IF NOT EXISTS tenant_documents ON documents(tenant_id);
  CREATE TABLE IF NOT EXISTS gateway_events (
    ${sequence}
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    connection_id TEXT NOT NULL, message_id TEXT NOT NULL, sender TEXT NOT NULL,
    occurred_at TEXT NOT NULL, text TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', reply TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    retry_at ${pg ? 'BIGINT' : 'INTEGER'} NOT NULL DEFAULT 0, created_at ${pg ? 'BIGINT' : 'INTEGER'} NOT NULL,
    UNIQUE(connection_id, message_id)
  )${pg ? '' : ' STRICT'};
  CREATE INDEX IF NOT EXISTS gateway_events_pending ON gateway_events(status,retry_at,created_at);
  CREATE INDEX IF NOT EXISTS gateway_events_conversation
    ON gateway_events(tenant_id,connection_id,sender) WHERE status NOT IN ('done','failed');
  CREATE TABLE IF NOT EXISTS integrations (
    tenant_id TEXT NOT NULL REFERENCES establishments(id), provider TEXT NOT NULL,
    sealed ${pg ? 'BYTEA' : 'BLOB'} NOT NULL, PRIMARY KEY(tenant_id, provider)
  )${pg ? '' : ' STRICT'};
`;

let ready: Promise<void> | undefined;
export function initializeStorage() {
  return (ready ??= migrate());
}
async function migrate() {
  if (sqlite) {
    sqlite.exec(
      'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;' + schema,
    );
    return;
  }
  const client = await pg!.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(725140921)');
    await client.query(schema);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

type Param = string | number | Buffer;
// Statements below use positional placeholders only. Keep values out of SQL text.
function placeholders(sql: string) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + ++i);
}
async function rows<T>(sql: string, ...params: Param[]): Promise<T[]> {
  await initializeStorage();
  if (pg) return (await pg.query(sql.includes('?') ? placeholders(sql) : sql, params)).rows as T[];
  return sqlite!.prepare(sql).all(...params) as T[];
}
async function run(sql: string, ...params: Param[]) {
  await initializeStorage();
  if (pg) return (await pg.query(placeholders(sql), params)).rowCount ?? 0;
  return Number(sqlite!.prepare(sql).run(...params).changes);
}

type Establishment = { id: string; name: string; instructions: string };
export async function createEstablishment(name: string, email: string, passwordHash: string) {
  const id = randomUUID();
  const created = await run(
    'INSERT INTO establishments(id,name,email,password_hash) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING',
    id,
    name,
    email,
    passwordHash,
  );
  return created ? id : undefined;
}
export async function lookupOwner(email: string) {
  return (
    await rows<{ id: string; hash: string }>(
      'SELECT id,password_hash AS hash FROM establishments WHERE email=?',
      email,
    )
  )[0];
}
export async function getEstablishment(id: string) {
  const [row] = await rows<Establishment>(
    'SELECT id,name,instructions FROM establishments WHERE id=?',
    id,
  );
  if (!row) throw new Error('Unknown establishment');
  return row;
}
export async function updateEstablishment(id: string, name: string, instructions: string) {
  await run('UPDATE establishments SET name=?,instructions=? WHERE id=?', name, instructions, id);
  return getEstablishment(id);
}
const digest = (id: string) => createHash('sha256').update(id).digest('hex');
export async function openSession(tenantId: string, lifetime: number) {
  const id = randomBytes(32).toString('hex');
  await run('DELETE FROM sessions WHERE expires<=?', Date.now());
  await run('INSERT INTO sessions VALUES(?,?,?)', digest(id), tenantId, Date.now() + lifetime);
  return id;
}
export async function closeSession(id: string) {
  await run('DELETE FROM sessions WHERE digest=?', digest(id));
}
export async function findSession(id: string) {
  return (
    await rows<{ id: string; email: string }>(
      'SELECT e.id,e.email FROM sessions s JOIN establishments e ON e.id=s.tenant_id WHERE s.digest=? AND s.expires>?',
      digest(id),
      Date.now(),
    )
  )[0];
}
export async function listDocuments(id: string) {
  return rows<{ id: string; title: string; content: string }>(
    'SELECT id,title,content FROM documents WHERE tenant_id=? ORDER BY rowid DESC',
    id,
  );
}
export async function addDocument(tenantId: string, title: string, content: string) {
  const id = randomUUID();
  await run(
    'INSERT INTO documents(id,tenant_id,title,content) VALUES(?,?,?,?)',
    id,
    tenantId,
    title,
    content,
  );
  return { id, title, content };
}
export async function deleteDocument(tenantId: string, id: string) {
  return run('DELETE FROM documents WHERE tenant_id=? AND id=?', tenantId, id);
}
type Provider = 'google' | 'whatsapp';
// Bind the encrypted payload to its row, so copying it to a different tenant cannot transfer access.
export async function writeIntegration(tenantId: string, provider: Provider, data: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(tenantId + ':' + provider));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  await run(
    'INSERT INTO integrations VALUES(?,?,?) ON CONFLICT(tenant_id,provider) DO UPDATE SET sealed=excluded.sealed',
    tenantId,
    provider,
    sealed,
  );
}
export async function readIntegration<T>(
  tenantId: string,
  provider: Provider,
): Promise<T | undefined> {
  const [row] = await rows<{ sealed: Buffer }>(
    'SELECT sealed FROM integrations WHERE tenant_id=? AND provider=?',
    tenantId,
    provider,
  );
  if (!row) return undefined;
  const sealed = row.sealed as Uint8Array;
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  decipher.setAAD(Buffer.from(tenantId + ':' + provider));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'),
  );
}

export interface GatewayEvent {
  id: string;
  type: 'message.received';
  occurred_at: string;
  connection_id: string;
  external_customer_id: string;
  data: { message_id: string; from: string; kind: 'text'; text: string };
}
export interface QueuedGatewayEvent {
  id: string;
  tenant_id: string;
  connection_id: string;
  message_id: string;
  sender: string;
  occurred_at: string;
  text: string;
  status: string;
  reply: string | null;
  attempts: number;
}

export async function enqueueGatewayEvent(
  event: GatewayEvent,
  body: string,
): Promise<'inserted' | 'duplicate' | 'conflict'> {
  const inserted = await run(
    `INSERT INTO gateway_events(id,tenant_id,connection_id,message_id,sender,occurred_at,text,body,created_at)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
    event.id,
    event.external_customer_id,
    event.connection_id,
    event.data.message_id,
    event.data.from,
    event.occurred_at,
    event.data.text,
    body,
    Date.now(),
  );
  if (inserted) return 'inserted';
  const existing = await rows<{ id: string; body: string }>(
    'SELECT id,body FROM gateway_events WHERE id=? OR (connection_id=? AND message_id=?)',
    event.id,
    event.connection_id,
    event.data.message_id,
  );
  return existing.length === 1 && existing[0].id === event.id && existing[0].body === body
    ? 'duplicate'
    : 'conflict';
}
export async function recoverGatewayEvents() {
  await run("UPDATE gateway_events SET status='uncertain' WHERE status='processing'");
}
const eligibleEvents = `FROM gateway_events e
    WHERE e.status IN ('pending','ready')
      AND NOT EXISTS (SELECT 1 FROM gateway_events prior
        WHERE prior.tenant_id=e.tenant_id AND prior.connection_id=e.connection_id AND prior.sender=e.sender
          AND prior.rowid < e.rowid AND prior.status NOT IN ('done','failed'))`;

export async function nextGatewayRetry(): Promise<number | undefined> {
  const [row] = await rows<{ next: number | string | null }>(
    `SELECT min(e.retry_at) AS next ${eligibleEvents}`,
  );
  return row.next === null ? undefined : Number(row.next);
}
export async function nextGatewayEvent(now = Date.now()): Promise<QueuedGatewayEvent | undefined> {
  return (
    await rows<QueuedGatewayEvent>(
      `SELECT e.* ${eligibleEvents} AND e.retry_at <= ? ORDER BY e.rowid LIMIT 1`,
      now,
    )
  )[0];
}
export async function markGatewayEventProcessing(id: string) {
  return (
    (await run(
      "UPDATE gateway_events SET status='processing' WHERE id=? AND status='pending'",
      id,
    )) === 1
  );
}
export async function saveGatewayReply(id: string, reply: string) {
  return (
    (await run(
      "UPDATE gateway_events SET status='ready',reply=?,retry_at=0 WHERE id=? AND status='processing'",
      reply,
      id,
    )) === 1
  );
}
export async function markGatewayEventDone(id: string) {
  await run("UPDATE gateway_events SET status='done' WHERE id=? AND status='ready'", id);
}
export async function markGatewayEventUncertain(id: string) {
  await run(
    "UPDATE gateway_events SET status='uncertain' WHERE id=? AND status IN ('processing','ready','pending')",
    id,
  );
}
export async function delayGatewayEvent(id: string, nextAttempt: number) {
  await run(
    "UPDATE gateway_events SET attempts=attempts+1,retry_at=? WHERE id=? AND status IN ('pending','ready')",
    nextAttempt,
    id,
  );
}
export async function markGatewayEventFailed(id: string) {
  await run(
    "UPDATE gateway_events SET status='failed' WHERE id=? AND status IN ('pending','ready')",
    id,
  );
}
