// Creates once, or verifies, the marked field the journeys use: a field of the app's type, a
// context limited to the fixture space, and the field on that space's Task screen. Each step
// first checks Jira and runs only when it is missing. Intent is journaled before every write;
// a write whose outcome wasn't recorded stops the next run for a read-only inspection instead of
// being sent again. The field is persistent, like the prepared spaces: never deleted here.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-field.mjs
import assert from 'node:assert/strict';
import { client, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { isMarker, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import {
  app,
  contextName,
  contexts,
  fieldName,
  markedFields,
  placeOnScreens,
  spaceKey,
  typeKey,
} from './support/field.mjs';
import { openJournal } from './support/journal.mjs';
import { holdSite } from './support/lease.mjs';

assert.equal(process.env.FIXED_TIMEZONE_PREPARE, '1', 'Explicit fixture preparation required');
const key = spaceKey();
const { state, save, step } = openJournal(`fixed-timezone-field-${key}`, { app, key });
const request = await tokenRequest();
const api = client(request);
const release = await holdSite(api, 'prepare field');

try {
  const project = await api(`/project/${key}`);
  assert.ok(
    isMarker(project?.description, markers.browserProject(app)) && project.style === 'classic',
    `Marked fixture space ${key} required; run forge-test prepare`,
  );
  const task = project.issueTypes.find((t) => t.name === 'Task' && !t.subtask);
  assert.ok(task, 'The fixture space has no Task work type');

  let [field, ...extra] = await markedFields(api);
  assert.equal(extra.length, 0, 'More than one marked field; inspect');
  if (!field) {
    await step('create field', () =>
      api('/field', 'POST', {
        name: fieldName(),
        description: `${fieldName()}. Synthetic data only.`,
        type: typeKey(),
      }),
    );
    [field] = await markedFields(api);
    assert.ok(field, 'Created field not found');
    console.log(`Field ${field.id} created`);
  }
  state.fieldId = field.id;
  save();

  let own = (await contexts(api, field.id)).find((c) => c.name === contextName());
  if (!own) {
    await step('create space context', () =>
      api(`/field/${field.id}/context`, 'POST', {
        name: contextName(),
        projectIds: [project.id],
        issueTypeIds: [],
      }),
    );
    own = (await contexts(api, field.id)).find((c) => c.name === contextName());
    assert.ok(own, 'Created context not found');
    console.log(`Context ${own.id} created for ${key}`);
  }
  state.contextId = String(own.id);
  save();

  const screenIds = await placeOnScreens(api, project, task, field.id, step);
  state.screenIds = screenIds;
  state.verified = new Date().toISOString();
  save();
  console.log(`Prepared: field ${field.id}, context ${own.id}, screens ${screenIds.join(', ')}`);
} finally {
  await release();
  await request.dispose();
}
