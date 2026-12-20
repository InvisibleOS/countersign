# Countersign

AI agents for regulated software teams, with a person countersigning every change.

Countersign is an Atlassian Forge app for Jira and Confluence, built for Codegeist 2026 (Apps for Specialized Industries). It traces each requirement change, including changes made by Rovo or external AI agents, through hazards, risk controls and verification tests (IEC 62304 / ISO 14971). It marks affected items as suspect and blocks the release in Jira's workflow until people countersign. Every step goes into a hash-chained audit trail and can be exported to Confluence.

- **Try it**: [JUDGES.md](JUDGES.md) (10 minutes, one-click sample data)
- **Privacy**: [PRIVACY.md](PRIVACY.md)
- **Engine and tests**: `src/engine.js`, `node src/engine.test.js`

Forge modules: Jira issue panel and issue context, a Jira global page, an issue-updated trigger, a workflow validator, Rovo agent, skill and actions, and `rovo:mcp` tools.
