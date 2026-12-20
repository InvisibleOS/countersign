// Export an audit-ready trace matrix and change-impact record to Confluence.
// Each export is a new, dated page (records are append-only, never edited), and the
// page's SHA-256 is sealed into the audit chain so the record itself is tamper-evident.
const api = require('@forge/api');
const { route } = api;
const e = require('./engine');
const jira = require('./jira');
const store = require('./store');
const svc = require('./service');

const SPACE_KEY = 'CSIGN';

async function call(r, method = 'GET', body) {
  const res = await api.asApp().requestConfluence(r, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Confluence ${method} failed: ${res.status} ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

// The Countersign records space: reuse it, else create it, else fall back to any global space.
async function recordSpace() {
  const found = (await call(route`/wiki/api/v2/spaces?keys=${SPACE_KEY}`)).results[0];
  if (found) return found;
  try {
    await call(route`/wiki/rest/api/space`, 'POST', {
      key: SPACE_KEY,
      name: 'Countersign quality records',
      description: { plain: { value: 'Trace matrices and change-impact records exported by Countersign.', representation: 'plain' } },
    });
    return (await call(route`/wiki/api/v2/spaces?keys=${SPACE_KEY}`)).results[0];
  } catch (err) {
    console.warn('could not create the records space', err.status);
    const any = (await call(route`/wiki/api/v2/spaces?type=global&limit=1`)).results[0];
    if (!any) throw new Error('No Confluence space to write to. Create one, then export again.');
    return any;
  }
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const utc = (iso) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '');
const who = (a) => (!a ? 'unknown' : a.type === 'human' ? `${a.name} (person)` : `${a.name}${a.principal?.name ? `, asked by ${a.principal.name}` : ''} (AI agent)`);
const status = (colour, title) => `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${esc(title)}</ac:parameter></ac:structured-macro>`;
const panel = (name, html) => `<ac:structured-macro ac:name="${name}"><ac:rich-text-body>${html}</ac:rich-text-body></ac:structured-macro>`;
const table = (head, rows) =>
  `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

function render({ base, projectKey, release, r, entries, verification, by, at }) {
  const link = (k) => (k ? `<a href="${esc(base)}/browse/${esc(k)}">${esc(r.nodes[k]?.summary || k)}</a>` : '<em>none</em>');
  const links = (ks) => (ks.length ? ks.map(link).join('<br/>') : '<em>n/a</em>');
  const changes = entries.filter((x) => x.type === 'change');
  const signs = entries.filter((x) => x.type === 'countersign');
  const head = entries[entries.length - 1];
  return [
    `<p>${r.ready ? status('Green', 'Release ready') : status('Red', 'Release blocked')} Project <strong>${esc(projectKey)}</strong>, ${release ? link(release.key) : 'no release record'}. Generated ${utc(at)} by ${esc(by)} with Countersign. This page is a snapshot: export again for a newer record.</p>`,
    r.ready
      ? panel('info', '<p>Every trace link is verified, every change is countersigned by a person and there are no coverage gaps.</p>')
      : panel('warning', `<p>${esc(r.message)}</p>`),
    '<h2>Trace matrix</h2>',
    '<p>Hazard → risk control → requirement → verification (IEC 62304 §5.1.1, ISO 14971 §7).</p>',
    table(['Hazard', 'Risk control', 'Requirement', 'Safety class', 'Verification', 'Status'],
      r.matrix.map((m) => [links(m.hazards), links(m.riskControls), link(m.requirement), esc(r.nodes[m.requirement].safetyClass ? `Class ${r.nodes[m.requirement].safetyClass}` : ''), link(m.test), m.traced ? status('Green', 'Traced') : status('Red', 'Open')])),
    '<h2>Open obligations</h2>',
    r.open.length
      ? table(['Item', 'Obligation', 'Caused by change to', 'Changed by', 'When'], r.open.map((o) => [link(o.item), esc(o.title), link(o.cause.item), esc(who(o.cause.actor)), utc(o.cause.at)]))
      : '<p>None.</p>',
    r.gaps.length ? `<h2>Coverage gaps</h2>${table(['Item', 'Gap'], r.gaps.map((g) => [link(g.item), esc(g.gap)]))}` : '',
    '<h2>Change-impact record</h2>',
    changes.length
      ? table(['Audit #', 'When', 'Item changed', 'Class', 'Changed by', 'Rationale', 'Impact raised', 'Countersignatures'],
        changes.map((c) => {
          const cs = signs.filter((s) => s.cause?.changeId === c.changeId);
          return [String(c.seq), utc(c.ts), link(c.item), esc(c.safetyClass || ''), esc(who(c.actor)), esc(c.rationale || ''),
            c.raised.map((x) => { const [k, ...t] = x.split(': '); return `${link(k)}: ${esc(t.join(': '))}`; }).join('<br/>') || 'nothing',
            cs.length ? cs.map((s) => `${esc(s.signer.name)}: "${esc(s.meaning)}" on ${esc(s.item)}, ${utc(s.ts)}. Reason: ${esc(s.reason)}`).join('<br/>') : '<em>none yet</em>'];
        }))
      : '<p>No changes to controlled items since the baseline.</p>',
    '<h2>Audit trail</h2>',
    `<p>${verification.ok ? status('Green', 'Chain intact') : status('Red', 'Chain broken')} ${verification.checked} entries verified. Head hash <code>${esc(head?.hash || e.GENESIS)}</code>. Each entry stores the SHA-256 of the previous one, so editing or deleting any entry is detected.</p>`,
    table(['#', 'When', 'Event', 'Item', 'Who', 'Hash'], entries.map((a) => [String(a.seq), utc(a.ts), esc(a.type), a.item?.includes('-') ? link(a.item) : esc(a.item), esc(a.signer ? `${a.signer.name} (person)` : who(a.actor)), `<code>${esc(a.hash.slice(0, 16))}</code>`])),
  ].join('\n');
}

async function exportRecord(accountId) {
  const { projectKey } = await store.getConfig();
  if (!projectKey) throw new Error('Load the sample workspace first.');
  const [r, entries, me, info, space] = await Promise.all([
    svc.readinessView('user', projectKey),
    store.auditEntries(),
    jira.myself(),
    jira.call('user', route`/rest/api/3/serverInfo`),
    recordSpace(),
  ]);
  const at = new Date().toISOString();
  const release = Object.values(r.nodes).find((n) => n.kind === 'release');
  const body = render({ base: info.baseUrl, projectKey, release, r, entries, verification: e.verifyChain(entries), by: me.displayName, at });
  const title = `${release?.summary.split(' ')[0] || projectKey} trace matrix and change-impact record, ${utc(at)}`;
  const page = await call(route`/wiki/api/v2/pages`, 'POST', { spaceId: space.id, status: 'current', title, body: { representation: 'storage', value: body } });
  // Tables need room: publish full-width (cosmetic, so a failure is ignored).
  for (const key of ['content-appearance-published', 'content-appearance-draft']) {
    await call(route`/wiki/api/v2/pages/${page.id}/properties`, 'POST', { key, value: 'full-width' }).catch((err) => console.warn('full-width', err.status, err.message));
  }
  const url = `${page._links.base}${page._links.webui}`;
  await store.appendAudit({
    type: 'export',
    item: 'Confluence',
    summary: title,
    actor: { type: 'human', id: accountId, name: me.displayName },
    pageId: page.id,
    url,
    ready: r.ready,
    coversThrough: entries.length,
    recordHash: e.sha256(body),
  });
  return { url, title };
}

module.exports = { exportRecord };
