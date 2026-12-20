// Issue panel: trace chain, open obligations and the countersign dialog for one work item.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, RadioGroup, SectionMessage, Spinner, Stack, Text, TextArea, Strong, Em, useProductContext, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { ActorLine, ClassLozenge, ItemLink, KIND_LABEL, actorText, refOf, when } from './common';

const MEANINGS = {
  approveChange: [
    { name: 'meaning', value: 'Approved', label: 'Approved: I reviewed this change and accept it' },
    { name: 'meaning', value: 'Approved with follow-up', label: 'Approved with follow-up actions (state them in the reason)' },
  ],
  suspect: [
    { name: 'meaning', value: 'Re-verified', label: 'Re-verified: re-run or re-assessed, still valid' },
    { name: 'meaning', value: 'Reviewed: no impact', label: 'Reviewed: the upstream change does not affect this item' },
  ],
};

const card = xcss({ padding: 'space.150', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral.subtle', borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid' });

function Chain({ title, rows }) {
  if (!rows.length) return null;
  return (
    <Stack space="space.050">
      <Text><Strong>{title}</Strong></Text>
      {rows.map((r) => (
        <Inline key={r.key} space="space.075" alignBlock="center">
          <Text>{'  '.repeat(r.depth - 1)}{r.depth > 1 ? '└ ' : ''}</Text>
          <Lozenge appearance="default">{KIND_LABEL[r.kind]}</Lozenge>
          <ItemLink k={r.key} summary={r.summary} full />
          {r.open ? <Lozenge appearance="removed" isBold>{`${r.open} open`}</Lozenge> : null}
        </Inline>
      ))}
    </Stack>
  );
}

function SignDialog({ ob, onClose, onDone }) {
  const options = MEANINGS[ob.kind] || MEANINGS.suspect;
  const [meaning, setMeaning] = useState(options[0].value);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await invoke('countersign', { obligationId: ob.id, meaning, reason }));
    } catch (err) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose}>
      <ModalHeader><ModalTitle>Countersign: {ob.title}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Text>Caused by a change to {refOf('', ob.cause.item)} on {when(ob.cause.at)} by {actorText(ob.cause.actor)}.</Text>
          {ob.independent ? <SectionMessage appearance="warning"><Text>Software safety class {ob.safetyClass}: the author of the change cannot countersign it.</Text></SectionMessage> : null}
          <Stack space="space.050">
            <Label labelFor="meaning">Meaning of your signature</Label>
            <RadioGroup name="meaning" options={options} value={meaning} onChange={(e) => setMeaning(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="reason">Reason (required)</Label>
            <TextArea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What did you check? e.g. Re-ran VT-21 on build 2.4.0-rc2 with the 20 U threshold: PASS" />
          </Stack>
          <Text><Em>Your signature records your name, the time, the meaning, your reason and a SHA-256 hash of this item's content, in a hash-chained audit trail.</Em></Text>
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance="primary" onClick={submit} isDisabled={busy || reason.trim().length < 5}>{busy ? 'Signing…' : 'Countersign'}</Button>
      </ModalFooter>
    </Modal>
  );
}

function ReleaseView() {
  const [o, setO] = useState(null);
  useEffect(() => { invoke('getOverview').then(setO); }, []);
  if (!o) return <Spinner />;
  const r = o.readiness;
  if (!r) return <Text>Countersign is not set up for this site yet.</Text>;
  return r.ready ? (
    <SectionMessage appearance="success" title="Ready to release"><Text>No suspect trace links, no uncountersigned changes, no coverage gaps.</Text></SectionMessage>
  ) : (
    <SectionMessage appearance="error" title={`Release blocked: ${r.open.length} open obligation(s), ${r.gaps.length} coverage gap(s)`}>
      <Stack space="space.050">
        {r.open.map((ob) => (
          <Text key={ob.id}><ItemLink k={ob.item} summary={r.nodes[ob.item]?.summary} />: {ob.title} (from {refOf(r.nodes[ob.cause.item]?.summary, ob.cause.item)}, {ob.cause.actor.type === 'human' ? 'human' : 'AI agent'} change)</Text>
        ))}
        {r.gaps.map((g) => <Text key={g.item}><ItemLink k={g.item} summary={r.nodes[g.item]?.summary} />: {g.gap}</Text>)}
        <Text><Em>Moving this release record to Done is blocked by the Countersign workflow validator until this list is empty.</Em></Text>
      </Stack>
    </SectionMessage>
  );
}

function Briefing({ issueKey }) {
  const [state, setState] = useState('idle');
  const run = async () => {
    setState('busy');
    try {
      await invoke('briefAgents', { issueKey });
      setState('done');
    } catch (e) {
      setState(`Error: ${e.message}`);
    }
  };
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Text><Strong>Assigning this to an AI agent?</Strong> Remote agents only see the summary and description. Countersign can write the regulated context (trace chain, safety class, rules) into the description.</Text>
        <Inline space="space.100" alignBlock="center">
          <Button appearance="primary" onClick={run} isDisabled={state === 'busy'}>Write regulated context into description</Button>
          {state === 'done' ? <Lozenge appearance="success">Written. Refresh to see it.</Lozenge> : state.startsWith('Error') ? <Text>{state}</Text> : null}
        </Inline>
      </Stack>
    </Box>
  );
}

function App() {
  const ctx = useProductContext();
  const issueKey = ctx?.extension?.issue?.key;
  const [view, setView] = useState(null);
  const [signing, setSigning] = useState(null);
  const [error, setError] = useState(null);
  const load = () => invoke('getItem', { issueKey }).then(setView).catch((e) => setError(e.message));
  useEffect(() => { if (issueKey) load(); }, [issueKey]);

  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!view) return <Spinner label="Loading trace" />;
  if (!view.found) return <Text>This work item is not in a Countersign-controlled project.</Text>;
  const { item } = view;
  const state = view.obligations.length
    ? view.obligations.some((o) => o.kind === 'suspect') ? <Lozenge appearance="removed" isBold>Suspect</Lozenge> : <Lozenge appearance="moved" isBold>Needs countersign</Lozenge>
    : view.controlled ? <Lozenge appearance="success" isBold>Countersigned</Lozenge> : null;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance="default">{KIND_LABEL[item.kind]}</Lozenge>
        <ClassLozenge cls={view.safetyClass} />
        {state}
      </Inline>

      {item.kind === 'release' ? <ReleaseView /> : null}
      {item.kind === 'changeRequest' || item.kind === 'other' ? <Briefing issueKey={issueKey} /> : null}

      {view.obligations.map((ob) => (
        <SectionMessage key={ob.id} appearance={ob.kind === 'suspect' ? 'error' : 'warning'} title={ob.title}>
          <Stack space="space.100">
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Text>{ob.kind === 'suspect' ? 'Linked item' : 'This item'}</Text>
              <ItemLink k={ob.cause.item} summary={[view.item, ...view.upstream, ...view.downstream].find((x) => x.key === ob.cause.item)?.summary} />
              <Text>changed {when(ob.cause.at)} by</Text>
              <ActorLine actor={ob.cause.actor} />
            </Inline>
            <Inline><Button appearance="primary" onClick={() => setSigning(ob)}>Countersign…</Button></Inline>
          </Stack>
        </SectionMessage>
      ))}

      {view.raisedElsewhere.length ? (
        <SectionMessage appearance="information" title={`This change is waiting on ${view.raisedElsewhere.length} linked item(s)`}>
          <Stack space="space.050">
            {view.raisedElsewhere.map((o) => {
              const n = view.upstream.concat(view.downstream).find((x) => x.key === o.item);
              return <Text key={o.id}><ItemLink k={o.item} summary={n?.summary} />: {o.title}</Text>;
            })}
          </Stack>
        </SectionMessage>
      ) : null}

      <Chain title="Traces up to" rows={view.upstream} />
      <Chain title="Traced from" rows={view.downstream} />
      {view.controlled && !view.upstream.length && !view.downstream.length ? <Text><Em>No trace links yet.</Em></Text> : null}

      {view.history.length ? (
        <Stack space="space.050">
          <Heading size="xsmall">History</Heading>
          {view.history.map((h) => (
            <Text key={h.seq}>
              #{h.seq} {when(h.ts)}: {h.type === 'countersign' ? `${h.signer.name} signed "${h.meaning}" (${h.obligation.title}): ${h.reason}` : h.type === 'change' ? `changed by ${actorText(h.actor)}${h.rationale ? `: ${h.rationale}` : ''}` : h.type}
            </Text>
          ))}
        </Stack>
      ) : null}

      <ModalTransition>
        {signing ? <SignDialog ob={signing} onClose={() => setSigning(null)} onDone={(v) => { setSigning(null); setView(v); }} /> : null}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
