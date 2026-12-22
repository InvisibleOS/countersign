// One-click sample workspace: a FICTIONAL insulin pump ("Aurora AP-2") with hazards,
// risk controls, software requirements, verification tests, a release record and a change
// request for an AI agent. Runs as the signed-in user, so only a Jira admin can load it.
const { call, route, myself, projectIssues } = require('./jira');
const e = require('./engine');
const store = require('./store');

const PROJECT_KEY = 'PUMP';
const ISSUE_TYPES = {
  hazard: { name: 'Hazard', description: 'ISO 14971 hazard: a potential source of harm.' },
  riskControl: { name: 'Risk Control', description: 'ISO 14971 risk control measure.' },
  requirement: { name: 'Requirement', description: 'IEC 62304 software requirement.' },
  test: { name: 'Verification', description: 'Software verification test.' },
  release: { name: 'Release', description: 'Release record gated by Countersign.' },
};

const doc = (...paras) => ({
  type: 'doc',
  version: 1,
  content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
});

// [ref, kind, summary, description paragraphs, labels]
const ITEMS = [
  ['HAZ-1', 'hazard', 'HAZ-1 Insulin over-delivery from an unintended or mistyped bolus', ['Hazardous situation: the user enters 50 U instead of 5.0 U and confirms.', 'Harm: severe hypoglycaemia. Severity: Critical.']],
  ['HAZ-2', 'hazard', 'HAZ-2 Undetected occlusion stops insulin delivery', ['Hazardous situation: the infusion line is blocked and the user is not alerted.', 'Harm: hyperglycaemia, possible diabetic ketoacidosis. Severity: Serious.']],
  ['RC-7', 'riskControl', 'RC-7 Confirmation warning for large bolus requests', ['Protective measure: the pump asks the user to confirm any unusually large bolus before delivery.']],
  ['RC-8', 'riskControl', 'RC-8 Hard maximum single bolus limit', ['Inherent safety by design: the pump cannot deliver a single bolus above the configured maximum.']],
  ['RC-9', 'riskControl', 'RC-9 Occlusion pressure alarm', ['Protective measure: the pump raises an alarm when line pressure indicates an occlusion.']],
  ['SRS-12', 'requirement', 'SRS-12 Large bolus confirmation warning', ['When a user requests a bolus greater than 15.0 U, the pump software shall display a warning showing the requested dose and require a second confirmation before delivery.'], ['safety-class-c']],
  ['SRS-13', 'requirement', 'SRS-13 Maximum single bolus limit', ['The pump software shall reject any single bolus request greater than 25.0 U and display the configured maximum.'], ['safety-class-c']],
  ['SRS-20', 'requirement', 'SRS-20 Occlusion alarm', ['The pump software shall raise a high-priority occlusion alarm within 3 minutes when line pressure stays above the occlusion threshold.'], ['safety-class-c']],
  ['SRS-31', 'requirement', 'SRS-31 Bolus history screen', ['The pump software shall show the last 30 boluses with date, time and dose.'], ['safety-class-b']],
  ['VT-21', 'test', 'VT-21 Warning shown for a 15.1 U bolus', ['Request 15.1 U. Expected: warning with dose shown; delivery only after second confirmation. Result: PASS (build 2.4.0-rc1).']],
  ['VT-22', 'test', 'VT-22 No warning for a 15.0 U bolus (boundary)', ['Request 15.0 U. Expected: no warning; normal single confirmation. Result: PASS (build 2.4.0-rc1).']],
  ['VT-23', 'test', 'VT-23 A 26.0 U bolus is rejected', ['Request 26.0 U. Expected: request rejected and maximum of 25.0 U shown. Result: PASS (build 2.4.0-rc1).']],
  ['VT-30', 'test', 'VT-30 Occlusion alarm raised within 3 minutes', ['Simulate a sustained occlusion. Expected: high-priority alarm within 3 minutes. Result: PASS (build 2.4.0-rc1).']],
  ['VT-31', 'test', 'VT-31 History shows the last 30 boluses', ['Deliver 31 boluses. Expected: the 30 most recent are listed with date, time and dose. Result: PASS (build 2.4.0-rc1).']],
  ['REL-2.4', 'release', 'REL-2.4 Firmware 2.4.0 release record', ['Release record for Aurora AP-2 firmware 2.4.0. Countersign blocks the move to Done while any trace link is suspect or any change is not countersigned.']],
  ['CR-104', 'changeRequest', 'CR-104 Raise large-bolus warning threshold from 15 U to 20 U', ['Clinical feedback: the 15 U warning fires too often for users on high-dose regimens, and alarm fatigue is a risk in itself.', 'Task for an AI agent: update SRS-12 so the warning applies to boluses greater than 20.0 U. Use Countersign get-regulated-context before editing.'], ['cs-change-request']],
];

// [downstream, link, upstream]: "VT-21 verifies SRS-12"
const LINKS = [
  ['RC-7', 'Mitigates', 'HAZ-1'],
  ['RC-8', 'Mitigates', 'HAZ-1'],
  ['RC-9', 'Mitigates', 'HAZ-2'],
  ['SRS-12', 'Implements', 'RC-7'],
  ['SRS-13', 'Implements', 'RC-8'],
  ['SRS-20', 'Implements', 'RC-9'],
  ['VT-21', 'Verifies', 'SRS-12'],
  ['VT-22', 'Verifies', 'SRS-12'],
  ['VT-23', 'Verifies', 'SRS-13'],
  ['VT-30', 'Verifies', 'SRS-20'],
  ['VT-31', 'Verifies', 'SRS-31'],
];

async function ensureLinkTypes() {
  const { issueLinkTypes } = await call('user', route`/rest/api/3/issueLinkType`);
  for (const t of e.LINK_TYPES) {
    if (!issueLinkTypes.some((x) => x.name === t.name)) {
      await call('user', route`/rest/api/3/issueLinkType`, 'POST', t);
    }
  }
}

// Returns { kind: issueTypeId }. Creates missing global issue types.
async function ensureIssueTypes() {
  const existing = await call('user', route`/rest/api/3/issuetype`);
  const ids = {};
  for (const [kind, t] of Object.entries(ISSUE_TYPES)) {
    const found = existing.find((x) => !x.scope && !x.subtask && x.name.toLowerCase() === t.name.toLowerCase());
    ids[kind] = found ? found.id : (await call('user', route`/rest/api/3/issuetype`, 'POST', { ...t, hierarchyLevel: 0 })).id;
  }
  const task = existing.find((x) => !x.scope && !x.subtask && x.name === 'Task');
  ids.changeRequest = task?.id;
  return ids;
}

async function ensureProject(me) {
  try {
    return await call('user', route`/rest/api/3/project/${PROJECT_KEY}`);
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  await call('user', route`/rest/api/3/project`, 'POST', {
    key: PROJECT_KEY,
    name: 'Aurora AP-2 Insulin Pump (fictional sample)',
    description: 'Countersign sample project. All content is fictional.',
    projectTypeKey: 'software',
    projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
    leadAccountId: me.accountId,
    assigneeType: 'UNASSIGNED',
  });
  return call('user', route`/rest/api/3/project/${PROJECT_KEY}`);
}

// Company-managed projects get their own issue type scheme; add our types to it.
async function addTypesToProject(projectId, typeIds) {
  const res = await call('user', route`/rest/api/3/issuetypescheme/project?projectId=${projectId}`);
  const scheme = res.values?.[0]?.issueTypeScheme;
  if (!scheme || scheme.isDefault) return; // the default scheme already contains every type
  const current = await call('user', route`/rest/api/3/issuetypescheme/mapping?issueTypeSchemeId=${scheme.id}&maxResults=100`);
  const have = new Set((current.values || []).map((v) => v.issueTypeId));
  const missing = Object.values(typeIds).filter((id) => id && !have.has(id));
  if (missing.length) await call('user', route`/rest/api/3/issuetypescheme/${scheme.id}/issuetype`, 'PUT', { issueTypeIds: missing });
}

// Put the Countersign release gate on every transition into a Done-category status of the
// workflow the project's Release records use. Returns true when the gate is in place.
async function addReleaseGate(projectId, releaseTypeId) {
  const caps = await call('user', route`/rest/api/3/workflows/capabilities?projectId=${projectId}&issueTypeId=${releaseTypeId}`);
  const rule = (caps.forgeRules || []).find((r) => r.id.endsWith('/static/release-gate'));
  if (!rule) return false;
  const schemes = await call('user', route`/rest/api/3/workflowscheme/project?projectId=${projectId}`);
  const scheme = schemes.values?.[0]?.workflowScheme;
  const name = scheme?.issueTypeMappings?.[releaseTypeId] || scheme?.defaultWorkflow;
  if (!name) return false;
  const res = await call('user', route`/rest/api/3/workflows?expand=values.transitions`, 'POST', { workflowNames: [name] });
  const wf = res.workflows?.[0];
  const done = new Set((res.statuses || []).filter((s) => s.statusCategory === 'DONE').map((s) => s.statusReference));
  const gate = { ruleKey: 'forge:expression-validator', parameters: { key: rule.id, config: '{}', disabled: 'false', tag: '' } };
  let changed = false;
  for (const t of wf?.transitions || []) {
    // Drop a gate left by another environment of this app (e.g. development before production).
    const stale = (v) => v.parameters?.key?.endsWith('/static/release-gate') && v.parameters.key !== rule.id;
    if (t.validators?.some(stale)) { t.validators = t.validators.filter((v) => !stale(v)); changed = true; }
    if (!done.has(t.toStatusReference) || t.validators?.some((v) => v.parameters?.key === rule.id)) continue;
    t.validators = [...(t.validators || []), gate];
    changed = true;
  }
  if (changed) {
    await call('user', route`/rest/api/3/workflows/update`, 'POST', {
      statuses: res.statuses.map(({ id, name: n, statusCategory, statusReference }) => ({ id, name: n, statusCategory, statusReference })),
      workflows: [{ id: wf.id, version: wf.version, description: wf.description, statuses: wf.statuses, transitions: wf.transitions }],
    });
  }
  return wf.transitions.some((t) => t.validators?.some((v) => v.parameters?.key === rule.id));
}

async function loadSample() {
  const me = await myself();
  await ensureLinkTypes();
  // Project first: on a new site its template is what creates the global Task type CR-104 uses.
  const project = await ensureProject(me);
  const typeIds = await ensureIssueTypes();
  await addTypesToProject(project.id, typeIds);
  // ponytail: best effort; if Jira refuses (e.g. a locked workflow) the Setup tab shows the manual steps.
  const gateOn = await addReleaseGate(project.id, typeIds.release).catch((err) => {
    console.warn('release gate not installed', err.status, err.message);
    return false;
  });

  // Re-loading: reuse items that already exist (matched by their reference prefix).
  const existing = await projectIssues('user', PROJECT_KEY);
  const keyOf = {};
  for (const i of existing) keyOf[i.fields.summary.split(' ')[0]] = i.key;
  const toCreate = ITEMS.filter(([ref]) => !keyOf[ref]);
  if (toCreate.length) {
    const res = await call('user', route`/rest/api/3/issue/bulk`, 'POST', {
      issueUpdates: toCreate.map(([, kind, summary, paras, labels = []]) => ({
        fields: { project: { key: PROJECT_KEY }, issuetype: { id: typeIds[kind] }, summary, description: doc(...paras), labels },
      })),
    });
    if (res.errors?.length) throw new Error(`Could not create sample items: ${JSON.stringify(res.errors).slice(0, 400)}`);
    res.issues.forEach((iss, n) => (keyOf[toCreate[n][0]] = iss.key));
  }

  // Create trace links that don't exist yet. Jira's POST /issueLink orientation is checked
  // on the first link by reading it back, so the stored direction is always right.
  let graph = e.buildGraph(await projectIssues('user', PROJECT_KEY));
  let flip = null;
  for (const [downRef, link, upRef] of LINKS) {
    const down = keyOf[downRef];
    const up = keyOf[upRef];
    if (graph.up[down]?.some((x) => x.key === up)) continue;
    const body = (f) => ({ type: { name: link }, inwardIssue: { key: f ? up : down }, outwardIssue: { key: f ? down : up } });
    if (flip === null) {
      await call('user', route`/rest/api/3/issueLink`, 'POST', body(false));
      graph = e.buildGraph(await projectIssues('user', PROJECT_KEY));
      flip = !graph.up[down]?.some((x) => x.key === up);
      if (flip) {
        // Wrong way round: delete and recreate the other way.
        const iss = await call('user', route`/rest/api/3/issue/${down}?fields=issuelinks`);
        const wrong = iss.fields.issuelinks.find((l) => l.type.name === link && (l.inwardIssue?.key === up || l.outwardIssue?.key === up));
        if (wrong) await call('user', route`/rest/api/3/issueLink/${wrong.id}`, 'DELETE');
        await call('user', route`/rest/api/3/issueLink`, 'POST', body(true));
      }
    } else {
      await call('user', route`/rest/api/3/issueLink`, 'POST', body(flip));
    }
  }

  // Fresh Countersign state: baseline every controlled item as "approved as loaded".
  await store.wipe();
  const issues = await projectIssues('user', PROJECT_KEY);
  for (const i of issues) {
    if (e.CONTROLLED.has(e.kindOf(i))) await store.setBaseline(i.key, e.contentHash(i.fields.summary, e.adfToText(i.fields.description)));
  }
  await store.setConfig({ projectKey: PROJECT_KEY, gateOn });
  await store.appendAudit({
    type: 'baseline',
    item: PROJECT_KEY,
    summary: `Sample baseline loaded: ${issues.length} items${gateOn ? '; release gate added to the workflow' : ''}`,
    actor: { type: 'human', id: me.accountId, name: me.displayName },
  });
  return { projectKey: PROJECT_KEY, items: issues.length, keys: keyOf };
}

module.exports = { loadSample, PROJECT_KEY };
