# Countersign privacy policy

Last updated: 21 December 2026

Countersign is an Atlassian Forge app that runs entirely on Atlassian's platform ("Runs on Atlassian"). It sends no data outside your Atlassian site, and the developer cannot see your data.

## What Countersign stores

All of it is kept in your site's Forge app storage, in your Jira, or in your Confluence:

- **Audit trail**: for each change, countersignature, release-gate decision and Confluence export, it keeps the Jira work item key, its summary, the time, the Atlassian account ID and display name of the person (or the AI agent and the person it acted for), the meaning and reason of a signature, and SHA-256 hashes of the content.
- **Open obligations and content baselines** for regulated work items.
- **Settings**: the controlled project key and whether the release gate is installed.
- **Pages you export** to your Confluence site, in the "Countersign quality records" space.

The audit trail is a compliance record, so entries are append-only and are not edited after they are written.

## What Countersign does not do

- It makes no calls to services outside Atlassian, uses no analytics or tracking, and does not sell or share data.
- It does not use your data to train AI models. Rovo features run on Atlassian's platform under your site's Rovo settings.

## Retention and deletion

Data stays in your site for as long as the app is installed. When an admin uninstalls Countersign, Atlassian's platform deletes its Forge storage, under Atlassian's Forge data-retention rules. Jira changes and Confluence pages stay in your site until you delete them. Use **Setup → Reload sample and reset Countersign** to clear Countersign's obligations and start a new audit trail.

## Contact

For questions or requests, open an issue at https://github.com/InvisibleOS/countersign/issues.
