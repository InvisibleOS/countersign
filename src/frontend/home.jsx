// Countersign global page: release readiness, trace matrix, audit trail and setup.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Code, DynamicTable, EmptyState, Heading, Inline, Link, List, ListItem, Lozenge, SectionMessage, Spinner,
  Stack, Tab, TabList, TabPanel, Tabs, Text, Strong, Em,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { ActorLine, ActorLozenge, ClassLozenge, ItemLink, actorText, refOf, titleOf, when } from './common';

// The engine's trace matrix: one row per (requirement, verification test).
function matrixRows(r) {
  const openOn = (k) => r.open.filter((o) => o.item === k);
  const cell = (k) => {
    if (!k) return <Text><Em>none</Em></Text>;
    const open = openOn(k);
    const suspect = open.some((o) => o.kind === 'suspect');
    return (
      <Inline space="space.050" alignBlock="center">
        <ItemLink k={k} summary={r.nodes[k].summary} />
        {open.length ? <Lozenge appearance={suspect ? 'removed' : 'moved'}>{suspect ? 'suspect' : 'sign'}</Lozenge> : null}
      </Inline>
    );
  };
  const many = (ks, render) => <Stack>{ks.length ? ks.map(render) : <Text><Em>n/a</Em></Text>}</Stack>;
  return r.matrix.map((m) => ({
    key: `${m.requirement}-${m.test}`,
    cells: [
      { key: 'h', content: many(m.hazards, (h) => <ItemLink key={h} k={h} summary={r.nodes[h].summary} />) },
      { key: 'rc', content: many(m.riskControls, (rc) => <React.Fragment key={rc}>{cell(rc)}</React.Fragment>) },
      { key: 'req', content: <Stack>{cell(m.requirement)}<Text>{titleOf(r.nodes[m.requirement].summary)}</Text></Stack> },
      { key: 'cls', content: <ClassLozenge cls={r.nodes[m.requirement].safetyClass} /> },
      { key: 'vt', content: <Stack>{cell(m.test)}{m.test ? <Text>{titleOf(r.nodes[m.test].summary)}</Text> : null}</Stack> },
      { key: 'st', content: m.traced ? <Lozenge appearance="success" isBold>Traced</Lozenge> : <Lozenge appearance="removed" isBold>Open</Lozenge> },
    ],
  }));
}

function Readiness({ r }) {
  const name = (k) => r.nodes[k]?.summary;
  return (
    <Stack space="space.200">
      {r.ready ? (
        <SectionMessage appearance="success" title="Release 2.4.0 is ready"><Text>Every trace link is verified, every change is countersigned and there are no coverage gaps.</Text></SectionMessage>
      ) : (
        <SectionMessage appearance="error" title={`Release blocked: ${r.open.length} open obligation(s), ${r.gaps.length} coverage gap(s)`}>
          <Text>The release record cannot move to Done until each item below is countersigned by a person.</Text>
        </SectionMessage>
      )}
      {r.open.length ? (
        <DynamicTable
          caption="Open obligations"
          head={{ cells: ['Item', 'Obligation', 'Caused by change to', 'Changed by', 'When'].map((c) => ({ key: c, content: c })) }}
          rows={r.open.map((o) => ({
            key: o.id,
            cells: [
              { key: 'i', content: <Stack space="space.050"><ItemLink k={o.item} summary={name(o.item)} /><Inline><ClassLozenge cls={o.safetyClass} /></Inline></Stack> },
              { key: 'o', content: o.title },
              { key: 'c', content: <ItemLink k={o.cause.item} summary={name(o.cause.item)} full /> },
              { key: 'a', content: <Stack space="space.050"><Inline><ActorLozenge actor={o.cause.actor} /></Inline><Text>{actorText(o.cause.actor)}</Text></Stack> },
              { key: 'w', content: when(o.cause.at) },
            ],
          }))}
        />
      ) : null}
      {r.gaps.length ? (
        <Stack space="space.050">
          <Heading size="xsmall">Coverage gaps</Heading>
          {r.gaps.map((g) => <Text key={g.item}><ItemLink k={g.item} summary={name(g.item)} full />: {g.gap}</Text>)}
        </Stack>
      ) : null}
    </Stack>
  );
}

function Audit({ audit }) {
  const v = audit.verification;
  const detail = (a) => {
    if (a.type === 'countersign') return `"${a.meaning}" on ${a.obligation.title}. Reason: ${a.reason}`;
    if (a.type === 'change') return `${a.rationale ? `Rationale: ${a.rationale}. ` : ''}Raised: ${a.raised.length ? a.raised.join('; ') : 'nothing'}`;
    if (a.type === 'export') return `${a.summary}. Record SHA-256 ${a.recordHash.slice(0, 12)}, covers entries 1-${a.coversThrough}`;
    if (a.type.startsWith('release')) return `${a.open} open obligation(s), ${a.gaps} gap(s)`;
    return a.summary || '';
  };
  const TYPE = { change: 'Change', countersign: 'Countersignature', baseline: 'Baseline', 'release-blocked': 'Release blocked', 'release-allowed': 'Release allowed', export: 'Confluence record' };
  return (
    <Stack space="space.200">
      <SectionMessage appearance={v.ok ? 'success' : 'error'} title={v.ok ? `Audit chain intact: ${v.checked} ${v.checked === 1 ? 'entry' : 'entries'} verified` : `Audit chain BROKEN at entry #${v.brokenAt}`}>
        <Text>Each entry stores the SHA-256 hash of the previous one. Editing or deleting any entry breaks every hash after it, and this check recomputes them all on every view.</Text>
      </SectionMessage>
      <DynamicTable
        rowsPerPage={15}
        head={{ cells: ['#', 'When', 'Event', 'Item', 'Who', 'Detail', 'Hash'].map((c) => ({ key: c, content: c })) }}
        rows={audit.entries.map((a) => ({
          key: String(a.seq),
          cells: [
            { key: 'n', content: String(a.seq) },
            { key: 'w', content: when(a.ts) },
            { key: 't', content: <Lozenge appearance={a.type === 'countersign' ? 'success' : a.type === 'change' ? 'moved' : a.type === 'release-blocked' ? 'removed' : 'default'}>{TYPE[a.type] || a.type}</Lozenge> },
            { key: 'i', content: a.item.includes('-') ? <ItemLink k={a.item} summary={a.summary} /> : a.item },
            { key: 'a', content: a.signer ? <ActorLine actor={{ type: 'human', name: a.signer.name }} /> : a.actor ? <ActorLine actor={a.actor} /> : '' },
            { key: 'd', content: detail(a) },
            { key: 'h', content: <Code>{a.hash.slice(0, 10)}</Code> },
          ],
        }))}
      />
    </Stack>
  );
}

// Getting-started tour: each step ticks itself from the real audit trail and readiness.
function Tour({ r, audit, onExport, busy }) {
  const has = (t) => audit.entries.some((a) => a.type === t);
  const keyOf = (ref) => Object.keys(r.nodes).find((k) => refOf(r.nodes[k].summary, k) === ref);
  const rel = keyOf('REL-2.4');
  const link = (ref) => (keyOf(ref) ? <ItemLink k={keyOf(ref)} summary={r.nodes[keyOf(ref)].summary} /> : ref);
  const steps = [
    [has('change'), <Text>Open <Strong>Ask Rovo</Strong> (top right), pick the <Strong>Countersign</Strong> agent and send <Code>Work on CR-104</Code>. Reply <Code>Yes</Code> if asked, then <Strong>Confirm</Strong>.</Text>],
    [has('change') && (r.open.length > 0 || has('countersign')), <Text>Open {link('SRS-12')} and select <Strong>Sign-off</Strong> under Apps: the agent's change raised obligations on 4 items.</Text>],
    [has('release-blocked'), <Text>Try moving {link('REL-2.4')} to <Strong>Done</Strong>. Jira refuses while obligations are open.</Text>],
    [has('countersign') && r.open.length === 0, <Text>Countersign each item on the <Strong>Release readiness</Strong> tab (open it, then <Strong>Countersign…</Strong> in its Sign-off panel).</Text>],
    [has('release-allowed'), <Text>Move {link('REL-2.4')} to <Strong>Done</Strong> again. Now it passes.</Text>],
    [has('export'), <Inline space="space.100" alignBlock="center"><Text>Export the signed record to Confluence.</Text><Button spacing="compact" onClick={onExport} isDisabled={busy}>Export</Button></Inline>],
  ];
  const done = steps.filter((s) => s[0]).length;
  if (!rel || done === steps.length) return null;
  return (
    <SectionMessage appearance="discovery" title={`Try it: ${done} of ${steps.length} done (about 8 minutes)`}>
      <Stack space="space.100">
        {steps.map(([ok, body], i) => (
          <Inline key={i} space="space.100" alignBlock="start">
            <Lozenge appearance={ok ? 'success' : 'default'} isBold={ok}>{ok ? 'Done' : `Step ${i + 1}`}</Lozenge>
            {body}
          </Inline>
        ))}
        <Text>Each step ticks itself from the audit trail. Select <Strong>Refresh</Strong> after each one. <Strong>Setup → Reload sample</Strong> starts over.</Text>
      </Stack>
    </SectionMessage>
  );
}

function Setup({ onLoad, busy, projectKey, gateOn }) {
  return (
    <Stack space="space.200">
      <Heading size="small">Release gate</Heading>
      {gateOn ? (
        <SectionMessage appearance="success" title="The release gate is on">
          <Text>Loading the sample added the Countersign release gate to every transition into Done in {projectKey}'s workflow. Try moving the release record to Done while an obligation is open.</Text>
        </SectionMessage>
      ) : <Text>To add it by hand (Jira admin):</Text>}
      {gateOn ? null : <List type="ordered">
        <ListItem><Text>Open project {projectKey || 'PUMP'}, then <Strong>Project settings → Workflows</Strong> and edit the workflow.</Text></ListItem>
        <ListItem><Text>Select the transition into <Strong>Done</Strong> (or the "All" transition), then <Strong>Rules → Add rule → Validate details → Countersign release gate</Strong>.</Text></ListItem>
        <ListItem><Text>Save (publish) the workflow. The gate only acts on Release records; other work items pass through.</Text></ListItem>
      </List>}
      <Heading size="small">Connect an external AI agent (MCP)</Heading>
      <Text>A site admin can expose Countersign's tools to MCP clients (for example Claude Code or Cursor) in Atlassian Administration → Apps → Sites → Connected apps → Countersign. Agents get get-regulated-context, propose-change, get-release-readiness and list-agent-changes. There is deliberately no countersign tool: only people can sign.</Text>
      <Heading size="small">Sample workspace</Heading>
      <Text>Reloading recreates any missing sample items and links, then resets Countersign's obligations and starts a fresh audit trail. Edits you made to sample items are kept as the new baseline.</Text>
      <Inline><Button onClick={onLoad} isDisabled={busy}>{busy ? 'Loading…' : 'Reload sample and reset Countersign'}</Button></Inline>
    </Stack>
  );
}

function App() {
  const [o, setO] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [exported, setExported] = useState(null);
  const load = () => invoke('getOverview').then(setO).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const loadSample = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke('loadSample');
      await load();
    } catch (e) {
      setError(e.message || String(e));
    }
    setBusy(false);
  };

  const exportRecord = async () => {
    setBusy(true);
    setError(null);
    try {
      setExported(await invoke('exportRecord'));
      await load();
    } catch (e) {
      setError(e.message || String(e));
    }
    setBusy(false);
  };

  const err = error ? <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage> : null;
  if (!o) return <Stack>{err}<Spinner label="Loading Countersign" /></Stack>;
  if (!o.configured) {
    return (
      <Stack space="space.200">
        {err}
        <EmptyState
          header="Let AI agents work on regulated software, with a person signing every change"
          description="Load a fictional insulin-pump project (IEC 62304 Class C) with hazards, risk controls, requirements, verification tests and a release record. Takes about 20 seconds. Needs a Jira admin."
          primaryAction={<Button appearance="primary" onClick={loadSample} isDisabled={busy}>{busy ? 'Loading sample…' : 'Load sample workspace'}</Button>}
        />
      </Stack>
    );
  }
  const r = o.readiness;
  return (
    <Stack space="space.200">
      {err}
      {exported ? (
        <SectionMessage appearance="success" title="Record exported to Confluence">
          <Text><Link href={exported.url} openNewTab>{exported.title}</Link>. Its SHA-256 is sealed in the audit trail.</Text>
        </SectionMessage>
      ) : null}
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={r.ready ? 'success' : 'removed'} isBold>{r.ready ? 'Release ready' : 'Release blocked'}</Lozenge>
        </Inline>
        <Inline space="space.100">
          <Button onClick={exportRecord} isDisabled={busy}>{busy ? 'Working…' : 'Export record to Confluence'}</Button>
          <Button onClick={load} iconBefore="refresh">Refresh</Button>
        </Inline>
      </Inline>
      <Tour r={r} audit={o.audit} onExport={exportRecord} busy={busy} />
      <Text>Project <Strong>{o.projectKey}</Strong>: {r.counts.hazard || 0} hazards, {r.counts.riskControl || 0} risk controls, {r.counts.requirement || 0} requirements, {r.counts.test || 0} verification tests. Changes by AI agents are labelled, traced and held until a person countersigns.</Text>
      <Tabs id="countersign-tabs">
        <TabList>
          <Tab>{`Release readiness${r.open.length ? ` (${r.open.length})` : ''}`}</Tab>
          <Tab>Trace matrix</Tab>
          <Tab>{`Audit trail (${o.audit.entries.length})`}</Tab>
          <Tab>Setup</Tab>
        </TabList>
        <TabPanel><Readiness r={r} /></TabPanel>
        <TabPanel>
          <DynamicTable
            caption="Hazard → risk control → requirement → verification"
            head={{ cells: ['Hazard', 'Risk control', 'Requirement', 'Class', 'Verification', 'Status'].map((c) => ({ key: c, content: c })) }}
            rows={matrixRows(r)}
          />
        </TabPanel>
        <TabPanel><Audit audit={o.audit} /></TabPanel>
        <TabPanel><Setup onLoad={loadSample} busy={busy} projectKey={o.projectKey} gateOn={o.gateOn} /></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
