// The manifest's formatter under a strict model of
// Jira expressions (tests/support/jira-expression.mjs), on configurations Jira can hold but the
// app never writes. tests/zone.test.mjs runs the expression as JavaScript, where `"330" >= -720`
// and `null < 0` quietly coerce; in Jira they fail the expression and the field shows blank
// (spec, Modules). Here they throw, so removing either `typeof raw == "number"` guard fails.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { formatStrictly, identifiers, inlinedSize } from './support/jira-expression.mjs';
const { display, zoneOf } = await import('../src/zone.ts');

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const expression = manifest.modules['jira:customFieldType'][0].view.formatter.expression;
const value = '2026-11-20T14:00:00.000Z';
const utc = '2026-11-20 14:00 UTC';

test('the strict model has the Jira rules the spec records', () => {
  const run = (source, configuration) => formatStrictly(source, value, configuration);
  assert.throws(() => run('"330" >= -720'), /Comparison/); // measured: fails the expression
  assert.equal(run('-570 % 15 == 0'), false); // measured: -0 is not 0
  assert.equal(run('570 % 15 == 0'), true);
  assert.equal(run('typeof configuration', {}), 'Map');
  assert.equal(run('typeof configuration', [1]), 'List');
  assert.equal(run('typeof configuration'), 'null');
  assert.equal(run('value.plusMinutes(330).toISOString()'), '2026-11-20T19:30:00.000Z');
  // Measured: list literals and indexing, an index out of range is null, indexOf is -1 when
  // missing, new Date of ISO text, getTime in epoch milliseconds, and -3 % 7 is -3.
  assert.equal(run('[1, 2, 3][1]'), 2);
  assert.equal(run('[1, 2, 3][3]'), null);
  assert.equal(run('["a", "b"].indexOf("b")'), 1);
  assert.equal(run('["a", "b"].indexOf("c")'), -1);
  assert.equal(run('new Date("2026-03-08T07:00:00Z").getTime()'), Date.UTC(2026, 2, 8, 7));
  assert.equal(run('value.getTime()'), Date.parse(value));
  assert.equal(run('-3 % 7'), -3);
  // Measured: getFullYear is the year in the viewer's timezone.
  const newYear = '2026-12-31T23:30:00.000Z';
  assert.equal(formatStrictly('value.getFullYear()', newYear, null, 0), 2026);
  assert.equal(formatStrictly('value.getFullYear()', newYear, null, 60), 2027);
});

test('the formatter mentions only its inputs: `app` would make Jira drop the field type', () => {
  const locals = [...expression.matchAll(/let (\w+) =/g)].map((m) => m[1]);
  const foreign = identifiers(expression).filter(
    (name) =>
      ![...locals, 'let', 'typeof', 'null', 'value', 'configuration'].includes(name) &&
      ![
        'offsetMinutes',
        'zone',
        'plusMinutes',
        'toISOString',
        'getTime',
        'getFullYear',
        'slice',
      ].includes(name),
  );
  assert.deepEqual(foreign, []);
});

// Measured on development: on the work item view Jira substitutes each `let` wherever it is used.
// Formatters of 2,063 to 5,996 nodes that way opened; ones of 167,233 nodes and more made Jira's
// issue service time out, so no work item in a context of the field opened, though Jira's
// expression API evaluated them in 260 steps.
test('the formatter stays small with every let substituted where it is used', () => {
  assert.ok(inlinedSize(expression) <= 10_000, `${inlinedSize(expression)} nodes`);
});

// Everything a context's configuration could hold that isn't one of the 105 offsets or a named
// timezone the app offers.
const hostile = [
  undefined,
  null,
  'x',
  '',
  0,
  330,
  true,
  [],
  [330],
  [{ offsetMinutes: 330 }],
  {},
  { offsetMinutes: null },
  { offsetMinutes: '330' },
  { offsetMinutes: '' },
  { offsetMinutes: true },
  { offsetMinutes: false },
  { offsetMinutes: [330] },
  { offsetMinutes: { value: 330 } },
  { offsetMinutes: 329.5 },
  { offsetMinutes: 7.5 },
  { offsetMinutes: 15.000001 },
  { offsetMinutes: 1e2 },
  { offsetMinutes: 1e3 },
  { offsetMinutes: -1e3 },
  { offsetMinutes: 1e300 },
  { offsetMinutes: -1e300 },
  { offsetMinutes: -735 },
  { offsetMinutes: 855 },
  { offsetMinutes: 7 },
  { offsetMinutes: -7 },
  { offsetMinutes: -569 },
  { OffsetMinutes: 330 },
  { offsetminutes: 330 },
  { offset: 330 },
  { zone: 'Mars/Base' },
  { zone: '' },
  { zone: 'europe/london' },
  { zone: ' Europe/London' },
  { zone: 5 },
  { zone: null },
  { zone: true },
  { zone: ['Europe/London'] },
  { zone: { id: 'Europe/London' } },
  { Zone: 'Europe/London' },
  { zone: 'Mars/Base', offsetMinutes: '330' },
];

test('a configuration that is not an allowed offset or named timezone shows UTC, and never fails the expression', () => {
  for (const configuration of hostile) {
    const name = JSON.stringify(configuration) ?? 'undefined';
    assert.equal(zoneOf(configuration), 0, name);
    assert.doesNotThrow(() => formatStrictly(expression, value, configuration), name);
    assert.equal(formatStrictly(expression, value, configuration), utc, name);
  }
});

test('the formatter and src/zone.ts agree on configurations with extra or odd-but-valid content', () => {
  for (const [configuration, shown] of [
    [{ offsetMinutes: -0 }, utc],
    [{ offsetMinutes: 0.0 }, utc],
    [{ offsetMinutes: 330.0 }, '2026-11-20 19:30 UTC+05:30'],
    [{ offsetMinutes: 330, label: 'IST' }, '2026-11-20 19:30 UTC+05:30'],
    [{ offsetMinutes: -570, offsetminutes: 60 }, '2026-11-20 04:30 UTC-09:30'],
    [{ offsetMinutes: 3.3e2 }, '2026-11-20 19:30 UTC+05:30'],
  ]) {
    const name = JSON.stringify(configuration);
    assert.equal(display(value, zoneOf(configuration)), shown, name);
    assert.equal(formatStrictly(expression, value, configuration), shown, name);
  }
});
