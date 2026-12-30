// Creates once, or verifies, the required-field fixture: a marked field scheme ("<space key>:
// <marker> field scheme"), cloned from the fixture space's own field scheme so every other field
// keeps its settings, in which the prepared field is required on the Task work type; and the
// space switched to it, after checking that no other space uses it. The site's shared default
// field scheme is only read (it is the clone's source) and never changed.
// Each step first checks Jira and runs only when it is missing; intent is journaled before every
// write and an unresolved write stops the next run for inspection. The journal keeps the space's
// original field scheme: FIXED_TIMEZONE_RESTORE=1 switches the space back to it, and the marked
// scheme stays, unused, for the next measurement. While the space uses the marked scheme, a Task
// can't be created without the field (through REST too), so the feature journeys need the
// restore first.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-required-field.mjs
//   FIXED_TIMEZONE_RESTORE=1 node tests/hosted/prepare-required-field.mjs
import assert from 'node:assert/strict';
import { client, siteLease, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { isMarker, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, fixtureField, spaceKey } from './support/field.mjs';
import {
  fieldParameters,
  fieldSchemeName,
  requiredOn,
  schemeNamed,
  schemeOfProject,
  schemeProjects,
  setRequired,
  useScheme,
} from './support/field-scheme.mjs';
import { openJournal } from './support/journal.mjs';

const restore = process.env.FIXED_TIMEZONE_RESTORE === '1';
assert.ok(
  process.env.FIXED_TIMEZONE_PREPARE === '1' || restore,
  'Explicit fixture preparation required',
);
const key = spaceKey();
const { state, save, step } = openJournal(`fixed-timezone-field-${key}-required-field`, {
  app,
  key,
});
const request = await tokenRequest();
const api = client(request);
const name = fieldSchemeName();
const description = `${markers.acceptance(app, 'field scheme fixture')}. Used by ${key} only. Synthetic data only.`;
const lease = siteLease(api, {
  holder: `${app} required field`,
  uses: [`app:${app}`, `jira:${key}`],
});
await lease.acquire();
try {
  const field = await fixtureField(api);
  const project = field.project;
  const task = project.issueTypes.find((t) => t.name === 'Task' && !t.subtask);
  assert.ok(task, 'No Task work type in the fixture space');
  const current = await schemeOfProject(api, project.id);

  if (restore) {
    assert.ok(state.originalSchemeId, 'No original field scheme in the journal');
    if (current !== state.originalSchemeId) {
      assert.equal(current, state.schemeId, 'The space uses an unexpected field scheme; inspect');
      await step('restore original field scheme', () =>
        useScheme(api, project.id, state.originalSchemeId),
      );
    }
    assert.equal(await schemeOfProject(api, project.id), state.originalSchemeId, 'Not restored');
    state.restored = new Date().toISOString();
    state.left = 'marked field scheme kept, unused';
    save();
    console.log(`${key} uses its original field scheme ${state.originalSchemeId} again`);
  } else {
    let scheme = await schemeNamed(api, name);
    if (!scheme) {
      assert.ok(!state.schemeId, 'The journal names a scheme Jira no longer has; inspect');
      state.originalSchemeId ??= current;
      save();
      await step('clone field scheme', () =>
        api(`/config/fieldschemes/${state.originalSchemeId}/clone`, 'POST', { name, description }),
      );
      scheme = await schemeNamed(api, name);
      assert.ok(scheme, 'Cloned field scheme not found');
    }
    assert.ok(
      isMarker(scheme.description, description) && !scheme.isDefault,
      'Field scheme marker differs',
    );
    state.schemeId = String(scheme.id);
    save();
    assert.ok(
      (await schemeProjects(api, state.schemeId)).every((id) => id === String(project.id)),
      'The marked field scheme is used by another space',
    );

    const parameters = await fieldParameters(api, state.schemeId, field.id);
    assert.ok(parameters, 'The marked field scheme lacks the prepared field');
    if (!requiredOn(parameters, task.id)) {
      await step('require field on Task', () =>
        setRequired(api, state.schemeId, field.id, task.id, true),
      );
      assert.ok(
        requiredOn(await fieldParameters(api, state.schemeId, field.id), task.id),
        'The field is not required on Task',
      );
    }

    if (current !== state.schemeId) {
      state.originalSchemeId ??= current;
      save();
      await step('switch space to marked field scheme', () =>
        useScheme(api, project.id, state.schemeId),
      );
      assert.equal(await schemeOfProject(api, project.id), state.schemeId, 'Switch not applied');
    }

    // What Create offers, read back: the field is required there.
    const meta = await api(`/issue/createmeta/${key}/issuetypes/${task.id}?maxResults=200`);
    const offered = (meta?.fields ?? meta?.values ?? []).find((f) => f.fieldId === field.id);
    assert.equal(offered?.required, true, 'Create does not require the field');
    state.verified = new Date().toISOString();
    save();
    console.log(
      `Prepared: ${key} uses field scheme ${state.schemeId} (from ${state.originalSchemeId}); ${field.id} required on Task`,
    );
  }
} finally {
  await lease.release();
  await request.dispose();
}
