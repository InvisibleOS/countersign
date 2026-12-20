// Thin wrapper over the Jira REST API.
// `who` is 'user' (act with the signed-in user's permissions, used from UI resolvers and
// Rovo actions) or 'app' (act as the app, used from triggers and the workflow validator,
// where there is no interactive user).
const api = require('@forge/api');
const { route } = api;

async function call(who, r, method = 'GET', body) {
  const client = who === 'app' ? api.asApp() : api.asUser();
  const res = await client.requestJira(r, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Jira ${method} ${r.value || ''} failed: ${res.status} ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

const FIELDS = ['summary', 'description', 'issuetype', 'labels', 'issuelinks', 'status', 'project', 'updated'];

// All issues in a project (paginated with the enhanced JQL search API).
async function projectIssues(who, projectKey) {
  const issues = [];
  let nextPageToken;
  do {
    const page = await call(who, route`/rest/api/3/search/jql`, 'POST', {
      jql: `project = "${projectKey.replace(/"/g, '')}" ORDER BY key ASC`,
      fields: FIELDS,
      maxResults: 100,
      nextPageToken,
    });
    issues.push(...(page.issues || []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return issues;
}

const getIssue = (who, key) => call(who, route`/rest/api/3/issue/${key}?fields=${FIELDS.join(',')}`);
const updateIssue = (who, key, fields) => call(who, route`/rest/api/3/issue/${key}`, 'PUT', { fields });
const getUser = (who, accountId) => call(who, route`/rest/api/3/user?accountId=${accountId}`);
const myself = () => call('user', route`/rest/api/3/myself`);

// Can the signed-in user edit this issue? (Authorization check before a countersignature.)
async function canEdit(key) {
  const r = await call('user', route`/rest/api/3/mypermissions?issueKey=${key}&permissions=EDIT_ISSUES`);
  return !!r?.permissions?.EDIT_ISSUES?.havePermission;
}

module.exports = { call, route, projectIssues, getIssue, updateIssue, getUser, myself, canEdit };
