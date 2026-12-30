// Measures how a scrum board's backlog shows the field, which the main fixture space's kanban
// board can't (it has no backlog page). For the run only, it creates a marked filter for one
// marked work item, a marked scrum board on that filter in the fixture space, and the work item
// with a value; it opens the backlog, records what the work item's row shows and which fields the
// backlog's View settings offer to show. Nothing on the board is changed. Then it deletes the board, the filter and the work item. Intent is journaled before
// every write; an unresolved write stops the next run for inspection.
// Screenshots, page snapshots and the result go to the plugin's ignored .local/backlog/.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/measure-backlog.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { client, siteLease, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { activeTarget, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, fieldName, fixtureField, setZone, spaceKey } from './support/field.mjs';
import { openJournal } from './support/journal.mjs';

assert.equal(process.env.FIXED_TIMEZONE_PREPARE, '1', 'Explicit fixture write required');
const target = activeTarget();
const key = spaceKey();
const out = new URL('../../.local/backlog/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const { state, save, step } = openJournal(`fixed-timezone-field-${key}-backlog`, { app, key });
const request = await tokenRequest();
const api = client(request);
const lease = siteLease(api, {
  holder: `${app} backlog measurement`,
  uses: [`app:${app}`, 'jira:fixed-timezone-field-spaces', 'jira:boards', 'jira:filters'],
});
const run = `${Date.now()}`;
const label = `srcplugins-e2e-ftz-backlog-${run}`;
const name = `${markers.acceptance(app, 'backlog measurement')} ${run}`;
const result = { started: new Date().toISOString() };
const created = {};

/** A Jira Software (agile) request, outside the v3 client. */
async function agile(path, method = 'GET', data) {
  const response = await request.fetch(`${target.site}/rest/agile/1.0${path}`, {
    method,
    data,
    timeout: 30000,
    maxRedirects: 0,
  });
  if (!response.ok())
    throw Object.assign(Error(`Agile ${method} ${path} failed (HTTP ${response.status()})`), {
      definitiveRejection: [400, 401, 403].includes(response.status()),
    });
  return response.status() === 204 ? null : response.json();
}

let browser;
let page;
await lease.acquire();
try {
  const field = await fixtureField(api);
  const project = field.project;
  const task = project.issueTypes.find((t) => t.name === 'Task' && !t.subtask);
  // At UTC+05:30, 14:00 UTC is 19:30.
  await setZone(api, field.id, field.contextId, { offsetMinutes: 330 });
  const shown = '2026-11-20 19:30 UTC+05:30';

  const issue = await step('create work item', () =>
    api('/issue', 'POST', {
      fields: {
        project: { id: String(project.id) },
        issuetype: { id: String(task.id) },
        summary: `${name} work item`,
        labels: [label],
      },
    }),
  );
  created.issue = issue.id;
  state.issueId = issue.id;
  save();
  await step('set value', () =>
    api(`/issue/${issue.id}`, 'PUT', { fields: { [field.id]: '2026-11-20T14:00:00.000+0000' } }),
  );
  const filter = await step('create filter', () =>
    api('/filter', 'POST', {
      name,
      description: `${markers.acceptance(app, 'backlog measurement')}. Synthetic data only.`,
      jql: `project = ${key} AND labels = ${label} ORDER BY Rank ASC`,
    }),
  );
  created.filter = filter.id;
  state.filterId = filter.id;
  save();
  const board = await step('create scrum board', () =>
    agile('/board', 'POST', {
      name,
      type: 'scrum',
      filterId: Number(filter.id),
      location: { type: 'project', projectKeyOrId: key },
    }),
  );
  created.board = board.id;
  state.boardId = board.id;
  save();

  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    storageState: target.auth,
    viewport: { width: 1440, height: 1000 },
  });
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  const backlog = `${target.site}/jira/software/c/projects/${key}/boards/${board.id}/backlog`;
  const row = () =>
    page
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: new RegExp(`${name} work item$`) }) })
      .last();
  const observe = async (phase) => {
    await page.goto(backlog);
    await expect(page.getByText(`${name} work item`).first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(3000);
    const text = (await row().innerText()).replace(/\s+/g, ' ').trim();
    result[phase] = { row: text, zoneShown: text.includes(shown), utcMentioned: /UTC/.test(text) };
    await page.screenshot({ path: `${out}${phase}.png` });
    writeFileSync(`${out}${phase}.yml`, await page.locator('body').ariaSnapshot());
    console.log(phase, JSON.stringify(result[phase]));
  };
  await observe('default');

  // What the backlog's View settings offer to show on its rows. On Jira's modern board (measured
  // 2026-12-02) it is a fixed list of Jira's own fields, and the board settings have no card
  // layout page, so the field can't be added to backlog rows at all.
  await page.getByRole('button', { name: 'View settings', exact: true }).click();
  const fields = page.getByRole('dialog', { name: 'View settings' }).getByRole('group', {
    name: 'Fields',
  });
  await expect(fields).toBeVisible();
  const offered = await fields
    .getByRole('checkbox')
    .evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label') ?? box.id));
  writeFileSync(`${out}view-settings.yml`, await page.locator('body').ariaSnapshot());
  result.withField = { offered, fieldOffered: offered.includes(fieldName()) };
  console.log('viewSettings', JSON.stringify(result.withField));
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${out}failure.png` }).catch(() => {});
    writeFileSync(
      `${out}failure.yml`,
      await page
        .locator('body')
        .ariaSnapshot()
        .catch(() => ''),
    );
  }
  throw error;
} finally {
  await browser?.close();
  try {
    if (created.board) await step('delete board', () => agile(`/board/${created.board}`, 'DELETE'));
    if (created.filter)
      await step('delete filter', () => api(`/filter/${created.filter}`, 'DELETE'));
    if (created.issue)
      await step('delete work item', () => api(`/issue/${created.issue}`, 'DELETE'));
    state.cleaned = new Date().toISOString();
    result.finished = state.cleaned;
    state.lastResult = result;
    save();
    writeFileSync(`${out}result.json`, `${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await lease.release();
    await request.dispose();
  }
}
