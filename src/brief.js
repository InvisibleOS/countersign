// "Regulated context" for AI agents. Remote agents assigned a Jira work item only see its
// summary and description, so Countersign can write the context INTO the description, and
// also serves it on demand through the get-regulated-context tool.
const jira = require('./jira');
const e = require('./engine');
const svc = require('./service');

const HEADING = 'Regulated context (Countersign)';
const REF = /\b(?:HAZ|RC|SRS|VT|REL)-\d+(?:\.\d+)?\b/g;
const RULES = [
  'Every change to a controlled item is recorded in a hash-chained audit trail with you labelled as an AI agent.',
  'A human must countersign your change; linked tests and risk controls become suspect until re-verified.',
  'Make changes through the Countersign propose-change tool and give a rationale. Never edit verification results or claim that a change is approved.',
];

const ref = (n) => n?.summary?.split(' ')[0] || n?.key;

// Context for one controlled item, as plain data an agent can reason over.
async function itemContext(who, key) {
  const v = await svc.itemView(who, key);
  if (!v.found) return { item: key, found: false };
  // The agent must edit from the real text, not a guess, or it silently drops clauses.
  const description = v.controlled ? e.adfToText((await jira.getIssue(who, key)).fields.description) : undefined;
  const line = (x) => `${ref(x)} (${x.key}) ${x.summary.split(' ').slice(1).join(' ')} [${x.kind}${x.open ? `, ${x.open} open obligation(s)` : ''}]`;
  return {
    item: `${ref(v.item)} (${key})`,
    summary: v.item.summary,
    currentDescription: description,
    kind: v.item.kind,
    safetyClass: v.safetyClass,
    controlled: v.controlled,
    tracesUpTo: v.upstream.map(line),
    tracedFrom: v.downstream.map(line),
    openObligations: v.obligations.map((o) => o.title),
  };
}

// For a change request (or any item), find every regulated item it refers to.
async function regulatedContext(who, key) {
  const issue = await jira.getIssue(who, key);
  const graph = await svc.loadGraph(who, svc.projectOf(key));
  const text = `${issue.fields.summary}\n${e.adfToText(issue.fields.description)}`;
  const refs = new Set(text.match(REF) || []);
  const keys = new Set(e.CONTROLLED.has(e.kindOf(issue)) ? [key] : []);
  for (const n of Object.values(graph.nodes)) if (refs.has(ref(n)) && n.key !== key) keys.add(n.key);
  const items = [];
  for (const k of keys) items.push(await itemContext(who, k));
  // The request itself (e.g. a change request's text), so the agent knows what was asked.
  return { workItem: key, workItemText: text.trim().slice(0, 4000), items, rules: RULES };
}

const p = (text, marks) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });
const bullets = (lines) => ({ type: 'bulletList', content: lines.map((t) => ({ type: 'listItem', content: [p(t)] })) });

// Write (or refresh) the regulated-context section at the end of the description.
async function briefIssue(who, key) {
  const issue = await jira.getIssue(who, key);
  // Writing into a controlled item would itself count as a change to it.
  if (e.CONTROLLED.has(e.kindOf(issue))) throw new Error('Controlled items are not briefed in place; agents read their context with get-regulated-context.');
  const ctx = await regulatedContext(who, key);
  const body = issue.fields.description?.content || [];
  const cut = body.findIndex((n) => n.type === 'heading' && e.adfToText(n).trim() === HEADING);
  const kept = cut >= 0 ? body.slice(0, cut) : body;
  const section = [{ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: HEADING }] }];
  for (const it of ctx.items) {
    if (!it.found && it.found !== undefined) continue;
    section.push(p(`${it.item}: ${it.summary} (software safety class ${it.safetyClass || 'n/a'})`, [{ type: 'strong' }]));
    section.push(bullets([
      ...it.tracesUpTo.map((t) => `Traces up to ${t}`),
      ...it.tracedFrom.map((t) => `Traced from ${t}`),
      ...(it.openObligations.length ? [`Open obligations: ${it.openObligations.join('; ')}`] : []),
    ].concat(it.tracesUpTo.length || it.tracedFrom.length ? [] : ['No trace links'])));
  }
  if (!ctx.items.length) section.push(p('No regulated items are referenced by this work item.'));
  section.push(p('Rules for AI agents:', [{ type: 'strong' }]), bullets(RULES));
  await jira.updateIssue(who, key, { description: { type: 'doc', version: 1, content: [...kept, ...section] } });
  return ctx;
}

module.exports = { regulatedContext, briefIssue, itemContext };
