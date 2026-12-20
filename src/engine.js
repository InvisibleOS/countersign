// Countersign core engine: pure functions only (no Forge APIs), so it can be
// unit-tested locally with `node src/engine.test.js`.
//
// Vocabulary (medical-device software, IEC 62304 / ISO 14971):
//   hazard        - a potential source of harm (e.g. insulin overdose)
//   riskControl   - a measure that reduces the risk of a hazard
//   requirement   - a software requirement; it implements a risk control
//   test          - a verification test; it verifies a requirement
//   release       - a release record; its transition to done is gated
//
// Trace edges always point "upstream": test -> requirement -> riskControl -> hazard.

const crypto = require('crypto');

// Jira issue type names (or `cs-<kind>` labels) that map to a Countersign item kind.
const KIND_BY_TYPE = {
  hazard: 'hazard',
  'risk control': 'riskControl',
  requirement: 'requirement',
  'software requirement': 'requirement',
  verification: 'test',
  'verification test': 'test',
  release: 'release',
  'change request': 'changeRequest',
};
const KIND_LABELS = {
  'cs-hazard': 'hazard',
  'cs-risk-control': 'riskControl',
  'cs-requirement': 'requirement',
  'cs-test': 'test',
  'cs-release': 'release',
  'cs-change-request': 'changeRequest',
};
// Kinds whose content is "controlled": a change to them must be countersigned.
const CONTROLLED = new Set(['hazard', 'riskControl', 'requirement', 'test']);

// Link type names we create, and the direction of the trace edge for each.
// For all three, the OUTWARD issue is upstream: "VT-21 verifies SRS-12".
const LINK_TYPES = [
  { name: 'Verifies', outward: 'verifies', inward: 'is verified by' },
  { name: 'Implements', outward: 'implements', inward: 'is implemented by' },
  { name: 'Mitigates', outward: 'mitigates', inward: 'is mitigated by' },
];
const TRACE_LINK_NAMES = new Set(LINK_TYPES.map((l) => l.name));

function kindOf(issue) {
  const f = issue.fields || {};
  const byType = KIND_BY_TYPE[(f.issuetype?.name || '').toLowerCase()];
  if (byType) return byType;
  for (const label of f.labels || []) if (KIND_LABELS[label]) return KIND_LABELS[label];
  return 'other';
}

// IEC 62304 software safety class from a `safety-class-a|b|c` label (null if none).
function safetyClassOf(issue) {
  const label = (issue.fields?.labels || []).find((l) => /^safety-class-[abc]$/.test(l));
  return label ? label.slice(-1).toUpperCase() : null;
}

// Flatten Atlassian Document Format (or a plain string) to text.
function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfToText).join('');
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type) ? inner + '\n' : inner;
}

// Hash of the controlled content of an item. Used to tell a real edit from a no-op
// and to record exactly what a signer approved.
function contentHash(summary, descriptionText) {
  const norm = `${(summary || '').trim()}\n${(descriptionText || '').replace(/\s+/g, ' ').trim()}`;
  return sha256(norm);
}

// Build the trace graph from Jira issues (with fields summary, issuetype, labels, issuelinks, status).
function buildGraph(issues) {
  const nodes = {};
  const up = {}; // key -> [{key, link}] upstream neighbours
  const down = {}; // key -> [{key, link}] downstream neighbours
  for (const i of issues) {
    nodes[i.key] = {
      key: i.key,
      summary: i.fields?.summary || '',
      kind: kindOf(i),
      safetyClass: safetyClassOf(i),
      status: i.fields?.status?.name || '',
      statusCategory: i.fields?.status?.statusCategory?.key || '',
    };
    up[i.key] = up[i.key] || [];
    down[i.key] = down[i.key] || [];
  }
  const seen = new Set();
  for (const i of issues) {
    for (const l of i.fields?.issuelinks || []) {
      if (!TRACE_LINK_NAMES.has(l.type?.name)) continue;
      // When this issue has an outwardIssue, this issue is downstream of it.
      const [from, to] = l.outwardIssue ? [i.key, l.outwardIssue.key] : [l.inwardIssue?.key, i.key];
      if (!from || !to || !nodes[from] || !nodes[to]) continue;
      const id = `${from}>${to}>${l.type.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      up[from].push({ key: to, link: l.type.name });
      down[to].push({ key: from, link: l.type.name });
    }
  }
  return { nodes, up, down };
}

// Every item reachable in one direction (breadth-first), with depth.
function walk(graph, start, dir) {
  const adj = dir === 'up' ? graph.up : graph.down;
  const out = [];
  const seen = new Set([start]);
  let frontier = [{ key: start, depth: 0 }];
  while (frontier.length) {
    const next = [];
    for (const { key, depth } of frontier) {
      for (const e of adj[key] || []) {
        if (seen.has(e.key)) continue;
        seen.add(e.key);
        out.push({ key: e.key, via: key, link: e.link, depth: depth + 1 });
        next.push({ key: e.key, depth: depth + 1 });
      }
    }
    frontier = next;
  }
  return out;
}

// Highest safety class across an item and everything upstream/downstream of it.
// A requirement inherits the class of the software it is part of; we take the max so
// a single Class C link escalates review.
function effectiveClass(graph, key) {
  const keys = [key, ...walk(graph, key, 'up').map((x) => x.key), ...walk(graph, key, 'down').map((x) => x.key)];
  const order = { A: 1, B: 2, C: 3 };
  let best = null;
  for (const k of keys) {
    const c = graph.nodes[k]?.safetyClass;
    if (c && (!best || order[c] > order[best])) best = c;
  }
  return best;
}

// What a change to `key` obliges people to do. Returns obligation objects (not yet stored).
//   - the changed item itself needs a human countersignature (always for agent/app changes,
//     and for Class C human changes, by someone other than the author)
//   - every directly linked item becomes "suspect": tests must be re-verified, risk
//     controls re-assessed, requirements reviewed, hazards re-evaluated
function obligationsForChange(graph, key, change) {
  const node = graph.nodes[key];
  if (!node || !CONTROLLED.has(node.kind)) return [];
  const cls = effectiveClass(graph, key);
  const cause = { item: key, changeId: change.id, actor: change.actor, at: change.at };
  const out = [];
  if (change.actor.type !== 'human' || cls === 'C') {
    out.push({
      item: key,
      kind: 'approveChange',
      title: change.actor.type === 'human' ? 'Independent review of change' : 'Human countersignature on agent change',
      independent: cls === 'C',
      safetyClass: cls,
      cause,
    });
  }
  const neighbours = [
    ...graph.down[key].map((e) => ({ ...e, dir: 'down' })),
    ...graph.up[key].map((e) => ({ ...e, dir: 'up' })),
  ];
  for (const n of neighbours) {
    const nk = graph.nodes[n.key]?.kind;
    if (!CONTROLLED.has(nk)) continue;
    out.push({
      item: n.key,
      kind: 'suspect',
      title: SUSPECT_TITLE[nk],
      safetyClass: effectiveClass(graph, n.key),
      cause,
    });
  }
  return out;
}
const SUSPECT_TITLE = {
  test: 'Re-verify: upstream requirement changed',
  requirement: 'Review: linked item changed',
  riskControl: 'Re-assess risk control effectiveness',
  hazard: 'Re-evaluate hazard risk',
};

// Can `signerId` clear this obligation? Returns null if yes, or a reason string if not.
function signBlocker(obligation, signerId) {
  if (!signerId) return 'Sign-off requires a signed-in person.';
  const a = obligation.cause.actor;
  if (obligation.independent && a.type === 'human' && a.id === signerId) {
    return `Class ${obligation.safetyClass} change: the author cannot countersign their own change. Ask an independent reviewer.`;
  }
  return null;
}

// Release readiness for a project: coverage gaps plus open obligations.
function readiness(graph, openObligations) {
  const gaps = [];
  for (const n of Object.values(graph.nodes)) {
    const downKinds = graph.down[n.key].map((e) => graph.nodes[e.key].kind);
    if (n.kind === 'hazard' && !downKinds.includes('riskControl')) gaps.push({ item: n.key, gap: 'Hazard has no risk control' });
    if (n.kind === 'riskControl' && !downKinds.includes('requirement')) gaps.push({ item: n.key, gap: 'Risk control is not implemented by any requirement' });
    if (n.kind === 'requirement' && !downKinds.includes('test')) gaps.push({ item: n.key, gap: 'Requirement has no verification test' });
  }
  return { ready: gaps.length === 0 && openObligations.length === 0, gaps, open: openObligations };
}

// Trace matrix: one row per (requirement, verification test), with its risk controls and hazards.
// A requirement with no test gets one row with test null. Shared by the Jira page and the Confluence record.
function traceMatrix(graph, openObligations = []) {
  const ofKind = (edges, kind) => edges.map((x) => x.key).filter((k) => graph.nodes[k].kind === kind);
  const byRef = (a, b) => a.summary.localeCompare(b.summary, undefined, { numeric: true });
  const rows = [];
  for (const req of Object.values(graph.nodes).filter((n) => n.kind === 'requirement').sort(byRef)) {
    const riskControls = ofKind(graph.up[req.key], 'riskControl');
    const hazards = [...new Set(riskControls.flatMap((rc) => ofKind(graph.up[rc], 'hazard')))];
    const tests = ofKind(graph.down[req.key], 'test');
    for (const test of tests.length ? tests : [null]) {
      const keys = [req.key, test, ...riskControls, ...hazards].filter(Boolean);
      const traced = !!test && !openObligations.some((o) => keys.includes(o.item));
      rows.push({ hazards, riskControls, requirement: req.key, test, traced });
    }
  }
  return rows;
}

// Human-readable reason a release is blocked, quoting the chain (used by the workflow validator).
function blockMessage(graph, r) {
  if (r.ready) return '';
  const lines = [];
  const byCause = {};
  for (const o of r.open) (byCause[o.cause.changeId] = byCause[o.cause.changeId] || []).push(o);
  for (const obs of Object.values(byCause)) {
    const c = obs[0].cause;
    const name = c.actor.name || (c.actor.type === 'human' ? 'a person' : 'an AI agent');
    const who = c.actor.type === 'human' || /agent/i.test(name) ? name : `${name} (AI agent)`;
    const items = obs.map((o) => `${label(graph, o.item)}: ${o.title}`).join('; ');
    lines.push(`${label(graph, c.item)} changed by ${who} on ${c.at.slice(0, 16).replace('T', ' ')} UTC -> ${items}`);
  }
  for (const g of r.gaps) lines.push(`${label(graph, g.item)}: ${g.gap}`);
  return `Countersign blocked this release. ${lines.join(' | ')}`;
}
const label = (graph, key) => {
  const s = graph.nodes[key]?.summary || '';
  const id = s.split(' ')[0];
  return /^[A-Z]+-\d+$/.test(id) ? `${id} (${key})` : key;
};

// ---- Hash-chained audit trail ---------------------------------------------------------

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// Deterministic JSON (sorted keys), so the same entry always hashes the same.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function sealEntry(body, prevHash, seq) {
  const entry = { ...body, seq, prev: prevHash };
  return { ...entry, hash: sha256(canonical(entry)) };
}

// Recompute every hash. Returns { ok, checked, brokenAt }.
function verifyChain(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const { hash, ...rest } = entries[i];
    if (rest.prev !== prev || sha256(canonical(rest)) !== hash || rest.seq !== i + 1) {
      return { ok: false, checked: i, brokenAt: rest.seq ?? i + 1 };
    }
    prev = hash;
  }
  return { ok: true, checked: entries.length, brokenAt: null };
}
const GENESIS = '0'.repeat(64);

module.exports = {
  KIND_BY_TYPE,
  CONTROLLED,
  LINK_TYPES,
  kindOf,
  safetyClassOf,
  adfToText,
  contentHash,
  buildGraph,
  walk,
  effectiveClass,
  obligationsForChange,
  signBlocker,
  readiness,
  traceMatrix,
  blockMessage,
  sha256,
  canonical,
  sealEntry,
  verifyChain,
  GENESIS,
};
