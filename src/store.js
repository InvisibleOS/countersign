// Forge Key-Value Store persistence.
// Keys:
//   config                 -> { projectKey }            (the controlled project)
//   ob:<issueKey>          -> [obligation]              (open obligations on an item)
//   base:<issueKey>        -> { hash, at }              (content hash at last countersign/load)
//   audit:<000000001>      -> sealed audit entry         (append-only, hash-chained)
//   audit-head             -> { seq, hash }              (hint for the next append)
const { kvs, WhereConditions } = require('@forge/kvs');
const { sealEntry, GENESIS } = require('./engine');

const pad = (n) => String(n).padStart(9, '0');

async function all(prefix) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

const getConfig = async () => (await kvs.get('config')) || {};
const setConfig = (c) => kvs.set('config', c);

async function openObligations() {
  return (await all('ob:')).flatMap((r) => r.value);
}
const obligationsFor = async (key) => (await kvs.get(`ob:${key}`)) || [];

// Add obligations; one open obligation per (item, kind): a newer cause replaces an older one.
async function addObligations(list) {
  const byItem = {};
  for (const o of list) (byItem[o.item] = byItem[o.item] || []).push(o);
  for (const [item, obs] of Object.entries(byItem)) {
    const current = await obligationsFor(item);
    const kept = current.filter((c) => !obs.some((o) => o.kind === c.kind));
    await kvs.set(`ob:${item}`, [...kept, ...obs.map((o) => ({ ...o, id: `${item}:${o.kind}:${o.cause.changeId}` }))]);
  }
}

async function removeObligation(item, id) {
  const rest = (await obligationsFor(item)).filter((o) => o.id !== id);
  if (rest.length) await kvs.set(`ob:${item}`, rest);
  else await kvs.delete(`ob:${item}`);
}

const getBaseline = (key) => kvs.get(`base:${key}`);
const setBaseline = (key, hash) => kvs.set(`base:${key}`, { hash, at: new Date().toISOString() });

// Append to the hash chain. FAIL_IF_EXISTS makes the append atomic: if two writers race
// for the same sequence number, one fails, reads the winner's hash and retries.
async function appendAudit(body) {
  let head = (await kvs.get('audit-head')) || { seq: 0, hash: GENESIS };
  for (let attempt = 0; attempt < 20; attempt++) {
    const entry = sealEntry({ ...body, ts: new Date().toISOString() }, head.hash, head.seq + 1);
    try {
      await kvs.set(`audit:${pad(entry.seq)}`, entry, { keyPolicy: 'FAIL_IF_EXISTS' });
      await kvs.set('audit-head', { seq: entry.seq, hash: entry.hash });
      return entry;
    } catch (e) {
      const taken = await kvs.get(`audit:${pad(head.seq + 1)}`);
      if (!taken) throw e; // not a conflict: a real error
      head = { seq: taken.seq, hash: taken.hash };
    }
  }
  throw new Error('Audit trail is busy; please retry.');
}

const auditEntries = async () => (await all('audit:')).map((r) => r.value).sort((a, b) => a.seq - b.seq);

// Remove all Countersign data (used by "Reset sample").
async function wipe() {
  for (const prefix of ['ob:', 'base:', 'audit:']) {
    for (const r of await all(prefix)) await kvs.delete(r.key);
  }
  await kvs.delete('audit-head');
}

module.exports = {
  getConfig,
  setConfig,
  openObligations,
  obligationsFor,
  addObligations,
  removeObligation,
  getBaseline,
  setBaseline,
  appendAudit,
  auditEntries,
  wipe,
  raw: kvs,
};
