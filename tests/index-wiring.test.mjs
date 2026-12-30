// The deployed entry point, src/index.ts, with the
// real @forge/resolver dispatch and the real @forge/api over a fake Forge runtime: the two
// globals the SDK itself reads (`__forge_runtime__` for getAppContext, `__forge_fetch__` for
// product requests). It pins what tests/boundary.test.mjs and tests/license.test.mjs cannot,
// because they inject `appContext` and the SDK double: that the manifest's handler exists, that
// the license the resolver checks is the one Forge reports, and that the Browse read goes out
// as the user and the configuration read as the app.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { licenseStates } from './support/license-states.mjs';
import { runtime } from './support/forge-entry.mjs';

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));

const licensedProduction = { environmentType: 'PRODUCTION', license: { active: true } };
const browse = { body: { permissions: { BROWSE_PROJECTS: { havePermission: true } } } };
const configured = (offsetMinutes) => ({
  body: {
    isLast: true,
    values: [{ id: '1', fieldContextId: '2', configuration: { offsetMinutes } }],
  },
});

// What Forge hands a resolver function for a bridge `invoke('zone')` from the field's editor.
const invocation = (payload) => ({
  call: { functionKey: 'zone', ...(payload === undefined ? {} : { payload }) },
  context: { extension: { fieldId: 'customfield_10500', issue: { id: '10042' } } },
});
const signedIn = { principal: { accountId: 'synthetic-user' } };

// The runtime exists before the module loads, as in Forge; getAppContext() outside it throws.
runtime(licensedProduction);
const entry = await import('../src/index.ts');

test("the manifest's function handler is the entry point's export", () => {
  const [fn] = manifest.modules.function;
  const [file, name] = fn.handler.split('.');
  assert.equal(file, 'index');
  assert.equal(typeof entry[name], 'function', `src/index.ts exports no ${name}`);
  assert.equal(manifest.modules['jira:customFieldType'][0].resolver.function, fn.key);
});

test('a licensed invocation reads Browse as the user, then the configuration as the app', async () => {
  const requests = runtime(licensedProduction, browse, configured(330));
  assert.deepEqual(await entry.handler(invocation(), signedIn), {
    ok: true,
    value: { offsetMinutes: 330 },
  });
  assert.deepEqual(requests, [
    {
      provider: 'user',
      remote: 'jira',
      path: '/rest/api/3/mypermissions?issueId=10042&permissions=BROWSE_PROJECTS',
      method: 'GET',
    },
    {
      provider: 'app',
      remote: 'jira',
      path: '/rest/api/3/app/field/customfield_10500/context/configuration?issueId=10042',
      method: 'GET',
    },
  ]);
});

test('the license checked is the one Forge reports for each invocation', async () => {
  for (const [state, app, allowed] of licenseStates) {
    const requests = runtime(structuredClone(app), browse, configured(60));
    const result = await entry.handler(invocation(), signedIn);
    if (allowed) assert.deepEqual(result, { ok: true, value: { offsetMinutes: 60 } }, state);
    else {
      assert.equal(result.ok, false, state);
      assert.match(result.error, /has no active subscription on this site/, state);
      assert.equal(requests.length, 0, `${state}: nothing is read without a license`);
    }
  }
});

test('nothing a client can send stands in for the license or the user', async () => {
  const unlicensed = { environmentType: 'PRODUCTION', license: { active: false } };
  // A license in the payload or in the front-end context is not Forge's.
  for (const request of [
    invocation({ license: { active: true }, environmentType: 'DEVELOPMENT' }),
    { ...invocation(), context: { ...invocation().context, license: { active: true } } },
  ]) {
    const requests = runtime(unlicensed, browse, configured(60));
    const result = await entry.handler(request, { ...signedIn, license: { active: true } });
    assert.equal(result.ok, false);
    assert.match(result.error, /has no active subscription on this site/);
    assert.equal(requests.length, 0);
  }
  // An accountId in the front-end context is not the signed-in user: Forge's principal is.
  const requests = runtime(licensedProduction, browse, configured(60));
  const anonymous = { ...invocation(), context: { ...invocation().context, accountId: 'forged' } };
  assert.deepEqual(await entry.handler(anonymous, {}), {
    ok: false,
    error: 'Open this field on a work item.',
  });
  assert.equal(requests.length, 0);
});

test("Forge's missing-consent error leaves the handler uncaught, so Forge can prompt", async () => {
  const requests = runtime(licensedProduction, {
    status: 401,
    proxyError: 'NEEDS_AUTHENTICATION_ERR',
  });
  await assert.rejects(entry.handler(invocation(), signedIn), { name: 'NEEDS_AUTHENTICATION_ERR' });
  assert.equal(requests.length, 1, 'not retried, and the app read is not made');
});

test('a path-shaped field or work item id never reaches a request', async () => {
  for (const extension of [
    { fieldId: 'customfield_10500/../../issue/10042', issue: { id: '10042' } },
    { fieldId: 'customfield_10500', issue: { id: '10042?expand=names' } },
    { fieldId: 'customfield_10500', project: { id: '11650&x=1' }, issueType: { id: '10001' } },
  ]) {
    const requests = runtime(licensedProduction, browse, configured(60));
    const result = await entry.handler(
      { call: { functionKey: 'zone' }, context: { extension } },
      signedIn,
    );
    assert.equal(result.ok, false, JSON.stringify(extension));
    assert.equal(requests.length, 0);
  }
});
