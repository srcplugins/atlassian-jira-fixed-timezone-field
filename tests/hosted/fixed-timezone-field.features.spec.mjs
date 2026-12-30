// Feature journeys on the prepared field (prepare-field.mjs): each sets the zone of the field's
// context in the fixture space, writes values on its own disposable work items, and checks what
// Jira shows against what Jira stores, read independently through REST. Expected strings are
// worked out by hand from the stored instants and the zone.
import { readFileSync } from 'node:fs';
import { test, expect } from '@srcplugins/atlassian-forge-test-framework/jira';
import { fieldName, fixtureField, setZone } from './support/field.mjs';
import {
  enter,
  fieldRow,
  openEditor,
  openItem,
  read,
  site,
  stored,
  workItem,
} from './support/journey.mjs';

test.use({ fixtureApp: 'fixed-timezone-field' });
test.describe.configure({ mode: 'serial' });

/** The rows of a CSV export: comma-separated, with quoted cells that may hold commas or quotes. */
function csvRows(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') ((cell += '"'), i++);
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (rows.at(-1).push(cell), (cell = ''));
    else if (c === '\n') (rows.at(-1).push(cell.replace(/\r$/, '')), rows.push([]), (cell = ''));
    else cell += c;
  }
  return rows;
}

test('FTZ-01 a value entered in a UTC+05:30 context is stored as that instant and shown in the zone everywhere', async ({
  page,
  owned,
}, testInfo) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 330 });
  const { issue, key } = await workItem(owned, field, 'Entered in UTC+05:30');
  // 19:30 at UTC+05:30 is 14:00 UTC.
  const value = '2026-11-20T14:00:00.000+0000';
  const shown = '2026-11-20 19:30 UTC+05:30';

  await openItem(page, key);
  const editor = await openEditor(page, 'UTC+05:30');
  await enter(page, editor, '2026-11-20', '19:30');
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
  }).toPass({ timeout: 30_000 });
  await expect(fieldRow(page).getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });

  // The viewer's own profile zone isn't UTC+05:30, so Jira's own rendering would differ.
  const { timeZone } = await owned.api('/myself');
  testInfo.annotations.push({ type: 'viewer-time-zone', description: String(timeZone) });
  await openItem(page, key, shown);

  // History records the change in the zone's wording: "None → value" (the arrow is an icon), or
  // "set <field> to value" in Jira's newer work item view.
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page
    .getByRole('tab', { name: 'History' })
    .or(page.getByRole('button', { name: 'History' }))
    .first()
    .click();
  await expect(
    page
      .getByRole('tabpanel', { name: 'History' })
      .getByRole('listitem')
      .filter({ hasText: fieldName() }),
  ).toContainText(new RegExp(`(None|set ${literal(fieldName())} to )${literal(shown)}`), {
    timeout: 30_000,
  });

  // The CSV export (all fields) carries the same string.
  await page.goto(`${site()}/issues/?jql=${encodeURIComponent(`key = ${key}`)}`);
  // Since 2026-12-08 a Jira promotion on this page has a "More actions" button of its own.
  await page
    .getByRole('button', { name: 'More actions', exact: true })
    .and(page.locator(':not([data-testid^="post-office"])'))
    .click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  const download = page.waitForEvent('download', { timeout: 60_000 });
  // Jira's search spotlight can sit over the menu; the event reaches the item either way.
  await page
    .getByRole('menuitem', { name: 'CSV - all fields', exact: true })
    .dispatchEvent('click');
  const csv = readFileSync(await (await download).path(), 'utf8');
  const [header, row] = csvRows(csv);
  // Jira heads a custom field's column "Custom field (<name>)".
  const column = header.indexOf(`Custom field (${fieldName()})`);
  expect(column, header.join(' | ')).toBeGreaterThan(-1);
  expect(row[column]).toBe(shown);
});

test('FTZ-02 a context without a zone is UTC: the editor opens at the stored time and a change keeps UTC', async ({
  page,
  owned,
}) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, undefined);
  const { issue, key } = await workItem(
    owned,
    field,
    'UTC context',
    stored('2026-11-20T23:30:00.000Z'),
  );
  await openItem(page, key, '2026-11-20 23:30 UTC');
  const editor = await openEditor(page, 'UTC');
  await expect(fieldRow(page).getByText('2026-11-20', { exact: true })).toBeVisible();
  await expect(fieldRow(page).getByText('23:30', { exact: true })).toBeVisible();

  const value = stored('2026-11-21T08:30:00.000Z');
  await enter(page, editor, '2026-11-21', '08:30');
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const shown = '2026-11-21 08:30 UTC';
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
  }).toPass({ timeout: 30_000 });
  await expect(fieldRow(page).getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });
});

test('FTZ-03 Clear date and time empties the field', async ({ page, owned }) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 330 });
  const { issue, key } = await workItem(
    owned,
    field,
    'Cleared',
    stored('2026-11-20T14:00:00.000Z'),
  );
  await openItem(page, key, '2026-11-20 19:30 UTC+05:30');
  await openEditor(page, 'UTC+05:30');
  await page.getByRole('button', { name: 'Clear date and time', exact: true }).click();
  issue.expected.customField = { id: field.id, value: null };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value: null, rendered: null });
  }).toPass({ timeout: 30_000 });
  await expect(fieldRow(page).getByText('2026-11-20 19:30 UTC+05:30')).toHaveCount(0);
});

test("FTZ-04 changing a context's zone changes how a value shows, never the time it records", async ({
  page,
  owned,
}) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  const value = stored('2026-11-20T14:00:00.000Z');
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: -570 });
  const { issue, key } = await workItem(owned, field, 'Zone changed', value);
  // 14:00 UTC at UTC-09:30 is 04:30 the same day.
  await openItem(page, key, '2026-11-20 04:30 UTC-09:30');
  expect(await read(owned.api, issue.id, field.id)).toEqual({
    value,
    rendered: '2026-11-20 04:30 UTC-09:30',
  });

  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 840 });
  // At UTC+14:00 the same instant is past midnight: 04:00 the next day.
  await openItem(page, key, '2026-11-21 04:00 UTC+14:00');
  expect((await read(owned.api, issue.id, field.id)).value).toBe(value);

  // A configuration the app doesn't allow (off the 15-minute grid) shows as UTC, never blank.
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 7 });
  await openItem(page, key, '2026-11-20 14:00 UTC');
  expect(await read(owned.api, issue.id, field.id)).toEqual({
    value,
    rendered: '2026-11-20 14:00 UTC',
  });
  // Nor is an offset stored as text (a REST write the screen can't make): UTC, never blank.
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: '330' });
  expect(await read(owned.api, issue.id, field.id)).toEqual({
    value,
    rendered: '2026-11-20 14:00 UTC',
  });
});

test("FTZ-05 an administrator chooses the zone on the context's configuration screen", async ({
  page,
  owned,
}) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 0 });
  const configure = `${site()}/jira/settings/issues/field/${field.id.replace('customfield_', '')}/context/${field.contextId}/configure/app`;
  await page.goto(configure);
  const select = page.getByRole('combobox', { name: 'Timezone' });
  await expect(select).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('UTC', { exact: true }).first()).toBeVisible();
  // The screen names where the zone shows (tests/ui-config.test.mjs pins the whole text).
  await expect(page.getByText(/^The work item view, board cards, History, /)).toBeVisible();
  await select.fill('UTC+05:45');
  await select.press('Enter');
  await page.getByRole('button', { name: 'Save timezone', exact: true }).click();
  // A save takes Jira back to the field's contexts page.
  await page.waitForURL(/\/secure\/admin\/ConfigureCustomField!default\.jspa\?customFieldId=/, {
    timeout: 30_000,
  });
  await expect(async () => {
    const found = await owned.api(`/app/field/${field.id}/context/configuration?maxResults=100`);
    const own = found.values.find((v) => String(v.fieldContextId) === field.contextId);
    expect(own?.configuration).toEqual({ offsetMinutes: 345 });
  }).toPass({ timeout: 30_000 });
  await page.goto(configure);
  await expect(page.getByText('UTC+05:45', { exact: true })).toBeVisible({ timeout: 60_000 });
});

test('FTZ-06 on the Create form the editor uses the zone of the chosen space and work type', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 330 });
  const task = owned.project.issueTypes.find((t) => !t.subtask && t.name === 'Task');
  // Create over one of the space's work items starts in that space.
  const { key } = await workItem(owned, field, 'Create started here');
  const dialog = page.getByRole('dialog', { name: /^Create/ });
  const created = await owned.browserIssue('Created with the field', task.id, {
    async fill(summary) {
      await openItem(page, key);
      await page.getByRole('banner').getByRole('button', { name: 'Create', exact: true }).click();
      await expect(
        dialog.getByRole('button', { name: new RegExp(`^Space: .*\\(${owned.project.key}\\)$`) }),
      ).toBeVisible({ timeout: 30_000 });
      const type = dialog.getByRole('button', { name: 'Type: Task', exact: true });
      if (!(await type.isVisible())) {
        await dialog.getByRole('button', { name: /^Type: / }).click();
        await page.getByRole('menuitem', { name: 'Task', exact: true }).click();
      }
      await expect(type).toBeVisible();
      await dialog.getByRole('textbox', { name: 'Summary', exact: true }).fill(summary);
      const time = dialog.getByRole('combobox', { name: 'Time (UTC+05:30)', exact: true });
      await time.scrollIntoViewIfNeeded({ timeout: 45_000 });
      await enter(
        page,
        { date: dialog.getByRole('combobox', { name: 'Date', exact: true }), time },
        '2026-11-20',
        '19:30',
      );
      // Jira takes a Create form's value when the editor loses focus.
      await dialog.getByRole('textbox', { name: 'Summary', exact: true }).click();
    },
    async submit() {
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });
    },
  });
  const value = stored('2026-11-20T14:00:00.000Z');
  created.expected.customField = { id: field.id, value };
  owned.run.persist();
  expect(await read(owned.api, created.id, field.id)).toEqual({
    value,
    rendered: '2026-11-20 19:30 UTC+05:30',
  });
});

test('FTZ-15 Enter picks a typed date or time without saving; Confirm stores what was typed', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, undefined);
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true });
  // An existing value: a new time typed into the time picker and Enter, then Confirm.
  const { issue, key } = await workItem(
    owned,
    field,
    'Keyboard over a value',
    stored('2026-11-20T14:00:00.000Z'),
  );
  await openItem(page, key, '2026-11-20 14:00 UTC');
  const editor = await openEditor(page, 'UTC');
  const value = stored('2026-11-20T15:45:00.000Z');
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  await editor.time.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('15:45');
  await page.keyboard.press('Enter');
  // Enter picked the time; the editor is still open and nothing is saved yet.
  await expect(confirm).toBeVisible();
  expect((await read(owned.api, issue.id, field.id)).value).toBe(
    stored('2026-11-20T14:00:00.000Z'),
  );
  await confirm.click();
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({
      value,
      rendered: '2026-11-20 15:45 UTC',
    });
  }).toPass({ timeout: 30_000 });

  // An empty field: a date typed and Enter, a time typed and Enter, then Confirm.
  const empty = await workItem(owned, field, 'Keyboard into an empty field');
  await openItem(page, empty.key);
  const second = await openEditor(page, 'UTC');
  const typed = stored('2026-11-21T08:30:00.000Z');
  empty.issue.expected.customField = { id: field.id, value: typed };
  owned.run.persist();
  await second.date.focus();
  await page.keyboard.type('2026-11-21');
  await page.keyboard.press('Enter');
  await second.time.focus();
  await page.keyboard.type('08:30');
  await page.keyboard.press('Enter');
  await expect(confirm).toBeVisible();
  expect((await read(owned.api, empty.issue.id, field.id)).value).toBeNull();
  await confirm.click();
  await expect(async () => {
    expect(await read(owned.api, empty.issue.id, field.id)).toEqual({
      value: typed,
      rendered: '2026-11-21 08:30 UTC',
    });
  }).toPass({ timeout: 30_000 });
});

test('FTZ-16 opening the field and clicking away writes nothing', async ({ page, owned }) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 330 });
  const value = stored('2026-11-20T14:00:00.000Z');
  const { issue, key } = await workItem(owned, field, 'Left unchanged', value);
  const updated = async () => (await owned.api(`/issue/${issue.id}?fields=updated`)).fields.updated;
  const history = async () =>
    (await owned.api(`/issue/${issue.id}/changelog?maxResults=100`)).values.filter((entry) =>
      entry.items.some((item) => item.fieldId === field.id),
    ).length;
  const before = { history: await history(), updated: await updated() };
  await openItem(page, key, '2026-11-20 19:30 UTC+05:30');
  await openEditor(page, 'UTC+05:30');
  // A click outside the pickers: Jira submits on blur, and the unchanged editor closes.
  await page.getByText('Timezone: UTC+05:30', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeHidden({
    timeout: 30_000,
  });
  await expect(fieldRow(page).getByText('2026-11-20 19:30 UTC+05:30', { exact: true })).toBeVisible(
    { timeout: 30_000 },
  );
  expect(await read(owned.api, issue.id, field.id)).toEqual({
    value,
    rendered: '2026-11-20 19:30 UTC+05:30',
  });
  expect({ history: await history(), updated: await updated() }, 'no write').toEqual(before);
});

test('FTZ-17 a named timezone follows daylight saving: chosen on the configuration screen, shown and entered in the offset of the season', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 0 });
  const configure = `${site()}/jira/settings/issues/field/${field.id.replace('customfield_', '')}/context/${field.contextId}/configure/app`;
  const title = 'New York, US and Canada Eastern (UTC-05:00 / UTC-04:00)';
  await page.goto(configure);
  const select = page.getByRole('combobox', { name: 'Timezone' });
  await expect(select).toBeVisible({ timeout: 60_000 });
  // The picker's captions name only places whose clocks follow each timezone's rule.
  for (const caption of [
    'Los Angeles, US Pacific (UTC-08:00 / UTC-07:00)',
    'Denver, US Mountain except Arizona (UTC-07:00 / UTC-06:00)',
    'Chicago, US Central (UTC-06:00 / UTC-05:00)',
    'Helsinki, Eastern European Time (UTC+02:00 / UTC+03:00)',
  ]) {
    await select.fill(caption.split(',')[0]);
    await expect(page.getByText(caption, { exact: true })).toBeVisible();
  }
  await select.fill('New York');
  await select.press('Enter');
  await page.getByRole('button', { name: 'Save timezone', exact: true }).click();
  await page.waitForURL(/\/secure\/admin\/ConfigureCustomField!default\.jspa\?customFieldId=/, {
    timeout: 30_000,
  });
  await expect(async () => {
    const found = await owned.api(`/app/field/${field.id}/context/configuration?maxResults=100`);
    const own = found.values.find((v) => String(v.fieldContextId) === field.contextId);
    expect(own?.configuration).toEqual({ zone: 'America/New_York' });
  }).toPass({ timeout: 30_000 });

  // 14:00 UTC on 20 July is 10:00 daylight time (UTC-04:00).
  const summer = stored('2026-07-20T14:00:00.000Z');
  const { issue, key } = await workItem(owned, field, 'New York timezone', summer);
  const july = '2026-07-20 10:00 New York (UTC-04:00)';
  await openItem(page, key, july);
  expect(await read(owned.api, issue.id, field.id)).toEqual({ value: summer, rendered: july });

  // 09:00 on 1 December, entered in New York, is standard time: 14:00 UTC.
  const editor = await openEditor(page, 'New York', title);
  await expect(fieldRow(page).getByText('10:00', { exact: true })).toBeVisible();
  const winter = stored('2026-12-01T14:00:00.000Z');
  await enter(page, editor, '2026-12-01', '09:00');
  issue.expected.customField = { id: field.id, value: winter };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const december = '2026-12-01 09:00 New York (UTC-05:00)';
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({
      value: winter,
      rendered: december,
    });
  }).toPass({ timeout: 30_000 });
  await expect(fieldRow(page).getByText(december, { exact: true })).toBeVisible({
    timeout: 30_000,
  });

  // The southern rule: the same December instant is daylight time in Sydney (UTC+11:00).
  await setZone(owned.api, field.id, field.contextId, { zone: 'Australia/Sydney' });
  expect(await read(owned.api, issue.id, field.id)).toEqual({
    value: winter,
    rendered: '2026-12-02 01:00 Sydney (UTC+11:00)',
  });
});

test("FTZ-18 JQL compares and sorts the stored instant, reading a typed date-time in the searcher's own zone", async ({
  owned,
}, testInfo) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  // Jira reads "2026-11-20 14:00" in the searching account's profile zone (from /myself). The
  // two values sit an hour either side of that instant, and the field's zone is at least five
  // hours from the searcher's, so reading the literal in the field's zone would match both.
  const { timeZone } = await owned.api('/myself');
  testInfo.annotations.push({ type: 'searcher-time-zone', description: String(timeZone) });
  const noon = Date.UTC(2026, 10, 20, 14);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(new Date(noon))
      .map((p) => [p.type, Number(p.value)]),
  );
  // The searcher's offset then, in minutes: their wall clock at `noon` minus `noon`.
  const searcher =
    (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - noon) / 60_000;
  const threshold = noon - searcher * 60_000;
  const offsetMinutes = searcher >= 0 ? -570 : 330;
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes });
  const iso = (ms) => stored(new Date(ms).toISOString());
  const a = (await workItem(owned, field, 'Searched early', iso(threshold - 3_600_000))).key;
  const b = (await workItem(owned, field, 'Searched late', iso(threshold + 3_600_000))).key;
  const cf = `cf[${field.id.replace('customfield_', '')}]`;
  const keys = async (jql) =>
    (
      await owned.api('/search/jql', 'POST', { jql, fields: ['summary'], maxResults: 10 })
    ).issues.map((i) => i.key);
  // The search index can lag a write by a few seconds.
  await expect(async () => {
    expect(await keys(`key in (${a}, ${b}) AND ${cf} > "2026-11-20 14:00"`)).toEqual([b]);
    expect(await keys(`key in (${a}, ${b}) ORDER BY ${cf} ASC`)).toEqual([a, b]);
    expect(await keys(`key in (${a}, ${b}) ORDER BY ${cf} DESC`)).toEqual([b, a]);
  }).toPass({ timeout: 60_000 });
});
