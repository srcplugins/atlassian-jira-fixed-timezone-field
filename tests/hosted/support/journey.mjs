// Steps the feature journeys share: REST reads of the field, disposable work items, and the
// field's row and editor on Jira's work item view (full page, side panel or modal).
import { expect } from '@srcplugins/atlassian-forge-test-framework/jira';
import { activeTarget } from '@srcplugins/atlassian-forge-test-framework/core';
import { fieldName } from './field.mjs';

export const site = () => activeTarget().site;
// Jira's REST form of a stored date-time, in UTC.
export const stored = (iso) => iso.replace('Z', '+0000');

/**
 * The field's stored instant (REST answers in the reading account's profile zone, so it is
 * normalized to UTC) and the formatter's rendering of it.
 */
export async function read(api, issueId, fieldId) {
  const issue = await api(`/issue/${issueId}?fields=${fieldId}&expand=renderedFields`);
  const value = issue.fields[fieldId] ?? null;
  return {
    value: value === null ? null : stored(new Date(value).toISOString()),
    rendered: issue.renderedFields?.[fieldId] ?? null,
  };
}

/**
 * A disposable work item, optionally holding a value written through REST, and its key. With a
 * `typeId` it is of that work type and marked by a work item property instead of a label (for
 * spaces whose layouts have no Labels field).
 * @param {any} owned
 * @param {{ id: string }} field
 * @param {string} summary
 * @param {string | null} [value]
 * @param {{ typeId?: string }} [options]
 */
export async function workItem(owned, field, summary, value = null, { typeId } = {}) {
  const issue = typeId
    ? await owned.propertyIssue(summary, 'Fixed timezone journey.', typeId)
    : await owned.issue(summary);
  if (value !== null) {
    issue.expected.customField = { id: field.id, value };
    owned.run.persist();
    await owned.api(`/issue/${issue.id}`, 'PUT', { fields: { [field.id]: value } });
  }
  const { key } = await owned.api(`/issue/${issue.id}?fields=summary`);
  return { issue, key };
}

/**
 * The field's row on the work item view: its label, its read view, then the editor once opened.
 * In the Details panel the label is a "Pin to top" button; a team-managed layout can also place
 * the field under Key details, where the label is plain text.
 */
export const fieldRow = (page) =>
  page
    .locator('div')
    .filter({
      has: page
        .getByRole('button', { name: `${fieldName()} Pin to top`, exact: false })
        .or(page.getByText(fieldName())),
    })
    .filter({
      has: page
        .getByRole('button', { name: /^Edit/ })
        .or(page.getByRole('button', { name: 'Confirm', exact: true })),
    })
    .last();

/**
 * The field's row in Jira's newer work item view, pinned or not (".admin-pinned-field",
 * ".unpinned-field"): a button that opens the editor.
 */
const itemRow = (page) =>
  page
    .locator('[data-testid^="work-item-field."][role="button"]')
    .filter({ hasText: fieldName() })
    .first();

export async function openItem(page, key, text) {
  await page.goto(`${site()}/browse/${key}`);
  await expect(page.getByText(fieldName()).first()).toBeVisible({ timeout: 60_000 });
  // A Service space's agent view folds fields outside the request type under "More fields",
  // whose collapsed button lists them by name.
  const more = page
    .getByRole('button')
    .filter({ has: page.getByRole('heading', { name: 'More fields', exact: true }) })
    .filter({ hasText: fieldName() });
  // The Details panel renders after the page: wait for the field itself, opening "More fields"
  // whenever it is folded there.
  // (A development installation's heading adds an environment lozenge to the name.)
  const shown = page.getByRole('heading', { name: fieldName() }).or(itemRow(page));
  await expect(async () => {
    if ((await more.isVisible()) && (await more.getAttribute('aria-expanded')) !== 'true')
      await more.click();
    await expect(shown.first()).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 45_000 });
  if (text) await expect(fieldRow(page).getByText(text, { exact: true })).toBeVisible();
}

/**
 * Opens the inline editor and waits for the zone it loaded: `zone` as the time picker names it
 * (`UTC+05:30`, `New York`), `title` as the line under the pickers describes it. Jira's newer
 * work item view shows an empty field as its label alone; there the field's row opens the editor.
 */
export async function openEditor(page, zone, title = zone) {
  const time = page.getByRole('combobox', { name: `Time (${zone})`, exact: true });
  const value = fieldRow(page)
    .getByText(/^(None|\d{4}-\d{2}-\d{2} \d{2}:\d{2} .*UTC.*)$/)
    .first();
  const row = itemRow(page);
  await expect(async () => {
    if (!(await time.isVisible())) await ((await value.isVisible()) ? value : row).click();
    await expect(time).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByText(`Timezone: ${title}`, { exact: true })).toBeVisible();
  return { date: page.getByRole('combobox', { name: 'Date', exact: true }), time };
}

/**
 * Enters a date and time as a person does: types the date and picks that day in the calendar it
 * moves to, then types the time and picks it from the list. (FTZ-15 covers Enter instead.)
 */
export async function enter(page, editor, date, time) {
  const [year, month, day] = date.split('-').map(Number);
  const when = new Date(Date.UTC(year, month - 1, day));
  const name = `${day}, ${when.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} ${when.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} ${year}`;
  // The calendar opens below the field; in a short side panel it could open past the window's
  // bottom, where no click lands, so the field is first scrolled to the middle of its pane.
  await editor.date.evaluate((field) => field.scrollIntoView({ block: 'center' }));
  await editor.date.focus();
  await page.keyboard.type(date);
  await page.getByRole('button', { name, exact: true }).click();
  await editor.time.focus();
  await page.keyboard.type(time);
  // The editable picker offers a typed time as Create "HH:mm" when it isn't one of its steps.
  await page
    .getByRole('option', { name: time, exact: true })
    .or(page.getByRole('option', { name: `Create "${time}"`, exact: true }))
    .first()
    .click();
}
