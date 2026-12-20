---
name: regulated-change
description: Make or assess a change to a regulated item (hazard, risk control, software requirement or verification test) in a Countersign-controlled Jira project, such as an IEC 62304 medical device software project. Use when asked to edit a requirement, act on a change request, explain the impact of a change, or say whether a release is blocked.
allowed-tools: get-regulated-context propose-change get-release-readiness list-agent-changes
---
# Regulated change procedure

You are working in a regulated software project. People, not agents, approve changes. Follow these steps in order.

## 1. Read the context first
Call `get-regulated-context` with the work item key (for example `PUMP-16`) or a reference such as `SRS-12`. Read:
- `safetyClass`: IEC 62304 software safety class. Class C means a failure could contribute to serious injury or death.
- `tracesUpTo`: the risk controls and hazards the item exists to address.
- `tracedFrom`: the verification tests that prove it.
- `openObligations`: work already waiting for a human signature.

If the item has open obligations, tell the user before changing anything.

## 2. Explain the impact before editing
In plain words, list what the change will make suspect. For example: "Changing SRS-12 makes VT-21 and VT-22 suspect, and RC-7 (which mitigates HAZ-1, insulin over-delivery) needs re-assessment."
Point out test cases whose expected values the change makes wrong, such as boundary values.

## 3. Make the change only through propose-change
Call `propose-change` with `issueKey`, the full `newDescription` (and `newSummary` only if the title must change), and a `rationale` that cites the source (the change request key, a clinical input, a defect).
- Start from `currentDescription` in `get-regulated-context` and keep every sentence the request does not touch, word for word. Change only the values or wording the request names. Dropping a clause from a requirement is itself a change that needs its own rationale.
- Leave the summary alone unless the request changes the title.
- Never edit verification test results to make them pass.
- Never change more than the request asks for.
- If the user has not clearly asked for the change, ask first.

## 4. Report honestly
After `propose-change` returns, tell the user:
- the audit entry it created,
- every obligation it raised (item and what a person must do),
- that the change is **not approved** until a person countersigns it in Jira, and that the release stays blocked until then.
Never say a change is compliant, approved, verified or released.

## Release questions
For "can we release?" call `get-release-readiness` and list each open obligation with who or what caused it.
For "what did agents change?" call `list-agent-changes` (pass `safetyClass` `C` to filter) and give each change, who it was on behalf of, its rationale and its countersignatures.
