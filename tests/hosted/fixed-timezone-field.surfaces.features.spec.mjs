// Journeys on the main fixture space's other surfaces: its marked workflow's transition screen,
// its board's cards (prepare-transition-board.mjs), the work item view in the modal opened from
// the board or the List view and in its side panel, and the List view and search columns. Each sets the space context's zone, works on its own
// disposable work items, and checks what Jira shows against what it stores, read through REST.
// Expected strings are worked out by hand from the stored instants and the zone.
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
import { boardOf, dismissAnnouncements, transitionName } from './support/workflow.mjs';

test.use({ fixtureApp: 'fixed-timezone-field' });
test.describe.configure({ mode: 'serial' });
test.beforeEach(({ page }) => dismissAnnouncements(page));

const boardPage = async (page, owned) => {
  const board = await boardOf(page.request, owned.project);
  return `${site()}/jira/software/c/projects/${owned.project.key}/boards/${board.id}`;
};

test('FTZ-11 on a transition screen the editor takes the zone and the transition stores that instant', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 330 });
  const { issue, key } = await workItem(owned, field, 'Scheduled on a transition');
  const statuses = await owned.api(`/project/${owned.project.id}/statuses`);
  const task = statuses.find((t) => t.name === 'Task');
  const statusId = (name) => task.statuses.find((s) => s.name === name).id;
  // The work item starts in Backlog; the transition moves it to Selected for Development.
  issue.expected.statusIds = [statusId('Backlog'), statusId('Selected for Development')];
  owned.run.persist();
  // 19:30 at UTC+05:30 is 14:00 UTC.
  const value = stored('2026-11-20T14:00:00.000Z');
  const shown = '2026-11-20 19:30 UTC+05:30';

  await openItem(page, key);
  await page
    // Jira names the status button "Backlog" or, since late 2026-11, "Status: Backlog".
    .getByRole('button', { name: /^(Status: )?Backlog/ })
    .first()
    .click();
  await page
    .getByRole('option', { name: new RegExp(transitionName) })
    .first()
    .click();
  const dialog = page.getByRole('dialog').filter({ hasText: transitionName });
  const time = dialog.getByRole('combobox', { name: 'Time (UTC+05:30)', exact: true });
  await expect(time).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Timezone: UTC+05:30', { exact: true })).toBeVisible();
  await enter(
    page,
    { date: dialog.getByRole('combobox', { name: 'Date', exact: true }), time },
    '2026-11-20',
    '19:30',
  );
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  // Jira takes a form's value when the editor loses focus, as on Create.
  await dialog.getByRole('heading', { name: transitionName }).click();
  await dialog.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
    const { fields } = await owned.api(`/issue/${issue.id}?fields=status`);
    expect(fields.status.name).toBe('Selected for Development');
  }).toPass({ timeout: 30_000 });
  await openItem(page, key, shown);
});

// Measured Jira behavior: until late 2026-11 Jira drew a date-time field on a board card as its
// own relative date ("3 days ago"); since 2026-12-02 the card shows the formatter's string, for
// values in the past and the future alike. This journey records what Jira does, so a change shows.
test("FTZ-12 the board's card shows the field's value in the zone, past or future", async ({
  page,
  owned,
}) => {
  test.setTimeout(180_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: -570 });
  // Three days either side of 2026-12-02 12:00 UTC, where Jira's relative wording would read
  // "3 days ago" or "in 3 days" if it came back. At UTC-09:30 each is 02:30 on its day.
  const cards = [];
  for (const [instant, shown, wording] of [
    ['2026-11-29T12:00:00.000Z', '2026-11-29 02:30 UTC-09:30', 'past'],
    ['2026-12-05T12:00:00.000Z', '2026-12-05 02:30 UTC-09:30', 'future'],
  ]) {
    const summary = `On the board ${wording} ${Date.now()}`;
    const { key } = await workItem(owned, field, summary, stored(instant));
    cards.push({ summary, key, shown });
  }
  await page.goto(await boardPage(page, owned));
  for (const { summary, key, shown } of cards) {
    const card = page.getByRole('listitem').filter({ hasText: summary });
    await expect(card).toHaveCount(1, { timeout: 60_000 });
    await expect(card).toContainText(key);
    await expect(card).toContainText(shown);
    await expect(card).not.toContainText(/ago|in \d+ days?/);
  }
});

// Jira opens a work item selected on a board, in the List view or in search as a modal (measured
// 2026-12-02), with "Switch to sidebar" to show it as a side panel instead.
test('FTZ-13 in the work item modal opened from the board the value shows in the zone and the editor stores the entered time', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 840 });
  const summary = `In the modal ${Date.now()}`;
  const { issue, key } = await workItem(owned, field, summary, stored('2026-11-20T14:00:00.000Z'));
  await page.goto(`${await boardPage(page, owned)}?selectedIssue=${key}`);
  // At UTC+14:00, 14:00 UTC is 04:00 the next day.
  const panel = page.getByRole('dialog').filter({ hasText: fieldName() });
  await expect(panel.getByText('2026-11-21 04:00 UTC+14:00', { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  const editor = await openEditor(page, 'UTC+14:00');
  // 10:15 on the 22nd at UTC+14:00 is 20:15 UTC on the 21st.
  await enter(page, editor, '2026-11-22', '10:15');
  const value = stored('2026-11-21T20:15:00.000Z');
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const shown = '2026-11-22 10:15 UTC+14:00';
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
  }).toPass({ timeout: 30_000 });
  await expect(fieldRow(page).getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });
});

/**
 * Shows the field as a column of the table on the page (List view or search), in the test
 * account's own column settings; a column already shown is left as it is.
 */
async function showColumn(page) {
  const header = page.getByRole('columnheader', { name: new RegExp(`^${fieldName()} `) });
  await expect(page.getByRole('button', { name: 'Configure columns' })).toBeVisible({
    timeout: 60_000,
  });
  if (await header.count()) return;
  await page.getByRole('button', { name: 'Configure columns' }).click();
  await page.getByRole('combobox', { name: 'Search columns' }).fill(fieldName());
  await page.getByRole('option', { name: fieldName(), exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(header).toBeVisible({ timeout: 30_000 });
}

test("FTZ-14 the List view and search show the field's column in the zone", async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: -210 });
  const { key } = await workItem(
    owned,
    field,
    `In a column ${Date.now()}`,
    stored('2026-11-20T02:00:00.000Z'),
  );
  // At UTC-03:30, 02:00 UTC is 22:30 the day before.
  const shown = '2026-11-19 22:30 UTC-03:30';
  const cell = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: new RegExp(`^${key} `) }) })
    .getByRole('cell', { name: new RegExp(`${fieldName()}`) });
  for (const path of [
    `/jira/software/c/projects/${owned.project.key}/list?jql=${encodeURIComponent(`key = ${key}`)}`,
    `/issues/?jql=${encodeURIComponent(`key = ${key}`)}`,
  ]) {
    await page.goto(`${site()}${path}`);
    await showColumn(page);
    await expect(cell).toContainText(shown, { timeout: 60_000 });
  }
});

test('FTZ-19 in the side panel of a work item opened from the List view the value shows in the zone and the editor stores the entered time', async ({
  page,
  owned,
}) => {
  test.setTimeout(240_000);
  const field = await fixtureField(owned.api);
  await setZone(owned.api, field.id, field.contextId, { offsetMinutes: 345 });
  const { issue, key } = await workItem(
    owned,
    field,
    `In the side panel ${Date.now()}`,
    stored('2026-11-20T14:00:00.000Z'),
  );
  // At UTC+05:45, 14:00 UTC is 19:45 the same day.
  const before = '2026-11-20 19:45 UTC+05:45';
  await page.goto(
    `${site()}/jira/software/c/projects/${owned.project.key}/list?jql=${encodeURIComponent(`key = ${key}`)}`,
  );
  // Click only once the List view has drawn the work item's row with its value: a key clicked
  // before then can open the full page instead of the modal.
  const link = page.getByRole('link', { name: new RegExp(`^${key} `) });
  await showColumn(page);
  await expect(
    page
      .getByRole('row')
      .filter({ has: link })
      .getByRole('cell', { name: new RegExp(`${fieldName()}`) }),
  ).toContainText(before, { timeout: 60_000 });
  await link.first().click();
  // Jira opens the work item as a modal first.
  const modal = page.getByRole('dialog').filter({ hasText: fieldName() });
  await expect(modal.getByText(before, { exact: true }))
    .toBeVisible({ timeout: 60_000 })
    .catch((error) => {
      // Say where Jira went instead (CI keeps the screenshot encrypted).
      throw Error(`No modal over the List view; the page is ${new URL(page.url()).pathname}`, {
        cause: error,
      });
    });
  // Its "Switch to sidebar" button, or in Jira's newer work item view Switch view, then Sidebar.
  const toSidebar = modal.getByRole('button', { name: 'Switch to sidebar', exact: true });
  const switchView = modal.getByRole('button', { name: 'Switch view', exact: true });
  await expect(toSidebar.or(switchView).first()).toBeVisible();
  if (await toSidebar.isVisible()) await toSidebar.click();
  else {
    await switchView.click();
    await page.getByRole('menuitem', { name: 'Sidebar', exact: true }).click();
  }
  await expect(modal).toBeHidden({ timeout: 30_000 });
  const panel = page.getByRole('region', { name: 'Panel', exact: true });
  await expect(panel.getByText(before, { exact: true })).toBeVisible({ timeout: 30_000 });
  const editor = await openEditor(page, 'UTC+05:45');
  // 08:00 on the 21st at UTC+05:45 is 02:15 UTC the same day.
  await enter(page, editor, '2026-11-21', '08:00');
  const value = stored('2026-11-21T02:15:00.000Z');
  issue.expected.customField = { id: field.id, value };
  owned.run.persist();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const shown = '2026-11-21 08:00 UTC+05:45';
  await expect(async () => {
    expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
  }).toPass({ timeout: 30_000 });
  await expect(panel.getByText(shown, { exact: true })).toBeVisible({ timeout: 30_000 });
});
