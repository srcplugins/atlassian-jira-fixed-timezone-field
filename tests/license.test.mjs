import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { licenseStates } from './support/license-states.mjs';
import { sdkWithApp } from './support/app-sdk.mjs';
const { registerResolvers } = await import('../src/resolvers.ts');

const context = {
  accountId: 'synthetic-user',
  extension: { fieldId: 'customfield_10500', issue: { id: '10042' } },
};
const refusal = /has no active subscription on this site\. A site administrator can subscribe/;

// The editor's one entry point checks the license before it reads anything. Viewing runs no app
// code (the formatter), so it isn't license-gated.
test('the zone resolver runs only for a licensed installation', async () => {
  for (const [state, app, allowed] of licenseStates) {
    const sdk = sdkWithApp(
      { body: { permissions: { BROWSE_PROJECTS: { havePermission: true } } } },
      { body: { isLast: true, values: [{ configuration: { offsetMinutes: 60 } }] } },
    );
    const result = await registerResolvers({ ...sdk, appContext: () => structuredClone(app) }).zone(
      { context, payload: {} },
    );
    if (allowed) assert.deepEqual(result, { ok: true, value: { offsetMinutes: 60 } }, state);
    else {
      assert.equal(result.ok, false, state);
      assert.match(result.error, refusal, state);
      assert.equal(sdk.calls.length, 0, state);
    }
  }
});
