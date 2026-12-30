// Every offset an administrator can choose (the named timezones are in tests/zone-dst.test.mjs), not a
// sample: the display string, the manifest formatter (strictly evaluated), the editor's opening
// wall clock, and the round trip through the editor's submission. Expected values come from two
// oracles that share no code with src/zone.ts: the label table below is written label-first
// (sign, hours, minutes -> minutes), the reverse of the code's minutes -> label; and the wall
// clock comes from Intl.DateTimeFormat with an offset timezone. A hand-derived sample pins both.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { formatStrictly } from './support/jira-expression.mjs';
const { display, offsetOf, submission, wallClock, zoneChoices, zoneLabel } =
  await import('../src/zone.ts');
const offsetChoices = () => zoneChoices().filter((zone) => typeof zone === 'number');

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const expression = manifest.modules['jira:customFieldType'][0].view.formatter.expression;

// UTC-12:00 to UTC+14:00 in 15-minute steps (spec, Behavior and limits), written as labels.
const zones = [];
for (const sign of ['-', '+'])
  for (let hours = 0; hours <= 14; hours++)
    for (const minutes of ['00', '15', '30', '45']) {
      const size = hours * 60 + Number(minutes);
      if (size === 0 && sign === '-') continue; // UTC once
      if (sign === '-' ? size > 12 * 60 : size > 14 * 60) continue;
      const id = `${sign}${String(hours).padStart(2, '0')}:${minutes}`;
      zones.push({
        id,
        offset: sign === '-' ? -size : size,
        label: size === 0 ? 'UTC' : `UTC${id}`,
      });
    }
zones.sort((a, b) => a.offset - b.offset);

/** The wall clock of an instant in an offset zone, from Intl (independent of the code). */
function intlWallClock(ms, id) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: id,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

const instants = [
  '2026-11-20T14:00:00.000Z',
  '2026-01-01T00:00:00.000Z', // year boundary
  '2026-12-31T23:45:00.000Z',
  '2028-02-29T23:59:59.999Z', // leap day, with seconds and milliseconds
  '2027-02-28T12:07:31.000Z',
  '2026-03-29T01:30:00.000Z', // a European DST night: fixed offsets ignore it
];

test('there are 105 offsets, and the administrator is offered exactly those', () => {
  assert.equal(zones.length, 105);
  assert.deepEqual(
    offsetChoices(),
    zones.map((z) => z.offset),
  );
  assert.deepEqual([zones[0].label, zones.at(-1).label], ['UTC-12:00', 'UTC+14:00']);
  assert.equal(new Set(zones.map((z) => z.label)).size, 105, 'every label is distinct');
  for (const { offset, label } of zones) {
    assert.equal(zoneLabel(offset), label);
    assert.equal(offsetOf({ offsetMinutes: offset }), offset);
  }
});

test('for every zone the display, the formatter and Intl agree on the wall clock', () => {
  for (const { id, offset, label } of zones)
    for (const value of instants) {
      const clock = intlWallClock(Date.parse(value), id);
      const shown = `${clock.date} ${clock.time} ${label}`;
      assert.equal(display(value, offset), shown, `display ${id} ${value}`);
      assert.equal(
        formatStrictly(expression, value, { offsetMinutes: offset }),
        shown,
        `formatter ${id} ${value}`,
      );
      assert.deepEqual(wallClock(value, offset), clock, `editor opens ${id} ${value}`);
    }
});

test('for every zone, a value opened in the editor and submitted unchanged is the same minute', () => {
  const minute = 60_000;
  for (const { id, offset } of zones)
    for (const value of instants) {
      const instant = Date.parse(value);
      // Jira's REST form of the same instant (UTC, offset without a colon).
      const jiraForm = value.replace('Z', '+0000');
      const { date, time } = wallClock(jiraForm, offset);
      const result = submission(date, time, offset);
      // The form view.submit accepts (spec, Verified APIs): YYYY-MM-DDTHH:mm:00±HH:MM.
      assert.deepEqual(result, { value: `${date}T${time}:00${id}` }, `${id} ${value}`);
      assert.equal(
        Date.parse(result.value),
        Math.floor(instant / minute) * minute,
        `round trip ${id} ${value}`,
      );
    }
});

test('hand-derived strings for offsets the other tests never use', () => {
  for (const [value, offset, shown] of [
    ['2026-11-20T14:00:00.000Z', 600, '2026-11-21 00:00 UTC+10:00'], // two-digit hour, midnight
    ['2026-11-20T14:00:00.000Z', -630, '2026-11-20 03:30 UTC-10:30'],
    ['2026-11-20T14:00:00.000Z', 765, '2026-11-21 02:45 UTC+12:45'],
    ['2026-11-20T14:00:00.000Z', -705, '2026-11-20 02:15 UTC-11:45'],
    ['2026-11-20T14:00:00.000Z', 15, '2026-11-20 14:15 UTC+00:15'],
    ['2026-11-20T14:00:00.000Z', -15, '2026-11-20 13:45 UTC-00:15'],
    ['2026-01-01T00:10:00.000Z', -60, '2025-12-31 23:10 UTC-01:00'], // back across the year
    ['2028-02-29T20:00:00.000Z', 345, '2028-03-01 01:45 UTC+05:45'], // off a leap day
    ['2027-02-28T20:00:00.000Z', 345, '2027-03-01 01:45 UTC+05:45'],
  ]) {
    assert.equal(display(value, offset), shown);
    assert.equal(formatStrictly(expression, value, { offsetMinutes: offset }), shown);
  }
});

test('one minute or one step outside the 105 zones is UTC', () => {
  const allowed = new Set(zones.map((z) => z.offset));
  for (let offset = -800; offset <= 900; offset++) {
    if (allowed.has(offset)) continue;
    assert.equal(offsetOf({ offsetMinutes: offset }), 0, String(offset));
    assert.equal(
      formatStrictly(expression, '2026-11-20T14:00:00.000Z', { offsetMinutes: offset }),
      '2026-11-20 14:00 UTC',
      String(offset),
    );
  }
});

test("the editor reads Jira's date-time whatever zone Jira wrote it in", () => {
  // Jira's REST form has no colon in the offset and uses the reading account's profile zone.
  for (const value of [
    '2026-11-20T14:00:00.000+0000',
    '2026-11-20T09:00:00.000-0500', // America/New_York, the test accounts' profile zone
    '2026-11-20T19:30:00.000+0530',
    '2026-11-21T04:00:00.000+1400',
    '2026-11-20T14:00:00.000Z',
    '2026-11-20T14:00:00Z',
    '2026-11-20T19:30:00+05:30', // what the editor itself submits
  ])
    assert.deepEqual(wallClock(value, 330), { date: '2026-11-20', time: '19:30' }, value);
});
