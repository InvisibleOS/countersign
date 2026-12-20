// Countersign global page: release readiness, trace matrix, audit trail and setup.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Code, DynamicTable, EmptyState, Heading, Inline, List, ListItem, Lozenge, SectionMessage, Spinner,
  Stack, Tab, TabList, TabPanel, Tabs, Text, Strong, Em,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { ActorLine, ActorLozenge, ClassLozenge, ItemLink, actorText, when } from './common';

// One row per (requirement, verification test), with its risk control and hazard upstream.
function matrixRows(r) {
  const openOn = (k) => r.open.filter((o) => o.item === k);
  const cell = (k) => {
    if (!k) return <Text><Em>none</Em></Text>;
    const open = openOn(k);
    return (
      <Inline space="space.050" alignBlock="center">
        <ItemLink k={k} summary={r.nodes[k].summary} />
        {open.length ? <Lozenge appearance={open.some((o) => o.kind === 'suspect') ? 'removed' : 'moved'}>{open.some((o) => o.kind === 'suspect') ? 'suspect' : 'sign'}</Lozenge> : null}
      </Inline>
    );
  };
  const ofKind = (keys, kind) => keys.filter((k) => r.nodes[k].kind === kind);
  const rows = [];
  const reqs = Object.values(r.nodes).filter((n) => n.kind === 'requirement').sort((a, b) => a.summary.localeCompare(b.summary, undefined, { numeric: true }));
  for (const req of reqs) {
    const rcs = ofKind(r.up[req.key].map((e) => e.key), 'riskControl');
    const hazards = rcs.flatMap((rc) => ofKind(r.up[rc].map((e) => e.key), 'hazard'));
    const tests = ofKind(r.down[req.key].map((e) => e.key), 'test');
    for (const t of tests.length ? tests : [null]) {
      const blocked = [req.key, t, ...rcs, ...hazards].filter(Boolean).some((k) => openOn(k).length) || !t;
      rows.push({
        key: `${req.key}-${t}`,
        cells: [
          { key: 'h', content: <Stack>{hazards.length ? hazards.map((h) => <ItemLink key={h} k={h} summary={r.nodes[h].summary} />) : <Text><Em>n/a</Em></Text>}</Stack> },
          { key: 'rc', content: <Stack>{rcs.length ? rcs.map((rc) => <React.Fragment key={rc}>{cell(rc)}</React.Fragment>) : <Text><Em>n/a</Em></Text>}</Stack> },
          { key: 'req', content: <Stack><Inline space="space.050">{cell(req.key)}</Inline><Text>{req.summary.split(' ').slice(1).join(' ')}</Text></Stack> },
          { key: 'cls', content: <ClassLozenge cls={req.safetyClass} /> },
          { key: 'vt', content: <Stack>{cell(t)}{t ? <Text>{r.nodes[t].summary.split(' ').slice(1).join(' ')}</Text> : null}</Stack> },
          { key: 'st', content: blocked ? <Lozenge appearance="removed" isBold>Open</Lozenge> : <Lozenge appearance="success" isBold>Traced</Lozenge> },
        ],
      });
    }
  }
  return rows;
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
    if (a.type.startsWith('release')) return `${a.open} open obligation(s), ${a.gaps} gap(s)`;
    return a.summary || '';
  };
  const TYPE = { change: 'Change', countersign: 'Countersignature', baseline: 'Baseline', 'release-blocked': 'Release blocked', 'release-allowed': 'Release allowed' };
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
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={r.ready ? 'success' : 'removed'} isBold>{r.ready ? 'Release ready' : 'Release blocked'}</Lozenge>
        </Inline>
        <Button onClick={load} iconBefore="refresh">Refresh</Button>
      </Inline>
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
