// Resolver behaviour a mutation pass found unpinned in tests/boundary.test.mjs: the Browse check failing closed on answers that aren't
// exactly `havePermission: true`, unexpected (non-user) errors never reaching the person, and
// which years the editor's submission accepts.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sdkWithApp } from './support/app-sdk.mjs';
const { registerResolvers: register } = await import('../src/resolvers.ts');
const { submission } = await import('../src/zone.ts');

const development = { environmentType: 'DEVELOPMENT' };
const context = {
  accountId: 'synthetic-user',
  extension: { fieldId: 'customfield_10500', issue: { id: '10042' } },
};
const configured = {
  body: { isLast: true, values: [{ id: '1', configuration: { offsetMinutes: 330 } }] },
};
const fallback = 'Request could not be completed. Refresh and check your Jira access.';

test('only an exact havePermission: true for Browse lets the app read', async () => {
  for (const permissions of [
    { BROWSE_PROJECTS: { havePermission: 'true' } },
    { BROWSE_PROJECTS: { havePermission: 1 } },
    { BROWSE_PROJECTS: { havePermission: null } },
    { BROWSE_PROJECTS: {} },
    { BROWSE_PROJECTS: true },
    { BROWSE_PROJECTS: [{ havePermission: true }] },
    // Another permission granted is not Browse.
    { EDIT_ISSUES: { havePermission: true } },
    { ADMINISTER: { havePermission: true }, BROWSE_PROJECTS: { havePermission: false } },
    { browse_projects: { havePermission: true } },
  ]) {
    const sdk = sdkWithApp({ body: { permissions } }, configured);
    const result = await register({ ...sdk, appContext: () => development }).zone({ context });
    assert.deepEqual(
      result,
      { ok: false, error: "You don't have permission to browse this work item." },
      JSON.stringify(permissions),
    );
    assert.deepEqual(
      sdk.calls.map(({ actor }) => actor),
      ['asUser'],
      'the app read is not made',
    );
  }
});

test('a Browse answer that is not a permissions record is unreadable, and the app reads nothing', async () => {
  for (const body of [null, [], 'ok', {}, { permissions: null }, { permissions: [] }]) {
    const sdk = sdkWithApp({ body }, configured);
    const result = await register({ ...sdk, appContext: () => development }).zone({ context });
    assert.deepEqual(result, { ok: false, error: 'Jira returned unreadable data.' });
    assert.equal(sdk.calls.length, 1);
  }
});

test('an unexpected failure gives the fixed message, never its own text', async () => {
  // Forge's app context failing, and the SDK's route refusing, are not user errors.
  const sdk = sdkWithApp();
  const broken = register({
    ...sdk,
    appContext: () => {
      throw Error('PRIVATE runtime detail');
    },
  });
  assert.deepEqual(await broken.zone({ context }), { ok: false, error: fallback });
  assert.equal(sdk.calls.length, 0);

  const routed = sdkWithApp();
  const refusing = register({
    ...routed,
    route: () => {
      throw Error('PRIVATE route detail');
    },
    appContext: () => development,
  });
  assert.deepEqual(await refusing.zone({ context }), { ok: false, error: fallback });
  assert.equal(routed.calls.length, 0);
});

test('the years the editor submits are 0100 to 9999 (current behaviour; the spec is silent)', () => {
  assert.deepEqual(submission('0100-01-01', '00:00', 0), { value: '0100-01-01T00:00:00+00:00' });
  assert.deepEqual(submission('9999-12-31', '23:59', 840), { value: '9999-12-31T23:59:00+14:00' });
  for (const date of ['0000-01-01', '0099-12-31', '10000-01-01', '+010000-01-01', '-000001-01-01'])
    assert.deepEqual(submission(date, '12:00', 0), { error: 'Enter a valid date and time.' }, date);
});
