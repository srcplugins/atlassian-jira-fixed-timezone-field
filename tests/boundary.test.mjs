// The real zone resolver over the SDK double: the invoking user's Browse check comes first, then
// the app's own read of the field context's configuration, and only the offset comes back.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forgeContract } from './support/forge-contract.mjs';
import { sdkWithApp } from './support/app-sdk.mjs';
import { assertResolversCalled } from './support/contracts.mjs';
const { registerResolvers: register } = await import('../src/resolvers.ts');
// A development installation without a license object; tests/license.test.mjs covers every state.
const development = { environmentType: 'DEVELOPMENT' };

const zone = (sdk, request) => register({ ...sdk, appContext: () => development }).zone(request);

const fieldId = 'customfield_10500';
const onWorkItem = {
  accountId: 'synthetic-user',
  extension: {
    fieldId,
    issue: { id: '10042', key: 'TZ-1', typeId: '10001' },
    project: { id: '11650', key: 'TZ' },
  },
};
const onCreate = {
  accountId: 'synthetic-user',
  extension: { fieldId, project: { id: '11650', key: 'TZ' }, issueType: { id: '10001' } },
};
const browse = (havePermission) => ({
  expect: { path: /^\/rest\/api\/3\/mypermissions\?/ },
  body: { permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission } } },
});
const configured = (configuration) => ({
  expect: { path: /^\/rest\/api\/3\/app\/field\// },
  body: {
    isLast: true,
    values: [{ id: '1', fieldContextId: '2', ...(configuration ? { configuration } : {}) }],
  },
});
const headers = { Accept: 'application/json' };

test('on a work item: Browse as the user, then the configuration as the app', async () => {
  const sdk = sdkWithApp(browse(true), configured({ offsetMinutes: 330 }));
  assert.deepEqual(await zone(sdk, { context: onWorkItem, payload: {} }), {
    ok: true,
    value: { offsetMinutes: 330 },
  });
  assert.deepEqual(sdk.calls, [
    {
      actor: 'asUser',
      path: '/rest/api/3/mypermissions?issueId=10042&permissions=BROWSE_PROJECTS',
      method: 'GET',
      headers,
    },
    {
      actor: 'asApp',
      path: '/rest/api/3/app/field/customfield_10500/context/configuration?issueId=10042',
      method: 'GET',
      headers,
    },
  ]);
  sdk.assertDrained();
});

test('on Create: the space and work type select the context', async () => {
  for (const context of [
    onCreate,
    { ...onCreate, extension: { fieldId, project: { id: 11650 }, issue: { typeId: '10001' } } },
  ]) {
    const sdk = sdkWithApp(browse(true), configured({ offsetMinutes: -570 }));
    assert.deepEqual(await zone(sdk, { context }), { ok: true, value: { offsetMinutes: -570 } });
    assert.deepEqual(
      sdk.calls.map(({ actor, path }) => [actor, path]),
      [
        ['asUser', '/rest/api/3/mypermissions?projectId=11650&permissions=BROWSE_PROJECTS'],
        [
          'asApp',
          '/rest/api/3/app/field/customfield_10500/context/configuration?projectKeyOrId=11650&issueTypeId=10001',
        ],
      ],
    );
  }
});

test('no context, no configuration or a malformed one is UTC', async () => {
  for (const response of [
    { body: { isLast: true, values: [] } },
    configured(null),
    configured({ offsetMinutes: 900 }),
    configured({ offsetMinutes: '330' }),
    configured('UTC+5'),
    configured({ zone: 'Mars/Base' }),
    configured({ zone: 'europe/london' }),
  ]) {
    const sdk = sdkWithApp(browse(true), response);
    assert.deepEqual(await zone(sdk, { context: onWorkItem }), {
      ok: true,
      value: { offsetMinutes: 0 },
    });
  }
});

test('a named timezone is answered by its name, ahead of any offset beside it', async () => {
  for (const configuration of [
    { zone: 'Europe/London' },
    { zone: 'Europe/London', offsetMinutes: 330 },
  ]) {
    const sdk = sdkWithApp(browse(true), configured(configuration));
    assert.deepEqual(await zone(sdk, { context: onWorkItem }), {
      ok: true,
      value: { zone: 'Europe/London' },
    });
  }
  const unknown = sdkWithApp(browse(true), configured({ zone: 'Mars/Base', offsetMinutes: -570 }));
  assert.deepEqual(await zone(unknown, { context: onWorkItem }), {
    ok: true,
    value: { offsetMinutes: -570 },
  });
});

test('a user who cannot browse the work item gets no zone, and the app reads nothing', async () => {
  for (const denied of [browse(false), { body: { permissions: {} } }]) {
    const sdk = sdkWithApp(denied);
    const result = await zone(sdk, { context: onWorkItem });
    assert.deepEqual(result, {
      ok: false,
      error: "You don't have permission to browse this work item.",
    });
    assert.deepEqual(
      sdk.calls.map(({ actor }) => actor),
      ['asUser'],
    );
    sdk.assertDrained();
  }
});

test('context and payload are checked before any request', async () => {
  const withExtension = (extension) => ({ ...onWorkItem, extension });
  for (const request of [
    null,
    {},
    { context: { extension: onWorkItem.extension } },
    { context: { ...onWorkItem, accountId: ' ' } },
    { context: withExtension({ ...onWorkItem.extension, fieldId: 'summary' }) },
    { context: withExtension({ ...onWorkItem.extension, fieldId: 'customfield_1/../2' }) },
    { context: withExtension({ fieldId, issue: { id: '10042/../1' } }) },
    { context: withExtension({ fieldId, project: { id: '11650' } }) },
    { context: withExtension({ fieldId }) },
    { context: onWorkItem, payload: { issueId: '1' } },
    { context: onWorkItem, payload: null },
  ]) {
    const sdk = sdkWithApp();
    assert.equal((await zone(sdk, request)).ok, false, JSON.stringify(request));
    assert.equal(sdk.calls.length, 0);
  }
});

test('refusals and unreadable answers fail at once; outages are read three times', async () => {
  for (const [responses, calls] of [
    [[{ status: 403 }], 1],
    [[{ status: 503 }, { status: 503 }, { status: 503 }], 3],
    [[{ invalidJson: true }], 1],
    [[Error('PRIVATE'), Error('PRIVATE'), Error('PRIVATE')], 3],
    [[browse(true), { status: 403 }], 2],
    [[browse(true), { status: 404 }], 2],
    [[browse(true), { body: { values: [] } }], 2],
    [[browse(true), { body: { isLast: false, values: [] } }], 2],
    [[browse(true), { body: { isLast: true, values: [{}, {}] } }], 2],
    [[browse(true), { body: { isLast: true, values: ['x'] } }], 2],
    [[browse(true), { status: 500 }, { status: 500 }, { status: 500 }], 4],
  ]) {
    const sdk = sdkWithApp(...responses);
    const result = await zone(sdk, { context: onWorkItem });
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.error, /PRIVATE/);
    assert.equal(sdk.calls.length, calls);
    sdk.assertDrained();
  }
});

test('Jira hiding the work item or space (404 to the Browse check) is the browse message', async () => {
  const sdk = sdkWithApp({ status: 404 });
  assert.deepEqual(await zone(sdk, { context: onWorkItem }), {
    ok: false,
    error: "You don't have permission to browse this work item.",
  });
  assert.equal(sdk.calls.length, 1, 'no app read');
  sdk.assertDrained();
});

/** The zone call with console.error captured: its result and the lines it logged. */
async function logging(sdk) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    return { result: await zone(sdk, { context: onWorkItem }), logged };
  } finally {
    console.error = original;
  }
}

test('a rate limit (429) on either read is logged once, says Jira is busy, and is not tried again', async () => {
  // The two reads draw on the app's shared hourly quota (measured: both answer the
  // global-app-quota policy), which resets only on the hour, so trying again can't help.
  for (const responses of [[{ status: 429 }], [browse(true), { status: 429 }]]) {
    const sdk = sdkWithApp(...responses);
    const { result, logged } = await logging(sdk);
    assert.deepEqual(result, {
      ok: false,
      error: "Jira is busy, so the field's timezone can't be loaded now. Try again later.",
    });
    assert.deepEqual(logged, ['{"event":"resolver_failed","category":"unexpected"}']);
    assert.equal(sdk.calls.length, responses.length);
    sdk.assertDrained();
  }
});

test("a refusal of the app's own read is logged, and every refusal reads the same", async () => {
  const shown = new Set();
  for (const status of [401, 403, 404]) {
    const sdk = sdkWithApp(browse(true), { status });
    const logged = [];
    const original = console.error;
    console.error = (...args) => logged.push(args.join(' '));
    try {
      const result = await zone(sdk, { context: onWorkItem });
      assert.equal(result.ok, false);
      if (!result.ok) shown.add(result.error);
    } finally {
      console.error = original;
    }
    assert.deepEqual(
      logged,
      ['{"event":"resolver_failed","category":"unexpected"}'],
      `HTTP ${status}`,
    );
  }
  assert.equal(shown.size, 1, [...shown].join(' | '));
  assert.doesNotMatch([...shown][0], /HTTP/);
});

test('the editor calls every registered resolver', () => {
  const handlers = register({ ...forgeContract(), appContext: () => development });
  assert.deepEqual(Object.keys(handlers), ['zone']);
  assertResolversCalled(Object.keys(handlers), [
    readFileSync(new URL('../src/field-edit.tsx', import.meta.url), 'utf8'),
  ]);
});
