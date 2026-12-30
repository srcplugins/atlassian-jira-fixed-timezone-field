// The named timezones, which follow daylight saving by rule, against Intl.DateTimeFormat (the
// IANA timezone database, which shares no code with src/zone.ts) for every transition from 2008
// to 2040, not a sample: the display string, the manifest formatter (strictly evaluated), the
// editor's opening wall clock, the round trip through the editor's submission, and the local
// times the clocks skip. The names and the hand-derived strings below are written out by hand.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { formatStrictly } from './support/jira-expression.mjs';
const { configurationOf, display, submission, wallClock, zoneChoices, zoneOf, zoneTitle } =
  await import('../src/zone.ts');

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const expression = manifest.modules['jira:customFieldType'][0].view.formatter.expression;

// The named timezones the spec lists, west to east, with the name the field shows.
const named = [
  ['America/Anchorage', 'Anchorage'],
  ['America/Los_Angeles', 'Los Angeles'],
  ['America/Denver', 'Denver'],
  ['America/Chicago', 'Chicago'],
  ['America/New_York', 'New York'],
  ['America/Halifax', 'Halifax'],
  ['Europe/London', 'London'],
  ['Europe/Paris', 'Paris'],
  ['Europe/Helsinki', 'Helsinki'],
  ['Australia/Sydney', 'Sydney'],
  ['Pacific/Auckland', 'Auckland'],
];
const firstYear = 2008;
const lastYear = 2040;
const minute = 60_000;
const day = 86_400_000;

const formats = new Map();
/** The wall clock and UTC offset of an instant in an IANA timezone, from Intl. */
function intl(ms, id) {
  if (!formats.has(id))
    formats.set(
      id,
      new Intl.DateTimeFormat('en-GB', {
        timeZone: id,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZoneName: 'longOffset',
      }),
    );
  const p = Object.fromEntries(
    formats
      .get(id)
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value]),
  );
  const zone = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(p.timeZoneName);
  const size = zone[1] ? Number(zone[2]) * 60 + Number(zone[3]) : 0;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    offset: zone[1] === '-' ? -size : size,
  };
}

const two = (n) => String(n).padStart(2, '0');
const label = (offset) =>
  offset === 0
    ? 'UTC'
    : `UTC${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
const iso = (ms) => new Date(ms).toISOString();

/** Every instant, to the minute, at which a timezone's offset changes in the years tested. */
function transitions(id) {
  const found = [];
  let at = Date.UTC(firstYear, 0, 1);
  let before = intl(at, id).offset;
  for (; at < Date.UTC(lastYear + 1, 0, 1); at += day) {
    const next = intl(at + day, id).offset;
    if (next === before) continue;
    let [low, high] = [at, at + day]; // low has the old offset, high the new
    while (high - low > minute) {
      const middle = low + Math.floor((high - low) / 2 / minute) * minute;
      if (intl(middle, id).offset === before) low = middle;
      else high = middle;
    }
    found.push({ at: high, before, after: next });
    before = next;
  }
  return found;
}

const all = named.map(([id, name]) => ({ id, name, transitions: transitions(id) }));

test('the named timezones are offered first, west to east, then the 105 offsets', () => {
  const choices = zoneChoices();
  assert.deepEqual(
    choices.slice(0, named.length),
    named.map(([id]) => id),
  );
  assert.equal(choices.length, named.length + 105);
  assert.ok(choices.slice(named.length).every((zone) => typeof zone === 'number'));
  for (const [id] of named) {
    assert.equal(zoneOf(configurationOf(id)), id);
    assert.deepEqual(configurationOf(id), { zone: id });
  }
});

test('Intl finds two transitions a year in each named timezone, so every one is tested', () => {
  for (const { id, transitions: found } of all)
    assert.equal(found.length, 2 * (lastYear - firstYear + 1), id);
});

test('around every transition the display, the formatter and Intl agree, and so does the editor', () => {
  for (const { id, name, transitions: found } of all)
    for (const { at } of found)
      for (const step of [-day, -61, -60, -59, -1, 0, 1, 59, 60, 61, day]) {
        const ms = at + step * (Math.abs(step) === day ? 1 : minute);
        const clock = intl(ms, id);
        const shown = `${clock.date} ${clock.time} ${name} (${label(clock.offset)})`;
        const value = iso(ms);
        assert.equal(display(value, id), shown, `display ${id} ${value}`);
        assert.equal(
          formatStrictly(expression, value, { zone: id }),
          shown,
          `formatter ${id} ${value}`,
        );
        assert.deepEqual(
          wallClock(value, id),
          { date: clock.date, time: clock.time },
          `editor ${id} ${value}`,
        );
      }
});

test('every day at 00:00 and 12:00 UTC from 2008 to 2040 the formatter and Intl agree', () => {
  for (const { id, name } of all)
    for (let ms = Date.UTC(firstYear, 0, 1); ms < Date.UTC(lastYear + 1, 0, 1); ms += day / 2) {
      const clock = intl(ms, id);
      assert.equal(
        formatStrictly(expression, iso(ms), { zone: id }),
        `${clock.date} ${clock.time} ${name} (${label(clock.offset)})`,
        `${id} ${iso(ms)}`,
      );
    }
});

// The formatter finds the year by arithmetic on the epoch day, so century and leap years, and
// instants before 1970, are checked against src/zone.ts (the same rules in every year; Intl holds
// older ones there). In 1900 and 2300, 25 March and 1 April are Sundays, so a leap year counted
// wrongly there moves a transition by a week.
test('every three hours of 1900, 1969, 2000, 2300 and 2400 the formatter and the display agree', () => {
  for (const year of [1900, 1969, 2000, 2300, 2400])
    for (const { id } of all)
      for (let ms = Date.UTC(year, 0, 1); ms < Date.UTC(year + 1, 0, 1); ms += day / 8)
        assert.equal(
          formatStrictly(expression, iso(ms), { zone: id }),
          display(iso(ms), zoneOf({ zone: id })),
          `${id} ${iso(ms)}`,
        );
});

// getFullYear is the viewer's year, so a viewer from UTC-12:00 to UTC+14:00 can see the year
// change up to 14 hours early or 12 late; the result must not depend on who looks.
test('around every New Year the display is the same for viewers from UTC-12:00 to UTC+14:00', () => {
  for (let year = firstYear; year <= lastYear; year++)
    for (const { id } of all)
      for (
        let ms = Date.UTC(year, 0, 1) - 15 * 3_600_000;
        ms <= Date.UTC(year, 0, 1) + 15 * 3_600_000;
        ms += 30 * minute
      ) {
        const shown = display(iso(ms), zoneOf({ zone: id }));
        for (const viewer of [-720, -300, 0, 330, 840])
          assert.equal(
            formatStrictly(expression, iso(ms), { zone: id }, viewer),
            shown,
            `${id} ${iso(ms)} ${viewer}`,
          );
      }
});

test('a value opened in the editor and submitted unchanged is the same minute; a repeated hour is its first', () => {
  for (const { id, transitions: found } of all)
    for (const { at } of found)
      for (const step of [-61, -60, -30, -1, 0, 1, 30, 59, 60, 61]) {
        const ms = at + step * minute + 31_000; // with seconds, which the editor drops
        const jiraForm = iso(ms).replace('Z', '+0000');
        const { date, time } = wallClock(jiraForm, id);
        const result = submission(date, time, id);
        assert.ok('value' in result, `${id} ${jiraForm}`);
        const own = Math.floor(ms / minute) * minute;
        // When the clocks go back the same wall clock comes twice; the editor takes the first.
        const earlier = own - 60 * minute;
        const first = intl(earlier, id);
        const expected = first.date === date && first.time === time ? earlier : own;
        assert.equal(Date.parse(result.value), expected, `${id} ${jiraForm}`);
        // The offset written is the one in force at that instant.
        assert.ok(result.value.endsWith(label(intl(expected, id).offset).slice(3) || '+00:00'));
      }
});

test('a time the clocks skip is refused with a message, and the minutes either side are not', () => {
  for (const { id, name, transitions: found } of all)
    for (const { at, before, after } of found) {
      if (after < before) continue;
      // The first skipped wall clock is the old offset's reading at the transition.
      const first = iso(at + before * minute);
      const last = iso(at + before * minute + (after - before - 1) * minute);
      for (const skipped of [first, last]) {
        const [date, time] = [skipped.slice(0, 10), skipped.slice(11, 16)];
        assert.deepEqual(
          submission(date, time, id),
          {
            error: `${time} doesn't exist on ${date} in ${name}: the clocks go forward then. Enter another time.`,
          },
          `${id} ${date} ${time}`,
        );
      }
      const justBefore = intl(at - minute, id);
      const justAfter = intl(at, id);
      for (const [clock, instant] of [
        [justBefore, at - minute],
        [justAfter, at],
      ])
        assert.equal(
          Date.parse(submission(clock.date, clock.time, id).value),
          instant,
          `${id} ${clock.date} ${clock.time}`,
        );
    }
});

test('hand-derived strings for the 2026 transitions and seasons', () => {
  for (const [value, zone, shown] of [
    ['2026-03-08T06:59:00.000Z', 'America/New_York', '2026-03-08 01:59 New York (UTC-05:00)'],
    ['2026-03-08T07:00:00.000Z', 'America/New_York', '2026-03-08 03:00 New York (UTC-04:00)'],
    ['2026-11-01T05:30:00.000Z', 'America/New_York', '2026-11-01 01:30 New York (UTC-04:00)'],
    ['2026-11-01T06:30:00.000Z', 'America/New_York', '2026-11-01 01:30 New York (UTC-05:00)'],
    ['2026-07-01T12:00:00.000Z', 'America/Anchorage', '2026-07-01 04:00 Anchorage (UTC-08:00)'],
    ['2026-03-29T00:59:00.000Z', 'Europe/London', '2026-03-29 00:59 London (UTC)'],
    ['2026-03-29T01:00:00.000Z', 'Europe/London', '2026-03-29 02:00 London (UTC+01:00)'],
    ['2026-10-25T00:59:00.000Z', 'Europe/Paris', '2026-10-25 02:59 Paris (UTC+02:00)'],
    ['2026-10-25T01:00:00.000Z', 'Europe/Paris', '2026-10-25 02:00 Paris (UTC+01:00)'],
    ['2026-01-15T00:00:00.000Z', 'Australia/Sydney', '2026-01-15 11:00 Sydney (UTC+11:00)'],
    ['2026-07-01T00:00:00.000Z', 'Australia/Sydney', '2026-07-01 10:00 Sydney (UTC+10:00)'],
    ['2026-10-03T16:00:00.000Z', 'Australia/Sydney', '2026-10-04 03:00 Sydney (UTC+11:00)'],
    ['2026-09-26T13:59:00.000Z', 'Pacific/Auckland', '2026-09-27 01:59 Auckland (UTC+12:00)'],
    ['2026-09-26T14:00:00.000Z', 'Pacific/Auckland', '2026-09-27 03:00 Auckland (UTC+13:00)'],
    ['2025-12-31T23:30:00.000Z', 'Pacific/Auckland', '2026-01-01 12:30 Auckland (UTC+13:00)'],
  ]) {
    assert.equal(display(value, zone), shown);
    assert.equal(formatStrictly(expression, value, { zone }), shown);
  }
  for (const [date, time, zone, result] of [
    ['2026-03-08', '02:30', 'America/New_York', "02:30 doesn't exist on 2026-03-08 in New York"],
    ['2026-03-08', '03:00', 'America/New_York', '2026-03-08T03:00:00-04:00'],
    ['2026-11-01', '01:30', 'America/New_York', '2026-11-01T01:30:00-04:00'],
    ['2026-11-01', '02:00', 'America/New_York', '2026-11-01T02:00:00-05:00'],
    ['2026-12-01', '09:00', 'America/New_York', '2026-12-01T09:00:00-05:00'],
    ['2026-03-29', '01:30', 'Europe/London', "01:30 doesn't exist on 2026-03-29 in London"],
    ['2026-10-25', '01:30', 'Europe/London', '2026-10-25T01:30:00+01:00'],
    ['2026-07-01', '09:00', 'Europe/London', '2026-07-01T09:00:00+01:00'],
    ['2026-10-04', '02:30', 'Australia/Sydney', "02:30 doesn't exist on 2026-10-04 in Sydney"],
    ['2026-04-05', '02:30', 'Australia/Sydney', '2026-04-05T02:30:00+11:00'],
  ]) {
    const answer = submission(date, time, zone);
    if (result.includes("doesn't exist"))
      assert.deepEqual(answer, {
        error: `${result}: the clocks go forward then. Enter another time.`,
      });
    else assert.deepEqual(answer, { value: result });
  }
});

test('the configuration screen and the editor describe a named timezone in full', () => {
  assert.equal(
    zoneTitle('America/New_York'),
    'New York, US and Canada Eastern (UTC-05:00 / UTC-04:00)',
  );
  assert.equal(zoneTitle('America/Los_Angeles'), 'Los Angeles, US Pacific (UTC-08:00 / UTC-07:00)');
  assert.equal(
    zoneTitle('America/Denver'),
    'Denver, US Mountain except Arizona (UTC-07:00 / UTC-06:00)',
  );
  assert.equal(zoneTitle('America/Chicago'), 'Chicago, US Central (UTC-06:00 / UTC-05:00)');
  assert.equal(zoneTitle('Europe/London'), 'London, UK, Ireland and Portugal (UTC / UTC+01:00)');
  assert.equal(zoneTitle('Pacific/Auckland'), 'Auckland, New Zealand (UTC+12:00 / UTC+13:00)');
  assert.equal(zoneTitle(330), 'UTC+05:30');
  assert.equal(zoneTitle(0), 'UTC');
});

test('every place a caption names keeps the same time as its timezone, hour by hour for five years', () => {
  // Each caption as the picker shows it, and timezone database zones for the places it names,
  // written out from a map, not from src/zone.ts. A place whose clocks stop following the rule
  // fails here until the caption stops naming it: British Columbia and Alberta keep one time all
  // year from November 2026, as Saskatchewan and Arizona always have, so no caption names them.
  const captions = {
    'America/Anchorage': ['Alaska', ['America/Juneau', 'America/Sitka', 'America/Nome']],
    'America/Los_Angeles': ['US Pacific', []],
    'America/Denver': ['US Mountain except Arizona', ['America/Boise']],
    'America/Chicago': ['US Central', ['America/Menominee', 'America/North_Dakota/Center']],
    'America/New_York': [
      'US and Canada Eastern',
      ['America/Detroit', 'America/Indiana/Indianapolis', 'America/Toronto'],
    ],
    'America/Halifax': ['Canada Atlantic', ['America/Moncton', 'America/Glace_Bay']],
    'Europe/London': ['UK, Ireland and Portugal', ['Europe/Dublin', 'Europe/Lisbon']],
    'Europe/Paris': [
      'Central Europe',
      ['Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Warsaw'],
    ],
    'Europe/Helsinki': [
      'Eastern European Time',
      ['Europe/Athens', 'Europe/Bucharest', 'Europe/Kyiv', 'Europe/Riga'],
    ],
    'Australia/Sydney': [
      'New South Wales, Victoria, ACT and Tasmania',
      ['Australia/Melbourne', 'Australia/Hobart'],
    ],
    'Pacific/Auckland': ['New Zealand', []],
  };
  assert.deepEqual(
    Object.keys(captions),
    named.map(([id]) => id),
  );
  const offsets = (zone) => {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    const series = [];
    for (let at = Date.UTC(2027, 0, 1); at < Date.UTC(2032, 0, 1); at += 3_600_000)
      series.push(format.formatToParts(at).find((part) => part.type === 'timeZoneName').value);
    return series;
  };
  // Why three captions name no part of Canada, one leaves Arizona out, and Helsinki's names its
  // timezone and not the east of Europe: these keep one time all year, so each is apart from the
  // timezone for half of it.
  for (const [id, place] of [
    ['America/Los_Angeles', 'America/Vancouver'],
    ['America/Denver', 'America/Edmonton'],
    ['America/Denver', 'America/Phoenix'],
    ['America/Chicago', 'America/Regina'],
    ['Europe/Helsinki', 'Europe/Minsk'],
    ['Europe/Helsinki', 'Europe/Moscow'],
    ['Europe/Helsinki', 'Europe/Istanbul'],
  ])
    assert.notDeepEqual(offsets(place), offsets(id), `${place} keeps the same time as ${id}`);
  for (const [id, [caption, places]] of Object.entries(captions)) {
    assert.ok(zoneTitle(id).includes(`, ${caption} (`), `${zoneTitle(id)} should say ${caption}`);
    const own = offsets(id);
    for (const place of places) {
      const theirs = offsets(place);
      const differs = own.findIndex((offset, hour) => offset !== theirs[hour]);
      const when = new Date(Date.UTC(2027, 0, 1) + differs * 3_600_000).toISOString();
      assert.equal(
        differs,
        -1,
        `"${caption}" names ${place}, which is at ${theirs[differs]} at ${when} while ${id} is at ${own[differs]}`,
      );
    }
  }
});

test('a named timezone wins over an offset; an unknown name falls back to the offset, then UTC', () => {
  const value = '2026-07-01T12:00:00.000Z';
  for (const [configuration, zone, shown] of [
    [{ zone: 'Europe/London' }, 'Europe/London', '2026-07-01 13:00 London (UTC+01:00)'],
    [
      { zone: 'Europe/London', offsetMinutes: 330 },
      'Europe/London',
      '2026-07-01 13:00 London (UTC+01:00)',
    ],
    [{ zone: 'Mars/Base', offsetMinutes: 330 }, 330, '2026-07-01 17:30 UTC+05:30'],
    [{ zone: 'Mars/Base' }, 0, '2026-07-01 12:00 UTC'],
    [{ zone: 'europe/london' }, 0, '2026-07-01 12:00 UTC'],
    [{ zone: 5 }, 0, '2026-07-01 12:00 UTC'],
    [{ zone: null, offsetMinutes: -570 }, -570, '2026-07-01 02:30 UTC-09:30'],
    [{ zone: ['Europe/London'] }, 0, '2026-07-01 12:00 UTC'],
    [{ zone: { id: 'Europe/London' } }, 0, '2026-07-01 12:00 UTC'],
  ]) {
    const name = JSON.stringify(configuration);
    assert.equal(zoneOf(configuration), zone, name);
    assert.equal(display(value, zoneOf(configuration)), shown, name);
    assert.equal(formatStrictly(expression, value, configuration), shown, name);
  }
});
