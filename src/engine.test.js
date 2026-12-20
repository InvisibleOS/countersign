// Self-check for the pure engine. Run: node src/engine.test.js
const assert = require('assert');
const e = require('./engine');

// Minimal Jira-shaped issues: HAZ <- RC <- SRS <- VT1, VT2
const issue = (key, type, summary, labels = [], links = []) => ({
  key,
  fields: { summary, issuetype: { name: type }, labels, status: { name: 'To Do', statusCategory: { key: 'new' } }, issuelinks: links },
});
const out = (name, key) => ({ type: { name }, outwardIssue: { key } });
const inn = (name, key) => ({ type: { name }, inwardIssue: { key } });
const issues = [
  issue('P-1', 'Hazard', 'HAZ-1 Overdose', [], [inn('Mitigates', 'P-2')]),
  issue('P-2', 'Risk Control', 'RC-7 Bolus warning', [], [out('Mitigates', 'P-1'), inn('Implements', 'P-3')]),
  issue('P-3', 'Requirement', 'SRS-12 Warn above 15 U', ['safety-class-c'], [out('Implements', 'P-2'), inn('Verifies', 'P-4'), inn('Verifies', 'P-5')]),
  issue('P-4', 'Verification', 'VT-21 Warning at 15.1 U', [], [out('Verifies', 'P-3'), inn('Relates', 'P-9')]),
  issue('P-5', 'Task', 'VT-22 No warning at 15.0 U', ['cs-test'], [out('Verifies', 'P-3')]),
  issue('P-6', 'Requirement', 'SRS-31 History screen', ['safety-class-a']),
];
const g = e.buildGraph(issues);

assert.equal(g.nodes['P-5'].kind, 'test', 'label fallback for kind');
assert.equal(g.nodes['P-3'].safetyClass, 'C');
assert.deepEqual(g.up['P-3'].map((x) => x.key), ['P-2']);
assert.deepEqual(g.down['P-3'].map((x) => x.key).sort(), ['P-4', 'P-5']);
assert.equal(g.up['P-4'].length, 1, 'non-trace links ignored, duplicates collapsed');
assert.deepEqual(e.walk(g, 'P-4', 'up').map((x) => x.key), ['P-3', 'P-2', 'P-1']);
assert.equal(e.effectiveClass(g, 'P-4'), 'C', 'test inherits Class C from its requirement');
assert.equal(e.effectiveClass(g, 'P-6'), 'A');

// Agent changes SRS-12: requirement needs countersign, both tests + risk control become suspect.
const agent = { type: 'agent', id: 'app-1', name: 'Rovo agent', principal: 'u-1' };
const obs = e.obligationsForChange(g, 'P-3', { id: 'c1', actor: agent, at: '2026-12-20T10:00:00Z' });
assert.deepEqual(obs.map((o) => `${o.item}:${o.kind}`).sort(), ['P-2:suspect', 'P-3:approveChange', 'P-4:suspect', 'P-5:suspect']);
assert.equal(e.signBlocker(obs.find((o) => o.kind === 'approveChange'), 'u-1'), null, 'a human may countersign an agent change');

// Human changes a Class C requirement: author cannot self-approve; someone else can.
const human = { type: 'human', id: 'u-2', name: 'Dana' };
const hobs = e.obligationsForChange(g, 'P-3', { id: 'c2', actor: human, at: '2026-12-20T11:00:00Z' });
const approve = hobs.find((o) => o.kind === 'approveChange');
assert.ok(approve.independent);
assert.match(e.signBlocker(approve, 'u-2'), /cannot countersign their own/);
assert.equal(e.signBlocker(approve, 'u-3'), null);
// Human change to a Class A item: no approval obligation for the item itself.
assert.equal(e.obligationsForChange(g, 'P-6', { id: 'c3', actor: human, at: 'x' }).length, 0);

// Readiness: SRS-31 has no test -> gap; open obligations -> blocked, with quoted chain.
const r = e.readiness(g, obs);
assert.equal(r.ready, false);
assert.deepEqual(r.gaps.map((x) => x.item), ['P-6']);
const msg = e.blockMessage(g, r);
assert.match(msg, /SRS-12 \(P-3\) changed by Rovo agent on 2026-12-20/);
assert.match(msg, /VT-21 \(P-4\): Re-verify/);
assert.equal(e.readiness(e.buildGraph(issues.slice(0, 5)), []).ready, true);

// Trace matrix: SRS-12 has two tests (rows open while obligations are), SRS-31 has none.
const m = e.traceMatrix(g, obs);
assert.deepEqual(m.map((x) => `${x.requirement}/${x.test}/${x.traced}`), ['P-3/P-4/false', 'P-3/P-5/false', 'P-6/null/false']);
assert.deepEqual(m[0].hazards, ['P-1']);
assert.equal(e.traceMatrix(g, []).filter((x) => x.traced).length, 2);

// Hash chain: verifies, and any tampering is detected at the right entry.
let prev = e.GENESIS;
const chain = [];
for (const [i, body] of [{ type: 'change', item: 'P-3' }, { type: 'countersign', item: 'P-3' }, { type: 'countersign', item: 'P-4' }].entries()) {
  const s = e.sealEntry({ ...body, ts: `t${i}` }, prev, i + 1);
  chain.push(s);
  prev = s.hash;
}
assert.deepEqual(e.verifyChain(chain), { ok: true, checked: 3, brokenAt: null });
const tampered = chain.map((x) => ({ ...x }));
tampered[1].item = 'P-9';
assert.equal(e.verifyChain(tampered).brokenAt, 2);
assert.equal(e.verifyChain([chain[0], chain[2]]).ok, false, 'deleted entry detected');
assert.equal(e.canonical({ b: 1, a: [2, { d: 3, c: 4 }] }), '{"a":[2,{"c":4,"d":3}],"b":1}');

// Content hash ignores whitespace-only edits.
assert.equal(e.contentHash('A', 'x  y\n'), e.contentHash('A ', 'x y'));
assert.equal(e.adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }] }), 'hi\n');

console.log('engine: all checks passed');
