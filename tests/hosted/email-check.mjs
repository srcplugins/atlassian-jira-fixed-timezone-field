// The manual email check: one persistent marked work item in the fixture space, whose field value
// this script changes so that whoever watches the work item gets Jira's notification email and
// can confirm it shows the value in the context's zone. It creates the work item once (summary
// starting with the acceptance marker), sets the space context's zone to UTC+05:30, writes a new
// instant (now to the minute, or the ISO instant given) and prints the string the email should
// show. Intent is journaled before every write; it adds no watchers and changes no identity.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/email-check.mjs [2026-11-24T08:15:00Z]
import assert from 'node:assert/strict';
import { client, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, configurations, fixtureField, setZone, spaceKey } from './support/field.mjs';
import { openJournal } from './support/journal.mjs';
import { holdSite } from './support/lease.mjs';

assert.equal(process.env.FIXED_TIMEZONE_PREPARE, '1', 'Explicit fixture write required');
const offsetMinutes = 330;
const zone = 'UTC+05:30';
const minute = 60_000;
const instant = new Date(
  process.argv[2] ? Date.parse(process.argv[2]) : Math.floor(Date.now() / minute) * minute,
);
assert.ok(!Number.isNaN(instant.getTime()) && instant.getTime() % minute === 0, 'Whole minute');
// The wall clock at UTC+05:30, worked out by shifting the instant; ISO gives the parts.
const wall = new Date(instant.getTime() + offsetMinutes * minute).toISOString();
const expected = `${wall.slice(0, 10)} ${wall.slice(11, 16)} ${zone}`;
const value = instant.toISOString().replace('Z', '+0000');

const key = spaceKey();
const summary = markers.acceptance(app, 'email check');
const { state, save, step } = openJournal(`fixed-timezone-field-${key}-email-check`, { app, key });
const api = client(await tokenRequest());
const release = await holdSite(api, 'email check');
try {
  const field = await fixtureField(api);
  const project = field.project;
  if (!state.issueId) {
    // A journal without the work item: a search finds one an earlier journal recorded elsewhere.
    const found = await api('/search/jql', 'POST', {
      jql: `project = ${key} AND summary ~ "\\"${summary}\\""`,
      fields: ['summary'],
      maxResults: 10,
    });
    const marked = (found?.issues ?? []).filter((i) => i.fields.summary.startsWith(summary));
    assert.ok(marked.length <= 1, 'More than one email check work item; inspect');
    const task = project.issueTypes.find((t) => t.name === 'Task' && !t.subtask);
    // Jira answers the create with the new work item's ID and key, so search lag doesn't matter.
    const issue =
      marked[0] ??
      (await step('create email check work item', () =>
        api('/issue', 'POST', {
          fields: { project: { id: project.id }, issuetype: { id: task.id }, summary },
        }),
      ));
    state.issueId = issue.id;
    state.issueKey = issue.key;
    save();
  }
  const current = await api(`/issue/${state.issueId}?fields=summary,project`);
  assert.ok(
    current.fields.summary === summary && current.fields.project.key === key,
    'Email check work item changed; inspect',
  );

  // A journey may have left the context in another zone; it is set only then.
  const own = (await configurations(api, field.id)).get(field.contextId)?.configuration;
  if (JSON.stringify(own) !== JSON.stringify({ offsetMinutes }))
    await step(`set zone ${zone}`, () =>
      setZone(api, field.id, field.contextId, { offsetMinutes }),
    );
  await step(`set value ${value}`, () =>
    api(`/issue/${state.issueId}`, 'PUT', { fields: { [field.id]: value } }),
  );
  const after = await api(`/issue/${state.issueId}?fields=${field.id}&expand=renderedFields`);
  assert.equal(new Date(after.fields[field.id]).getTime(), instant.getTime(), 'Stored instant');
  assert.equal(after.renderedFields[field.id], expected, 'Rendered value');
  state.lastValue = value;
  state.verified = new Date().toISOString();
  save();
  console.log(`${state.issueKey}: the notification should show ${expected}`);
} finally {
  await release();
}
