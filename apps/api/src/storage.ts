import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import config from './config/env';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
const temporary = config.environment === 'test';
const directory = config.dataDirectory;
if (!temporary) mkdirSync(directory, { recursive: true, mode: 0o700 });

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
const db = new DatabaseSync(temporary ? ':memory:' : path.join(directory, 'agent.sqlite'));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS establishments (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
    email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    title TEXT NOT NULL, content TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS tenant_documents ON documents(tenant_id);
  CREATE TABLE IF NOT EXISTS gateway_events (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES establishments(id),
    connection_id TEXT NOT NULL, message_id TEXT NOT NULL, sender TEXT NOT NULL,
    occurred_at TEXT NOT NULL, text TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', reply TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    retry_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
    UNIQUE(connection_id, message_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS gateway_events_pending ON gateway_events(status,retry_at,created_at);
  CREATE INDEX IF NOT EXISTS gateway_events_conversation
    ON gateway_events(tenant_id,connection_id,sender) WHERE status NOT IN ('done','failed');
  CREATE TABLE IF NOT EXISTS integrations (
    tenant_id TEXT NOT NULL REFERENCES establishments(id), provider TEXT NOT NULL,
    sealed BLOB NOT NULL, PRIMARY KEY(tenant_id, provider)
  ) STRICT;
`);

export function createEstablishment(name: string, email: string, passwordHash: string) {
  const id = randomUUID();
  const result = db
    .prepare(
      'INSERT INTO establishments(id,name,email,password_hash) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING',
    )
    .run(id, name, email, passwordHash);
  return result.changes ? id : undefined;
}

export function lookupOwner(email: string) {
  return db
    .prepare('SELECT id,password_hash AS hash FROM establishments WHERE email=?')
    .get(email) as { id: string; hash: string } | undefined;
}

export function getEstablishment(id: string) {
  const row = db.prepare('SELECT id,name,instructions FROM establishments WHERE id=?').get(id);
  if (!row) throw new Error('Unknown establishment');
  return row as { id: string; name: string; instructions: string };
}

export function updateEstablishment(id: string, name: string, instructions: string) {
  db.prepare('UPDATE establishments SET name=?,instructions=? WHERE id=?').run(
    name,
    instructions,
    id,
  );
  return getEstablishment(id);
}

const digest = (id: string) => createHash('sha256').update(id).digest('hex');
export function openSession(tenantId: string, lifetime: number) {
  const id = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(id), tenantId, Date.now() + lifetime);
  return id;
}
export function closeSession(id: string) {
  db.prepare('DELETE FROM sessions WHERE digest=?').run(digest(id));
}
export function findSession(id: string) {
  return db
    .prepare(
      'SELECT e.id,e.email FROM sessions s JOIN establishments e ON e.id=s.tenant_id WHERE s.digest=? AND s.expires>?',
    )
    .get(digest(id), Date.now()) as { id: string; email: string } | undefined;
}

export function listDocuments(id: string) {
  return db
    .prepare('SELECT id,title,content FROM documents WHERE tenant_id=? ORDER BY rowid DESC')
    .all(id) as { id: string; title: string; content: string }[];
}
export function addDocument(tenantId: string, title: string, content: string) {
  const id = randomUUID();
  db.prepare('INSERT INTO documents VALUES(?,?,?,?)').run(id, tenantId, title, content);
  return { id, title, content };
}
export function deleteDocument(tenantId: string, id: string) {
  return db.prepare('DELETE FROM documents WHERE tenant_id=? AND id=?').run(tenantId, id).changes;
}

type Provider = 'google' | 'whatsapp';
// Bind the encrypted payload to its row, so copying it to a different tenant cannot transfer access.
export function writeIntegration(tenantId: string, provider: Provider, data: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(tenantId + ':' + provider));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  db.prepare(
    'INSERT INTO integrations VALUES(?,?,?) ON CONFLICT(tenant_id,provider) DO UPDATE SET sealed=excluded.sealed',
  ).run(tenantId, provider, sealed);
}
export function readIntegration<T>(tenantId: string, provider: Provider): T | undefined {
  const row = db
    .prepare('SELECT sealed FROM integrations WHERE tenant_id=? AND provider=?')
    .get(tenantId, provider);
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
export function enqueueGatewayEvent(
  event: GatewayEvent,
  body: string,
): 'inserted' | 'duplicate' | 'conflict' {
  const existing = db
    .prepare('SELECT id,body FROM gateway_events WHERE id=? OR (connection_id=? AND message_id=?)')
    .all(event.id, event.connection_id, event.data.message_id) as { id: string; body: string }[];
  if (existing.length)
    return existing.length === 1 && existing[0].id === event.id && existing[0].body === body
      ? 'duplicate'
      : 'conflict';
  db.prepare(
    `INSERT INTO gateway_events(id,tenant_id,connection_id,message_id,sender,occurred_at,text,body,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(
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
  return 'inserted';
}
export function recoverGatewayEvents() {
  db.prepare("UPDATE gateway_events SET status='uncertain' WHERE status='processing'").run();
}
export function nextGatewayEvent(now = Date.now()): QueuedGatewayEvent | undefined {
  return db
    .prepare(
      `SELECT e.* FROM gateway_events e
    WHERE e.status IN ('pending','ready') AND e.retry_at <= ?
      AND NOT EXISTS (SELECT 1 FROM gateway_events prior
        WHERE prior.tenant_id=e.tenant_id AND prior.connection_id=e.connection_id AND prior.sender=e.sender
          AND prior.rowid < e.rowid AND prior.status NOT IN ('done','failed'))
    ORDER BY e.rowid LIMIT 1`,
    )
    .get(now) as unknown as QueuedGatewayEvent | undefined;
}
export function markGatewayEventProcessing(id: string) {
  return (
    db
      .prepare("UPDATE gateway_events SET status='processing' WHERE id=? AND status='pending'")
      .run(id).changes === 1
  );
}
export function saveGatewayReply(id: string, reply: string) {
  return (
    db
      .prepare(
        "UPDATE gateway_events SET status='ready',reply=?,retry_at=0 WHERE id=? AND status='processing'",
      )
      .run(reply, id).changes === 1
  );
}
export function markGatewayEventDone(id: string) {
  db.prepare("UPDATE gateway_events SET status='done' WHERE id=? AND status='ready'").run(id);
}
export function markGatewayEventUncertain(id: string) {
  db.prepare(
    "UPDATE gateway_events SET status='uncertain' WHERE id=? AND status IN ('processing','ready','pending')",
  ).run(id);
}
export function delayGatewayEvent(id: string, nextAttempt: number) {
  db.prepare(
    "UPDATE gateway_events SET attempts=attempts+1,retry_at=? WHERE id=? AND status IN ('pending','ready')",
  ).run(nextAttempt, id);
}

export function markGatewayEventFailed(id: string) {
  db.prepare(
    "UPDATE gateway_events SET status='failed' WHERE id=? AND status IN ('pending','ready')",
  ).run(id);
}
