# Countersign: testing guide for judges

Countersign lets AI agents change regulated software requirements in Jira, with a person countersigning every change. It traces each change through hazards, risk controls and tests, and holds the release until people have signed. The full journey takes about 10 minutes, and every number below is fixed, so you can check what you see.

## 1. Install (2 minutes)

1. Open the installation link: **INSTALL_LINK_HERE**. Install on your site, then **also connect Confluence** when asked (needed for step 6).
2. You need to be a site admin, because loading the sample creates a Jira project and edits its workflow.

## 2. Load the sample (30 seconds)

In Jira, open **Apps → Countersign**, then select **Load sample workspace**.

You should see:
- a new project **PUMP**, "Aurora AP-2 Insulin Pump (fictional sample)", with 16 work items: 2 hazards, 3 risk controls, 4 requirements, 5 verification tests, 1 release record (REL-2.4) and 1 change request (CR-104);
- **Release ready**, and 5 rows on the **Trace matrix** tab, all **Traced**;
- **Audit trail (1)**: "Audit chain intact: 1 entry verified";
- **Setup** tab: "The release gate is on". Countersign added its validator to every transition into Done in PUMP's workflow.

Everything is fictional. To start again from scratch, use **Setup → Reload sample and reset Countersign**.

## 3. An AI agent makes a regulated change (2 minutes)

1. Select **Ask Rovo** (top right) → the agent menu → search **Countersign** → select it.
2. Send: `Work on CR-104`
3. The agent reads CR-104 and SRS-12's trace, and explains the impact. Then it proposes the change through the **Propose change** action. Rovo shows a **Please review** card; select **Confirm selected**.

You should see that SRS-12 (PUMP-6) now says "greater than **20.0 U**". The rest of the sentence is unchanged, and so is the summary.

## 4. Countersign catches it (1 minute)

Open **PUMP-6 (SRS-12)**. In the right sidebar, under **Apps**, select the **Sign-off** row (Countersign) to open the panel.

You should see:
- the change labelled **AI agent**, "AI agent via Countersign (asked by *you*)", with the agent's rationale citing CR-104;
- **4 open obligations**:

  | Item | Obligation |
  |---|---|
  | SRS-12 | Human countersignature on agent change |
  | VT-21, VT-22 | Re-verify: upstream requirement changed (suspect) |
  | RC-7 | Re-assess risk control effectiveness (suspect) |

- On VT-21 or VT-22, the Sign-off row shows a red **Suspect** label without opening anything.

The global page (**Apps → Countersign**) now shows **Release blocked: 4 open obligation(s), 0 coverage gap(s)**.

## 5. The release gate holds (30 seconds)

Open **PUMP-15 (REL-2.4)** and move it to **Done**. Jira refuses with:

> Countersign blocked this release. SRS-12 (PUMP-6) changed by AI agent via Countersign on … UTC -> VT-21 (PUMP-10): Re-verify …; VT-22 …; RC-7 …; SRS-12 …

Each blocked attempt is itself recorded in the audit trail.

## 6. People sign, the record goes to Confluence (3 minutes)

1. On each of the 4 items, select **Countersign…**, pick a meaning (for example "Re-verified"), give a reason of 5 or more characters, and select **Countersign**. The button stays disabled until there is a reason.
2. After the fourth signature, the global page shows **Release ready**. Moving REL-2.4 to Done now succeeds.
3. On the global page, select **Export record to Confluence**. A dated page opens in a new **Countersign quality records** space, with:
   - release status;
   - trace matrix;
   - open obligations;
   - the change-impact record: each change, its rationale, its impact and who countersigned;
   - the full audit trail.
4. **Audit trail** tab: every change, signature, gate decision and export is one entry, each sealed with the SHA-256 of the entry before it. "Audit chain intact: N entries verified" recomputes the whole chain on every view.

## 7. Ask Rovo about it (1 minute)

With the Countersign agent:
- `Show every AI agent change to Class C items and who signed off`: lists the SRS-12 change, who it was done for, the rationale and the 4 countersignatures.
- `What is blocking release 2.4.0?`: before step 6 it lists the 4 obligations; after step 6 it says the release is ready.

## 8. Optional: an external agent over MCP (Claude Code, Cursor and others)

The same 4 tools are exposed through `rovo:mcp`. There is deliberately **no countersign tool**: only people can sign.

1. A site admin turns them on: **admin.atlassian.com → Apps → Sites → *your site* → Connected apps → Countersign → turn on the tools**.
2. Add the MCP server `https://mcp.atlassian.com/forge/APP_UUID_HERE` to the client, and approve the OAuth consent.
3. Ask the client to work on CR-104. It calls `get-regulated-context` before editing, and its change raises the same obligations as in step 4.

If the client lists no tools, select **Disable tools** and then **Enable tools** once on the same admin screen. This is a known Atlassian issue with apps that are connected to both Jira and Confluence.

## Design decisions worth knowing

- **The AI never decides compliance.** Trace traversal, suspect propagation and the release gate are deterministic code (`src/engine.js`, with tests in `src/engine.test.js`). Rovo explains and drafts; people sign.
- **Agents are identified, not trusted.** Changes made through the agent tools record the agent and the person it acted for. Edits made directly in Jira are caught by a trigger.
- **Independence rule.** A person who changes a Class C item cannot countersign their own change. A different person must. Agent changes can be signed by the person who asked the agent, because they did not write the change.
- **Records are append-only.** Each Confluence export is a new page, and its hash is sealed into the audit chain.
- **Runs on Atlassian.** No external services and no egress: data stays in your site's Forge storage, Jira and Confluence.
