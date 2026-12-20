// Small shared UI helpers for the issue panel and the Countersign page.
import React from 'react';
import { Inline, Link, Lozenge, Text } from '@forge/react';

export const KIND_LABEL = {
  hazard: 'Hazard',
  riskControl: 'Risk control',
  requirement: 'Requirement',
  test: 'Verification',
  release: 'Release record',
  changeRequest: 'Change request',
  other: 'Work item',
};

// "SRS-12" style reference from a summary like "SRS-12 Large bolus confirmation warning".
export const refOf = (summary, key) => {
  const first = (summary || '').split(' ')[0];
  return /^[A-Z]+-[\d.]+$/.test(first) ? first : key;
};
export const titleOf = (summary) => (summary || '').split(' ').slice(1).join(' ');

export const ItemLink = ({ k, summary, full }) => (
  <Link href={`/browse/${k}`}>{full ? `${refOf(summary, k)} ${titleOf(summary)}` : refOf(summary, k)}</Link>
);

export const ClassLozenge = ({ cls }) =>
  cls ? <Lozenge appearance={cls === 'C' ? 'danger' : cls === 'B' ? 'warning' : 'neutral'} isBold={cls === 'C'}>{`Class ${cls}`}</Lozenge> : null;

export const ActorLozenge = ({ actor }) =>
  actor?.type === 'human' ? <Lozenge appearance="neutral">Human</Lozenge> : <Lozenge appearance="discovery" isBold>AI agent</Lozenge>;

export const actorText = (a) =>
  !a ? 'unknown' : a.type === 'human' ? a.name : `${a.name}${a.principal?.name ? ` (asked by ${a.principal.name})` : ''}`;

export const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export const ActorLine = ({ actor }) => (
  <Inline space="space.050" alignBlock="center">
    <ActorLozenge actor={actor} />
    <Text>{actorText(actor)}</Text>
  </Inline>
);
