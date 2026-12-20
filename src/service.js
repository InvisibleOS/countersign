// Business operations shared by the UI resolvers, the trigger, the workflow validator
// and the Rovo actions / MCP tools.
const crypto = require('crypto');
const e = require('./engine');
const jira = require('./jira');
const store = require('./store');

const projectOf = (issueKey) => issueKey.split('-')[0];
const loadGraph = async (who, projectKey) => e.buildGraph(await jira.projectIssues(who, projectKey));

// Turn a Jira account into a Countersign actor. accountType 'app' covers Rovo agents,
// remote agents and integrations acting through their own identity.
async function actorFor(accountId) {
  if (!accountId) return { type: 'agent', id: 'unknown', name: 'Unknown automation' };
  try {
    const u = await jira.getUser('app', accountId);
    return { type: u.accountType === 'atlassian' ? 'human' : 'agent', id: accountId, name: u.displayName };
  } catch {
    return { type: 'human', id: accountId, name: accountId };
  }
}

// Record a change to a controlled item: audit it, then raise obligations on it and on
// every directly linked item. Returns null when the controlled content did not change.
async function recordChange(who, issue, actor, { via, rationale } = {}) {
  const hash = e.contentHash(issue.fields.summary, e.adfToText(issue.fields.description));
  const base = await store.getBaseline(issue.key);
  if (base && base.hash === hash) return null;
  const graph = await loadGraph(who, projectOf(issue.key));
  const node = graph.nodes[issue.key];
  if (!node || !e.CONTROLLED.has(node.kind)) return null;

  const change = { id: crypto.randomUUID().slice(0, 8), actor, at: new Date().toISOString() };
  const obligations = e.obligationsForChange(graph, issue.key, change);
  const entry = await store.appendAudit({
    type: 'change',
    item: issue.key,
    summary: node.summary,
    safetyClass: e.effectiveClass(graph, issue.key),
    actor,
    via: via || 'jira',
    rationale: rationale || null,
    changeId: change.id,
    contentHash: hash,
    previousContentHash: base?.hash || null,
    raised: obligations.map((o) => `${o.item}: ${o.title}`),
  });
  await store.addObligations(obligations);
  await store.setBaseline(issue.key, hash);
  return { entry, obligations, graph };
}

// A person countersigns one open obligation.
async function countersign({ issueKey, obligationId, meaning, reason, accountId }) {
  if (!reason || reason.trim().length < 5) throw new Error('Give a reason (at least 5 characters).');
  if (!(await jira.canEdit(issueKey))) throw new Error('You need permission to edit this work item to countersign it.');
  const ob = (await store.obligationsFor(issueKey)).find((o) => o.id === obligationId);
  if (!ob) throw new Error('This obligation is already closed.');
  const blocker = e.signBlocker(ob, accountId);
  if (blocker) throw new Error(blocker);

  const [issue, me] = await Promise.all([jira.getIssue('user', issueKey), jira.myself()]);
  const hash = e.contentHash(issue.fields.summary, e.adfToText(issue.fields.description));
  const entry = await store.appendAudit({
    type: 'countersign',
    item: issueKey,
    summary: issue.fields.summary,
    obligation: { kind: ob.kind, title: ob.title, safetyClass: ob.safetyClass || null },
    cause: ob.cause,
    signer: { id: accountId, name: me.displayName },
    meaning,
    reason: reason.trim(),
    contentHash: hash, // exactly what was signed
  });
  await store.removeObligation(issueKey, obligationId);
  await store.setBaseline(issueKey, hash);
  return entry;
}

// Everything the issue panel (and the get-regulated-context tool) needs about one item.
async function itemView(who, issueKey) {
  const graph = await loadGraph(who, projectOf(issueKey));
  const node = graph.nodes[issueKey];
  if (!node) return { found: false };
  const [obligations, open, audit] = await Promise.all([
    store.obligationsFor(issueKey),
    store.openObligations(),
    store.auditEntries(),
  ]);
  const describe = (x) => ({ ...x, ...graph.nodes[x.key], open: open.filter((o) => o.item === x.key).length });
  return {
    found: true,
    item: node,
    safetyClass: e.effectiveClass(graph, issueKey),
    controlled: e.CONTROLLED.has(node.kind),
    upstream: e.walk(graph, issueKey, 'up').map(describe),
    downstream: e.walk(graph, issueKey, 'down').map(describe),
    obligations,
    raisedElsewhere: open.filter((o) => o.cause.item === issueKey && o.item !== issueKey),
    history: audit.filter((a) => a.item === issueKey).slice(-10).reverse(),
  };
}

async function readinessView(who, projectKey) {
  const graph = await loadGraph(who, projectKey);
  const open = (await store.openObligations()).filter((o) => graph.nodes[o.item]);
  const r = e.readiness(graph, open);
  const counts = {};
  for (const n of Object.values(graph.nodes)) counts[n.kind] = (counts[n.kind] || 0) + 1;
  return { ...r, message: e.blockMessage(graph, r), matrix: e.traceMatrix(graph, open), counts, nodes: graph.nodes };
}

async function auditView() {
  const entries = await store.auditEntries();
  return { entries: entries.slice().reverse(), verification: e.verifyChain(entries) };
}

module.exports = { projectOf, loadGraph, actorFor, recordChange, countersign, itemView, readinessView, auditView };
