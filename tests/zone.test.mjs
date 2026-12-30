// The zone rules, and the manifest's formatter expression evaluated on the same cases. Expected
// strings and instants are worked out by hand from the spec's acceptance scenarios.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { assertEnvelopeReader } from './support/contracts.mjs';
const { display, offsetOf, readZone, submission, wallClock, zoneChoices, zoneLabel, zoneOf } =
  await import('../src/zone.ts');

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const [fieldType] = manifest.modules['jira:customFieldType'];
const expression = fieldType.view.formatter.expression;

/**
 * The formatter evaluated as JavaScript: Jira's expression language shares this subset's syntax
 * (let, ternaries, ==, %, slice), with two differences emulated here: `typeof` names a record
 * "Map" and a list "List", and `==` tells -0 from 0 (in Jira, -570 % 15 == 0 is false). Jira's
 * own result is checked by the hosted journeys; this catches a formatter that drifts from
 * src/zone.ts.
 */
function formatter(value, configuration) {
  const jiraType = (x) =>
    x === null || x === undefined
      ? 'null'
      : Array.isArray(x)
        ? 'List'
        : typeof x === 'object'
          ? 'Map'
          : typeof x;
  const eq = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Object.is(a, b) : a == b);
  const statements = expression
    .replace(/typeof (\w+)/g, 'jiraType($1)')
    .replace(
      /(jiraType\(\w+\)|[\w.]+(?: % \d+)?) (==|!=) ("[^"]*"|\w+)/g,
      (_, a, op, b) => `${op === '!=' ? '!' : ''}eq(${a}, ${b})`,
    )
    .split(';')
    .map((part) => part.trim());
  const result = statements.pop();
  const run = new Function(
    'value',
    'configuration',
    'jiraType',
    'eq',
    `${statements.join(';\n')};\nreturn ${result};`,
  );
  const instant = Date.parse(value);
  const date = new Date(instant);
  const plusMinutes = (minutes) => new Date(instant + minutes * 60_000);
  // A missing configuration is null in Jira.
  return run(
    {
      plusMinutes,
      getTime: () => instant,
      getFullYear: () => date.getUTCFullYear(),
      toISOString: () => date.toISOString(),
    },
    configuration ?? null,
    jiraType,
    eq,
  );
}

const cases = [
  // [stored instant, configuration, shown]
  ['2026-11-20T14:00:00.000Z', null, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 0 }, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 330 }, '2026-11-20 19:30 UTC+05:30'],
  ['2026-11-20T23:30:00.000Z', {}, '2026-11-20 23:30 UTC'],
  ['2026-01-01T09:45:00.000Z', { offsetMinutes: -570 }, '2026-01-01 00:15 UTC-09:30'],
  ['2026-12-31T09:00:00.000Z', { offsetMinutes: 840 }, '2026-12-31 23:00 UTC+14:00'],
  ['2026-03-01T05:00:00.000Z', { offsetMinutes: -720 }, '2026-02-28 17:00 UTC-12:00'],
  ['2026-11-20T14:00:59.000Z', { offsetMinutes: 60 }, '2026-11-20 15:00 UTC+01:00'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 345 }, '2026-11-20 19:45 UTC+05:45'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: -45 }, '2026-11-20 13:15 UTC-00:45'],
  // Out of range or off the 15-minute grid: UTC, never blank.
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 855 }, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: -735 }, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 7 }, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: 7.5 }, '2026-11-20 14:00 UTC'],
  // Not a number, or not a record: UTC too (in Jira a type error would blank the field).
  ['2026-11-20T14:00:00.000Z', { offsetMinutes: '330' }, '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', 'x', '2026-11-20 14:00 UTC'],
  ['2026-11-20T14:00:00.000Z', [330], '2026-11-20 14:00 UTC'],
  // Named timezones: standard time in November, daylight time in July (or the reverse south).
  [
    '2026-11-20T14:00:00.000Z',
    { zone: 'America/New_York' },
    '2026-11-20 09:00 New York (UTC-05:00)',
  ],
  [
    '2026-07-20T14:00:00.000Z',
    { zone: 'America/New_York' },
    '2026-07-20 10:00 New York (UTC-04:00)',
  ],
  ['2026-11-20T14:00:00.000Z', { zone: 'Europe/London' }, '2026-11-20 14:00 London (UTC)'],
  ['2026-07-20T14:00:00.000Z', { zone: 'Europe/London' }, '2026-07-20 15:00 London (UTC+01:00)'],
  ['2026-11-20T14:00:00.000Z', { zone: 'Australia/Sydney' }, '2026-11-21 01:00 Sydney (UTC+11:00)'],
  ['2026-07-20T14:00:00.000Z', { zone: 'Australia/Sydney' }, '2026-07-21 00:00 Sydney (UTC+10:00)'],
  [
    '2026-07-20T14:00:00.000Z',
    { zone: 'Pacific/Auckland' },
    '2026-07-21 02:00 Auckland (UTC+12:00)',
  ],
  ['2026-11-20T14:00:00.000Z', { zone: 'Mars/Base' }, '2026-11-20 14:00 UTC'],
  [
    '2026-11-20T14:00:00.000Z',
    { zone: 'Mars/Base', offsetMinutes: 330 },
    '2026-11-20 19:30 UTC+05:30',
  ],
];

test('values show as the date and time in the zone, then its label', () => {
  for (const [value, configuration, shown] of cases) {
    assert.equal(display(value, zoneOf(configuration)), shown, JSON.stringify(configuration));
    assert.equal(
      formatter(value, configuration),
      shown,
      `formatter ${JSON.stringify(configuration)}`,
    );
  }
});

test('a malformed configuration is UTC', () => {
  for (const configuration of [
    undefined,
    null,
    'x',
    [],
    {},
    { offsetMinutes: '330' },
    { offsetMinutes: null },
  ])
    assert.equal(offsetOf(configuration), 0);
  assert.equal(offsetOf({ offsetMinutes: -570 }), -570);
});

test('labels and the offsets an administrator can choose', () => {
  assert.equal(zoneLabel(0), 'UTC');
  assert.equal(zoneLabel(330), 'UTC+05:30');
  assert.equal(zoneLabel(-570), 'UTC-09:30');
  const choices = zoneChoices().filter((zone) => typeof zone === 'number');
  // -12:00 to +14:00 in 15-minute steps: 26 hours, four steps each, both ends included.
  assert.equal(choices.length, 26 * 4 + 1);
  assert.deepEqual([choices[0], choices.at(-1)], [-720, 840]);
  assert.ok(choices.includes(0) && choices.includes(330) && choices.includes(-570));
});

test('the editor opens at the stored time in the zone, without seconds', () => {
  assert.deepEqual(wallClock('2026-11-20T14:00:59.000+0000', 0), {
    date: '2026-11-20',
    time: '14:00',
  });
  assert.deepEqual(wallClock('2026-11-20T23:30:00.000+0000', 330), {
    date: '2026-11-21',
    time: '05:00',
  });
  assert.deepEqual(wallClock('2026-01-01T09:45:00.000+0000', -570), {
    date: '2026-01-01',
    time: '00:15',
  });
  for (const empty of [undefined, null, ''])
    assert.deepEqual(wallClock(empty, 330), { date: '', time: '' });
  // A value the editor can't read is never shown as an empty field.
  for (const unreadable of ['not a date', 5, '2026-11-20T14:00:00', '0099-12-31T23:59:00Z'])
    assert.equal(wallClock(unreadable, 0), null, String(unreadable));
  assert.deepEqual(wallClock('9999-12-31T23:59:00Z', 0), { date: '9999-12-31', time: '23:59' });
  assert.equal(wallClock('9999-12-31T23:59:00Z', 60), null, 'the zone moves it past 9999');
});

test('an entered time is submitted with the zone offset, so Jira stores that instant', () => {
  for (const [date, time, offset, value, instant] of [
    ['2026-11-20', '14:00', 0, '2026-11-20T14:00:00+00:00', '2026-11-20T14:00:00.000Z'],
    ['2026-11-20', '23:30', 0, '2026-11-20T23:30:00+00:00', '2026-11-20T23:30:00.000Z'],
    ['2026-11-20', '19:30', 330, '2026-11-20T19:30:00+05:30', '2026-11-20T14:00:00.000Z'],
    ['2026-01-01', '00:15', -570, '2026-01-01T00:15:00-09:30', '2026-01-01T09:45:00.000Z'],
    ['2026-12-31', '23:00', 840, '2026-12-31T23:00:00+14:00', '2026-12-31T09:00:00.000Z'],
    ['2026-11-20', '14:00:00', 0, '2026-11-20T14:00:00+00:00', '2026-11-20T14:00:00.000Z'],
  ]) {
    assert.deepEqual(submission(date, time, offset), { value });
    assert.equal(new Date(Date.parse(value)).toISOString(), instant);
  }
  assert.deepEqual(submission('', '', 330), { value: null });
});

test('an incomplete or impossible entry is refused, not submitted', () => {
  for (const [date, time] of [
    ['2026-11-20', ''],
    ['', '14:00'],
  ])
    assert.deepEqual(submission(date, time, 0), {
      error: 'Enter both a date and a time, or clear both.',
    });
  for (const [date, time] of [
    ['2026-02-30', '14:00'],
    ['2026-13-01', '14:00'],
    ['20/11/2026', '14:00'],
    ['2026-11-20', '24:00'],
    ['2026-11-20', '14:60'],
    ['2026-11-20', '14:00:30'],
    ['2026-11-20', '2pm'],
  ])
    assert.deepEqual(
      submission(date, time, 0),
      { error: 'Enter a valid date and time.' },
      `${date} ${time}`,
    );
});

test('the editor reads only a valid zone from the resolver', () => {
  // The envelope rules on a zone-shaped reader; readZone answers the zone itself.
  assertEnvelopeReader(
    (response) => ({ offsetMinutes: readZone(response) }),
    { offsetMinutes: 330 },
    { offsetMinutes: 7 },
  );
  assert.equal(readZone({ ok: true, value: { offsetMinutes: 330 } }), 330);
  assert.equal(readZone({ ok: true, value: { zone: 'Europe/London' } }), 'Europe/London');
  for (const value of [
    { offsetMinutes: '330' },
    { offsetMinutes: 900 },
    { offsetMinutes: 0, extra: 1 },
    { zone: 'Mars/Base' },
    { zone: 'Europe/London', offsetMinutes: 0 },
    { zone: 60 },
  ])
    assert.throws(() => readZone({ ok: true, value }));
});
