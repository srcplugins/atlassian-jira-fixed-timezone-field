// A field context's timezone, stored in the context's configuration: either a fixed offset from
// UTC in minutes, { offsetMinutes }, or a named timezone with daylight saving by rule,
// { zone: 'Europe/London' }. The manifest's formatter expression applies the same rules in Jira,
// so a change here needs the same change there (tests/zone.test.mjs and
// tests/zone-exhaustive.test.mjs check both agree, and agree with Intl).
import { isRecord, unwrapResponse } from './shared/response.mjs';

/** A fixed offset in minutes, or the ID of a named timezone. */
export type Zone = number | string;

const minOffset = -720;
const maxOffset = 840;
const offsetStep = 15;

/** Whether a value is an offset the app allows: whole 15-minute steps from UTC-12:00 to UTC+14:00. */
function isOffset(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= minOffset &&
    value <= maxOffset &&
    value % offsetStep === 0
  );
}

/**
 * Daylight saving rules, as each region applies them today, for every year. A transition is on
 * the first Sunday on or after a month and day (the second Sunday of March is the first on or
 * after the 8th; the last Sunday of a 31-day month the first on or after the 25th), at a time in
 * minutes after midnight: standard local time, or UTC for the European rule.
 */
const rules = {
  // United States and Canada: second Sunday of March 02:00 to first Sunday of November 02:00
  // daylight time (01:00 standard).
  us: { start: '03-08', startAt: 120, end: '11-01', endAt: 60, utc: false, south: false },
  // UK and EU: last Sunday of March to last Sunday of October, 01:00 UTC.
  eu: { start: '03-25', startAt: 60, end: '10-25', endAt: 60, utc: true, south: false },
  // South-east Australia: first Sunday of October 02:00 to first Sunday of April 03:00 daylight
  // time (02:00 standard).
  au: { start: '10-01', startAt: 120, end: '04-01', endAt: 120, utc: false, south: true },
  // New Zealand: last Sunday of September 02:00 to first Sunday of April 03:00 daylight time.
  nz: { start: '09-24', startAt: 120, end: '04-01', endAt: 120, utc: false, south: true },
} as const;

interface NamedZone {
  id: string;
  name: string;
  region: string;
  standard: number;
  rule: keyof typeof rules;
}

/**
 * The named timezones an administrator can choose, west to east (the formatter's order). A region
 * names only places whose clocks follow the timezone's rule: of Canada, Ontario, Quebec and the
 * Maritime provinces, not the provinces west of Ontario; and not Arizona.
 */
export const namedZones: readonly NamedZone[] = [
  { id: 'America/Anchorage', name: 'Anchorage', region: 'Alaska', standard: -540, rule: 'us' },
  {
    id: 'America/Los_Angeles',
    name: 'Los Angeles',
    region: 'US Pacific',
    standard: -480,
    rule: 'us',
  },
  {
    id: 'America/Denver',
    name: 'Denver',
    region: 'US Mountain except Arizona',
    standard: -420,
    rule: 'us',
  },
  {
    id: 'America/Chicago',
    name: 'Chicago',
    region: 'US Central',
    standard: -360,
    rule: 'us',
  },
  {
    id: 'America/New_York',
    name: 'New York',
    region: 'US and Canada Eastern',
    standard: -300,
    rule: 'us',
  },
  { id: 'America/Halifax', name: 'Halifax', region: 'Canada Atlantic', standard: -240, rule: 'us' },
  {
    id: 'Europe/London',
    name: 'London',
    region: 'UK, Ireland and Portugal',
    standard: 0,
    rule: 'eu',
  },
  { id: 'Europe/Paris', name: 'Paris', region: 'Central Europe', standard: 60, rule: 'eu' },
  {
    id: 'Europe/Helsinki',
    name: 'Helsinki',
    region: 'Eastern European Time',
    standard: 120,
    rule: 'eu',
  },
  {
    id: 'Australia/Sydney',
    name: 'Sydney',
    region: 'New South Wales, Victoria, ACT and Tasmania',
    standard: 600,
    rule: 'au',
  },
  { id: 'Pacific/Auckland', name: 'Auckland', region: 'New Zealand', standard: 720, rule: 'nz' },
];

const named = (zone: Zone) =>
  typeof zone === 'string' ? namedZones.find((z) => z.id === zone) : undefined;

/** Whether a value is the ID of a named timezone the app offers. */
export const isNamedZone = (value: unknown): value is string =>
  typeof value === 'string' && named(value) !== undefined;

/**
 * A context's timezone: a named timezone when the configuration names one the app offers, else
 * its offset; anything missing or malformed is UTC, never an error.
 */
export function zoneOf(configuration: unknown): Zone {
  if (isRecord(configuration) && isNamedZone(configuration.zone)) return configuration.zone;
  return offsetOf(configuration);
}

/** A context's fixed offset; a missing or malformed configuration is UTC, never an error. */
export function offsetOf(configuration: unknown): number {
  const offset = isRecord(configuration) ? configuration.offsetMinutes : undefined;
  return isOffset(offset) ? offset : 0;
}

/** The configuration that stores a timezone. */
export const configurationOf = (zone: Zone) =>
  typeof zone === 'number' ? { offsetMinutes: zone } : { zone };

const dayMs = 86_400_000;

/** The instant of a transition in `year` (four digits), per the rule's month, day and time. */
function transition(year: string, monthDay: string, minutes: number) {
  const midnight = Date.parse(`${year}-${monthDay}T00:00:00Z`);
  // 1970-01-01 was a Thursday; with Sunday as 0 the weekday is (days + 4) mod 7, kept positive.
  const weekday = (((midnight / dayMs) % 7) + 11) % 7;
  return midnight + ((7 - weekday) % 7) * dayMs + minutes * 60_000;
}

/** The timezone's offset from UTC in minutes at an instant. */
export function offsetAt(zone: Zone, instant: number): number {
  const found = named(zone);
  if (!found) return typeof zone === 'number' && isOffset(zone) ? zone : 0;
  const rule = rules[found.rule];
  const year = new Date(instant).toISOString().slice(0, 4);
  const local = (at: number) => (rule.utc ? at : at - found.standard);
  const start = transition(year, rule.start, local(rule.startAt));
  const end = transition(year, rule.end, local(rule.endAt));
  const daylight = rule.south
    ? instant < end || instant >= start
    : instant >= start && instant < end;
  return found.standard + (daylight ? 60 : 0);
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (offset: number) =>
  `${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;

/**
 * The label of an offset: `UTC`, `UTC+05:30` or `UTC-09:30`. The sign is plain ASCII: Jira
 * escapes a minus sign in some places (`&minus;` in REST's rendered fields).
 */
export function zoneLabel(offset: number) {
  if (offset === 0) return 'UTC';
  return `UTC${offset < 0 ? '-' : '+'}${hhmm(offset)}`;
}

/** The label shown after a value at an instant: `UTC+05:30`, or `New York (UTC-04:00)`. */
export function labelAt(zone: Zone, instant: number) {
  const found = named(zone);
  const label = zoneLabel(offsetAt(zone, instant));
  return found ? `${found.name} (${label})` : label;
}

/** The timezone's short name, for the time picker's label: `UTC+05:30` or `New York`. */
export const zoneName = (zone: Zone) => named(zone)?.name ?? zoneLabel(offsetAt(zone, 0));

/**
 * The timezone described in full, for the configuration screen and the editor:
 * `UTC+05:30`, or `New York, US and Canada Eastern (UTC-05:00 / UTC-04:00)`.
 */
export function zoneTitle(zone: Zone) {
  const found = named(zone);
  if (!found) return zoneLabel(offsetAt(zone, 0));
  const daylight = zoneLabel(found.standard + 60);
  return `${found.name}, ${found.region} (${zoneLabel(found.standard)} / ${daylight})`;
}

/** Every timezone an administrator can choose: the named ones, then the offsets west to east. */
export function zoneChoices(): Zone[] {
  const choices: Zone[] = namedZones.map((z) => z.id);
  for (let offset = minOffset; offset <= maxOffset; offset += offsetStep) choices.push(offset);
  return choices;
}

// A stored date-time as Jira hands it to the editor: an ISO date and time with an explicit zone
// (`+0000`, `-05:00` or `Z`). Without a zone the browser's own would be guessed.
const storedPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * The wall-clock date and time of a stored instant in the timezone; seconds are dropped. An empty
 * field is empty pickers; a value that isn't a date-time with a zone, or whose wall clock has a
 * year the pickers can't hold, is null, so the editor never opens empty over a value.
 */
export function wallClock(value: unknown, zone: Zone) {
  if (value === undefined || value === null || value === '') return { date: '', time: '' };
  const instant = typeof value === 'string' && storedPattern.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(instant)) return null;
  const shifted = new Date(instant + offsetAt(zone, instant) * 60_000);
  const year = shifted.getUTCFullYear();
  if (year < 100 || year > 9999) return null;
  const iso = shifted.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** What the field shows for a stored instant, as the formatter renders it in Jira. */
export function display(value: string, zone: Zone) {
  const shown = wallClock(value, zone);
  if (!shown) throw Error('Not a stored date-time');
  return `${shown.date} ${shown.time} ${labelAt(zone, Date.parse(value))}`;
}

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/;

/**
 * The value the editor submits for a date and time entered in the timezone: an ISO date-time
 * with the offset in force then, which Jira stores as that instant. Both empty clears the field;
 * anything else incomplete or invalid is refused with a message to show. In a named timezone, a
 * time the clocks skip is refused, and a time they repeat is the first of the two (daylight time).
 */
export function submission(
  date: string,
  time: string,
  zone: Zone,
): { value: string | null } | { error: string } {
  if (!date && !time) return { value: null };
  if (!date || !time) return { error: 'Enter both a date and a time, or clear both.' };
  const day = datePattern.exec(date);
  const clock = timePattern.exec(time);
  if (!day || !clock) return { error: 'Enter a valid date and time.' };
  const [year, month, dayOfMonth] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const check = new Date(Date.UTC(year, month - 1, dayOfMonth));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1)
    return { error: 'Enter a valid date and time.' };
  const found = named(zone);
  let offset = offsetAt(zone, 0);
  if (found) {
    const wall = Date.parse(`${date}T${clock[1]}:${clock[2]}:00Z`);
    // Daylight time first, so a repeated time is the first of the two.
    const fits = [found.standard + 60, found.standard].find(
      (candidate) => offsetAt(zone, wall - candidate * 60_000) === candidate,
    );
    if (fits === undefined)
      return {
        error: `${clock[1]}:${clock[2]} doesn't exist on ${date} in ${found.name}: the clocks go forward then. Enter another time.`,
      };
    offset = fits;
  }
  const sign = offset < 0 ? '-' : '+';
  return { value: `${date}T${clock[1]}:${clock[2]}:00${sign}${hhmm(offset)}` };
}

/** The editor's resolver answer: the timezone of the field's context for this work item. */
export function readZone(response: unknown): Zone {
  const value = unwrapResponse(response);
  if (!isRecord(value) || Object.keys(value).length !== 1) throw Error('Invalid response');
  if (isOffset(value.offsetMinutes)) return value.offsetMinutes;
  if (isNamedZone(value.zone)) return value.zone;
  throw Error('Invalid response');
}
