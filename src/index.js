// Entry points referenced from manifest.yml.
const Resolver = require('@forge/resolver').default;
const e = require('./engine');
const jira = require('./jira');
const store = require('./store');
const svc = require('./service');
const { loadSample } = require('./sample');
const { briefIssue, regulatedContext } = require('./brief');
const { exportRecord } = require('./confluence');

// ---- UI resolvers (issue panel + global page) -----------------------------------------
const resolver = new Resolver();
const issueKeyFrom = (req) => req.context?.extension?.issue?.key || req.payload?.issueKey;

resolver.define('getItem', (req) => svc.itemView('user', issueKeyFrom(req)));

resolver.define('countersign', async (req) => {
  const { obligationId, meaning, reason } = req.payload;
  await svc.countersign({ issueKey: issueKeyFrom(req), obligationId, meaning, reason, accountId: req.context.accountId });
  return svc.itemView('user', issueKeyFrom(req));
});

resolver.define('briefAgents', async (req) => {
  await briefIssue('user', issueKeyFrom(req));
  return { ok: true };
});

resolver.define('getOverview', async () => {
  const config = await store.getConfig();
  if (!config.projectKey) return { configured: false };
  const [readiness, audit] = await Promise.all([svc.readinessView('user', config.projectKey), svc.auditView()]);
  return { configured: true, projectKey: config.projectKey, gateOn: !!config.gateOn, readiness, audit };
});

resolver.define('loadSample', () => loadSample());

resolver.define('exportRecord', (req) => exportRecord(req.context.accountId));

exports.resolver = resolver.getDefinitions();

// ---- Product trigger: detect changes to controlled items --------------------------------
exports.onIssueUpdated = async (event) => {
  const touched = (event.changelog?.items || []).some((i) => ['summary', 'description'].includes(i.field));
  if (!touched) return;
  const issue = await jira.getIssue('app', event.issue.key);
  if (!e.CONTROLLED.has(e.kindOf(issue))) return;
  // Edits made through the proposeChange tool are recorded by the tool itself.
  const pending = await store.raw.get(`pending:${issue.key}`);
  if (pending && pending === e.contentHash(issue.fields.summary, e.adfToText(issue.fields.description))) return;
  const updater = event.associatedUsers?.associatedUsers?.[0]?.accountId || event.atlassianId;
  const actor = await svc.actorFor(updater);
  await svc.recordChange('app', issue, actor, { via: actor.type === 'human' ? 'jira' : 'jira (app or agent identity)' });
};

// ---- Workflow validator: gate the release record ----------------------------------------
exports.validateRelease = async (args) => {
  const issue = await jira.getIssue('app', args.issue.key);
  if (e.kindOf(issue) !== 'release') return { result: true };
  const r = await svc.readinessView('app', svc.projectOf(args.issue.key));
  await store.appendAudit({
    type: r.ready ? 'release-allowed' : 'release-blocked',
    item: args.issue.key,
    summary: issue.fields.summary,
    actor: await svc.actorFor(args.user?.accountId),
    open: r.open.length,
    gaps: r.gaps.length,
  });
  return r.ready ? { result: true } : { result: false, errorMessage: r.message.slice(0, 1000) };
};

// ---- Rovo actions / MCP tools -------------------------------------------------------------
// Inputs come from an LLM, so they are validated; identity always comes from `context`.
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const requireKey = (k) => {
  const key = String(k || '').trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) throw new Error(`"${k}" is not a Jira work item key (like PUMP-6).`);
  return key;
};
// Resolve "SRS-12" style references to Jira keys within the configured project.
async function resolveRef(ref) {
  const s = String(ref || '').trim().toUpperCase();
  if (ISSUE_KEY.test(s) && !/^(HAZ|RC|SRS|VT|REL|CR)-/.test(s)) return s;
  const { projectKey } = await store.getConfig();
  if (!projectKey) return requireKey(s);
  const graph = await svc.loadGraph('user', projectKey);
  const hit = Object.values(graph.nodes).find((n) => n.summary.toUpperCase().startsWith(`${s} `));
  return hit ? hit.key : requireKey(s);
}

exports.getRegulatedContext = async (payload) => {
  const key = await resolveRef(payload.issueKey || payload.context?.jira?.issueKey);
  return regulatedContext('user', key);
};

exports.proposeChange = async (payload, context) => {
  const key = await resolveRef(payload.issueKey);
  const rationale = String(payload.rationale || '').trim();
  if (rationale.length < 10) return 'Refused: give a rationale of at least 10 characters for the change record.';
  const before = await jira.getIssue('user', key);
  if (!e.CONTROLLED.has(e.kindOf(before))) return `${key} is not a controlled item; edit it normally.`;
  const fields = {};
  if (payload.newSummary) fields.summary = String(payload.newSummary).slice(0, 250);
  if (payload.newDescription) fields.description = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: String(payload.newDescription) }] }] };
  if (!Object.keys(fields).length) return 'Nothing to change: give newDescription and/or newSummary.';
  // Tell the trigger this edit is ours to record (it would otherwise race us and log it twice).
  const expected = e.contentHash(fields.summary || before.fields.summary, fields.description ? e.adfToText(fields.description) : e.adfToText(before.fields.description));
  await store.raw.set(`pending:${key}`, expected, { ttl: { unit: 'MINUTES', value: 10 } });
  await jira.updateIssue('user', key, fields);
  const after = await jira.getIssue('user', key);
  const principal = context?.principal?.accountId;
  const me = principal ? await svc.actorFor(principal) : null;
  const actor = { type: 'agent', id: `rovo:${principal || 'unknown'}`, name: 'AI agent via Countersign', principal: me ? { id: me.id, name: me.name } : null };
  const res = await svc.recordChange('user', after, actor, { via: 'countersign-tool', rationale });
  if (!res) return `No controlled content changed on ${key}.`;
  return {
    changed: key,
    recorded: `Audit entry #${res.entry.seq} (hash ${res.entry.hash.slice(0, 12)})`,
    obligationsRaised: res.obligations.map((o) => ({ item: o.item, summary: res.graph.nodes[o.item]?.summary, obligation: o.title })),
    note: 'This change is NOT approved. A human must countersign it in Jira, and the release stays blocked until every obligation is closed.',
  };
};

exports.getReleaseReadiness = async () => {
  const { projectKey } = await store.getConfig();
  if (!projectKey) return 'Countersign is not set up yet. Load the sample from the Countersign page in Jira.';
  const r = await svc.readinessView('user', projectKey);
  const name = (k) => r.nodes[k]?.summary || k;
  return {
    ready: r.ready,
    openObligations: r.open.map((o) => ({ item: o.item, summary: name(o.item), obligation: o.title, causedBy: name(o.cause.item), actor: o.cause.actor })),
    coverageGaps: r.gaps.map((g) => ({ item: g.item, summary: name(g.item), gap: g.gap })),
    message: r.message || 'Ready: no open obligations and no coverage gaps.',
  };
};

exports.listAgentChanges = async (payload) => {
  const cls = String(payload.safetyClass || '').toUpperCase();
  const { entries, verification } = await svc.auditView();
  const changes = entries.filter((x) => x.type === 'change' && x.actor?.type !== 'human' && (!cls || x.safetyClass === cls));
  const signs = entries.filter((x) => x.type === 'countersign');
  return {
    auditChainIntact: verification.ok,
    changes: changes.map((c) => ({
      item: c.item,
      summary: c.summary,
      safetyClass: c.safetyClass,
      agent: c.actor.name,
      onBehalfOf: c.actor.principal?.name || null,
      at: c.ts,
      rationale: c.rationale,
      countersignatures: signs.filter((s) => s.cause?.changeId === c.changeId).map((s) => ({ item: s.item, by: s.signer.name, meaning: s.meaning, reason: s.reason, at: s.ts })),
      stillOpen: c.raised.length - signs.filter((s) => s.cause?.changeId === c.changeId).length,
    })),
  };
};

// Issue context sidebar status: shows at a glance whether this item needs a person.
exports.contextStatus = async (payload) => {
  const key = payload?.extension?.issue?.key;
  const obs = key ? await store.obligationsFor(key) : [];
  if (!obs.length) return {};
  const suspect = obs.some((o) => o.kind === 'suspect');
  return { status: { type: 'lozenge', value: { label: suspect ? 'Suspect' : 'Needs countersign', type: suspect ? 'removed' : 'moved' } } };
};
