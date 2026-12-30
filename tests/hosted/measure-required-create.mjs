// Measures Jira's Create form with the field required and the app unlicensed, as the member test
// identity: what the editor shows and whether Create goes through; then the administrator's way
// out (the field made optional in the marked field scheme), after which Create goes through with
// the field empty. Run it on the development installation reinstalled with `--license inactive`
// and with prepare-required-field.mjs prepared; it reinstalls nothing itself, so the Forge CLI
// steps stay visible. A work item that gets created (summary starting with the acceptance marker)
// is deleted, and the field is made required again; intent is journaled before every write.
// Screenshots, page snapshots and the result go to the plugin's ignored .local/required-create/.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/measure-required-create.mjs
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { client, siteLease, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { activeTarget, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, fixtureField, spaceKey } from './support/field.mjs';
import {
  fieldParameters,
  fieldSchemeName,
  requiredOn,
  schemeNamed,
  schemeOfProject,
  setRequired,
} from './support/field-scheme.mjs';
import { openJournal } from './support/journal.mjs';

assert.equal(process.env.FIXED_TIMEZONE_PREPARE, '1', 'Explicit fixture write required');
const target = activeTarget();
const key = spaceKey();
const out = new URL('../../.local/required-create/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const { state, save, step } = openJournal(`fixed-timezone-field-${key}-required-create`, {
  app,
  key,
});
const request = await tokenRequest();
const api = client(request);
const lease = siteLease(api, {
  holder: `${app} required create`,
  uses: [`app:${app}`, `jira:${key}`],
});
const result = { started: new Date().toISOString(), phases: {} };
let browser;
await lease.acquire();
try {
  const field = await fixtureField(api);
  const project = field.project;
  const task = project.issueTypes.find((t) => t.name === 'Task' && !t.subtask);
  const scheme = await schemeNamed(api, fieldSchemeName());
  assert.ok(scheme, 'Run prepare-required-field.mjs first');
  const schemeId = String(scheme.id);
  assert.equal(await schemeOfProject(api, project.id), schemeId, 'The space must use the scheme');
  assert.ok(
    requiredOn(await fieldParameters(api, schemeId, field.id), task.id),
    'Run prepare-required-field.mjs first: the field must be required on Task',
  );
  const recent = await api('/search/jql', 'POST', {
    jql: `project = ${key} ORDER BY created DESC`,
    fields: ['summary'],
    maxResults: 1,
  });
  const startKey = recent?.issues?.[0]?.key;
  assert.ok(startKey, 'No work item to start Create from');

  browser = await chromium.launch({ channel: 'chrome', headless: true });

  /** Waits until Jira's Create metadata for a Task says the field is (or isn't) required. */
  async function createRequires(required) {
    await expect(async () => {
      const meta = await api(`/issue/createmeta/${key}/issuetypes/${task.id}?maxResults=200`);
      const offered = (meta?.fields ?? meta?.values ?? []).find((f) => f.fieldId === field.id);
      expect(offered?.required).toBe(required);
    }).toPass({ timeout: 120_000, intervals: [5000] });
  }

  /** Finds the created work item with this summary, if any (search lags behind Create). */
  async function created(summary) {
    let found;
    await expect(async () => {
      const r = await api('/search/jql', 'POST', {
        jql: `project = ${key} AND summary ~ "\\"${summary}\\""`,
        fields: ['summary', field.id],
        maxResults: 5,
      });
      found = (r?.issues ?? []).filter((i) => i.fields.summary === summary);
      expect(found.length).toBeGreaterThan(0);
    })
      .toPass({ timeout: 30_000, intervals: [3000] })
      .catch(() => {});
    return found ?? [];
  }

  /** Opens Create in the space with a Task, fills the summary, and clicks Create. */
  async function attempt(phase) {
    // A fresh context per phase, so no form configuration Jira cached in the page carries over.
    const context = await browser.newContext({
      storageState: `${target.authDirectory}/member.json`,
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const dialog = page.getByRole('dialog', { name: /^Create/ });
    const summary = `${markers.acceptance(app, 'required create')} ${phase} ${Date.now()}`;
    await page.goto(`${target.site}/browse/${startKey}`);
    await page.getByRole('banner').getByRole('button', { name: 'Create', exact: true }).click();
    await expect(
      dialog.getByRole('button', { name: new RegExp(`^Space: .*\\(${key}\\)$`) }),
    ).toBeVisible({ timeout: 30_000 });
    const type = dialog.getByRole('button', { name: 'Type: Task', exact: true });
    if (!(await type.isVisible())) {
      await dialog.getByRole('button', { name: /^Type: / }).click();
      await page.getByRole('menuitem', { name: 'Task', exact: true }).click();
    }
    await expect(type).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Summary', exact: true }).fill(summary);
    const message = dialog.getByText(/no active subscription/);
    await message.scrollIntoViewIfNeeded({ timeout: 60_000 });
    await expect(message).toBeVisible({ timeout: 60_000 });
    const record = {
      editor: (await message.innerText()).trim(),
      pickers: await dialog.getByRole('combobox', { name: 'Date', exact: true }).count(),
    };
    await page.screenshot({ path: `${out}${phase}-before.png` });
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    // Either the dialog closes (created) or Jira keeps it open with its validation.
    await Promise.race([
      dialog.waitFor({ state: 'hidden', timeout: 20_000 }),
      dialog
        .getByText(/is required/)
        .first()
        .waitFor({ timeout: 20_000 }),
    ]).catch(() => {});
    await page.waitForTimeout(2000);
    record.dialogOpen = await dialog.isVisible();
    if (record.dialogOpen) {
      record.validation = await dialog.getByText(/is required/).allInnerTexts();
      await page.screenshot({ path: `${out}${phase}-after.png` });
      writeFileSync(`${out}${phase}-after.yml`, await dialog.ariaSnapshot());
      // The form has no Cancel; Close asks whether to discard the entry.
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await page
        .getByRole('button', { name: /^(Discard|Yes, discard)/ })
        .click({ timeout: 10_000 })
        .catch(() => {});
      await expect(dialog).toBeHidden({ timeout: 15_000 });
    } else await page.screenshot({ path: `${out}${phase}-after.png` });
    const items = await created(summary);
    record.created = items.map((i) => ({ key: i.key, value: i.fields[field.id] ?? null }));
    for (const item of items)
      await step(`delete created ${item.key}`, () => api(`/issue/${item.id}`, 'DELETE'));
    await context.close();
    result.phases[phase] = record;
    save();
    console.log(phase, JSON.stringify(record));
  }

  await attempt('required');
  await step('make field optional on Task', () =>
    setRequired(api, schemeId, field.id, task.id, false),
  );
  try {
    await createRequires(false);
    await attempt('optional');
  } finally {
    await step('make field required on Task again', () =>
      setRequired(api, schemeId, field.id, task.id, true),
    );
  }
  assert.ok(requiredOn(await fieldParameters(api, schemeId, field.id), task.id), 'Required again');
  result.finished = new Date().toISOString();
  state.lastResult = result;
  save();
  writeFileSync(`${out}result.json`, `${JSON.stringify(result, null, 2)}\n`);
} finally {
  await browser?.close();
  await lease.release();
  await request.dispose();
}
