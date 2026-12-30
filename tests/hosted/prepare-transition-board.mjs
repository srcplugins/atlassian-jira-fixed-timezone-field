// Creates once, or verifies, what the transition-screen and board-card journeys need in the
// main fixture space, all of it marked and used by that space only:
// - a transition screen holding the prepared field ("<space key>: <marker> transition screen");
// - a workflow copied from the space's own simplified workflow (the same statuses, and the same
//   transitions with their conditions) plus one transition, "Schedule window" (Backlog to
//   Selected for Development), showing that screen; and a workflow scheme using it for every
//   work type;
// - the space switched to that scheme (same statuses, so no work item moves), after checking that
//   neither the scheme nor the workflow is used by any other space;
// - the field shown on the cards of the space's board (the board's View settings → Show fields,
//   Jira's own page: no API sets it), after checking that the board shows only that space.
// Each step first checks Jira and runs only when it is missing; intent is journaled before every
// write and an unresolved write stops the next run for inspection. The journal keeps the space's
// original workflow scheme, and so does a property on the space for a machine without the
// journal: FIXED_TIMEZONE_RESTORE=1 switches the space back to it (the marked screen, workflow,
// scheme and card field stay, unused, until removed by hand).
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-transition-board.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { client, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import { activeTarget, isMarker, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, fieldName, markedFields, spaceKey } from './support/field.mjs';
import { openJournal } from './support/journal.mjs';
import { holdSite } from './support/lease.mjs';
import {
  boardOf,
  dismissAnnouncements,
  transitionName,
  workflowNames,
} from './support/workflow.mjs';

const restore = process.env.FIXED_TIMEZONE_RESTORE === '1';
assert.ok(
  process.env.FIXED_TIMEZONE_PREPARE === '1' || restore,
  'Explicit fixture preparation required',
);
const target = activeTarget();
const key = spaceKey();
const { state, save, step } = openJournal(`fixed-timezone-field-${key}-workflow`, { app, key });
const request = await tokenRequest();
const api = client(request);
const release = await holdSite(api, 'prepare transition board');
const names = workflowNames();
const description = `${markers.acceptance(app, 'workflow fixture')}. Used by ${key} only. Synthetic data only.`;
const originalProperty = `/project/${key}/properties/${markers.namespace}.fixed-timezone-original-workflow-scheme`;
let browser;
let page;

/**
 * Starts Jira's switch of the space's workflow scheme and waits for its task to finish. Jira
 * answers 303 with the task's address, which the v3 client treats as a failure, so this request
 * is made directly.
 */
async function switchScheme(projectId, schemeId) {
  const response = await request.fetch(`${target.site}/rest/api/3/workflowscheme/project/switch`, {
    method: 'POST',
    data: {
      projectId: String(projectId),
      targetSchemeId: String(schemeId),
      mappingsByIssueTypeOverride: [],
    },
    timeout: 30000,
    maxRedirects: 0,
  });
  if (![200, 303].includes(response.status()))
    throw Object.assign(Error(`Workflow scheme switch refused (HTTP ${response.status()})`), {
      definitiveRejection: [400, 401, 403].includes(response.status()),
    });
  // The space's scheme is what decides: some sites' task reads never report the switch complete
  // although it has landed. The task only stops the wait early when Jira says it failed.
  const taskId = response.headers().location?.match(/\/task\/(\d+)/)?.[1];
  await expect(async () => {
    if (taskId) {
      const task = await api(`/task/${taskId}`).catch(() => null);
      if (['FAILED', 'CANCELLED', 'DEAD'].includes(task?.status))
        throw Error(`Workflow scheme switch ${task.status}`);
    }
    expect(String((await schemeOf(projectId)).id)).toBe(String(schemeId));
  }).toPass({ timeout: 180_000, intervals: [2000] });
}
/** A workflow rule tree without Jira's own rule IDs, which a new workflow gets afresh. */
const withoutIds = (value) =>
  Array.isArray(value)
    ? value.map(withoutIds)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([name]) => name !== 'id')
            .map(([name, item]) => [name, withoutIds(item)]),
        )
      : value;
const schemeOf = async (projectId) =>
  (await api(`/workflowscheme/project?projectId=${projectId}`)).values[0].workflowScheme;

try {
  const project = await api(`/project/${key}`);
  assert.ok(
    isMarker(project?.description, markers.browserProject(app)) && project.style === 'classic',
    `Marked fixture space ${key} required; run forge-test prepare`,
  );
  const current = await schemeOf(project.id);

  // The space's original workflow scheme, from the journal or, when this machine has none, from
  // the space's own property (Jira answers 404 when the space doesn't have it).
  const recorded = async () => {
    try {
      return (await api(originalProperty))?.value?.schemeId;
    } catch (error) {
      if (error.status === 404) return undefined;
      throw error;
    }
  };
  if (restore) {
    const original = state.originalSchemeId ?? (await recorded());
    assert.ok(original, 'No original workflow scheme in the journal or the space');
    if (String(current.id) !== String(original)) {
      await step('restore original workflow scheme', () => switchScheme(project.id, original));
      console.log(`${key} uses its original workflow scheme again`);
    }
  } else {
    const [field, ...extra] = await markedFields(api);
    assert.ok(field && !extra.length, 'Run prepare-field.mjs first: exactly one marked field');

    // The transition screen.
    const findScreen = async () =>
      (
        await api(`/screens?queryString=${encodeURIComponent(names.screen)}&maxResults=50`)
      ).values.find((s) => s.name === names.screen);
    let screen = await findScreen();
    if (!screen) {
      await step('create transition screen', () =>
        api('/screens', 'POST', { name: names.screen, description }),
      );
      screen = await findScreen();
      assert.ok(screen, 'Created screen not found');
    }
    assert.ok(isMarker(screen.description, description), 'Transition screen marker differs');
    state.screenId = String(screen.id);
    const tabs = await api(`/screens/${screen.id}/tabs`);
    const onScreen = async () =>
      (await api(`/screens/${screen.id}/tabs/${tabs[0].id}/fields`)).some((f) => f.id === field.id);
    if (!(await onScreen())) {
      await step('add field to transition screen', () =>
        api(`/screens/${screen.id}/tabs/${tabs[0].id}/fields`, 'POST', { fieldId: field.id }),
      );
      assert.ok(await onScreen(), 'Field not on the transition screen');
    }
    save();

    // The workflow: the space's simplified workflow plus the screen transition.
    // The bulk read answers 404 when no workflow has the name.
    const findWorkflow = async () => {
      try {
        return (
          await api('/workflows?expand=values.transitions', 'POST', {
            workflowNames: [names.workflow],
          })
        )?.workflows?.[0];
      } catch (error) {
        if (error.status === 404) return undefined;
        throw error;
      }
    };
    // The space's own workflow: the default of its original scheme (its current one until the
    // switch below).
    const original = state.originalSchemeId ?? (await recorded());
    const own =
      original && String(original) !== String(current.id)
        ? await api(`/workflowscheme/${original}`)
        : current;
    assert.ok(own.id !== undefined && !own.issueTypeMappings?.length, 'Unexpected scheme');
    const source = await api('/workflows?expand=values.transitions', 'POST', {
      workflowNames: [own.defaultWorkflow],
    });
    const base = source.workflows[0];
    let workflow = await findWorkflow();
    if (!workflow) {
      const byName = Object.fromEntries(source.statuses.map((s) => [s.name, s.statusReference]));
      assert.ok(byName.Backlog && byName['Selected for Development'], 'Unexpected statuses');
      const transitions = base.transitions.map((t) => ({
        id: t.id,
        type: t.type,
        name: t.name,
        description: t.description,
        toStatusReference: t.toStatusReference,
        links: t.links,
        properties: t.properties,
        actions: t.actions.map(({ ruleKey, parameters }) => ({ ruleKey, parameters })),
        validators: t.validators.map(({ ruleKey, parameters }) => ({ ruleKey, parameters })),
        ...(t.conditions ? { conditions: withoutIds(t.conditions) } : {}),
        triggers: [],
      }));
      const nextId = String(Math.max(...transitions.map((t) => Number(t.id))) + 10);
      transitions.push({
        id: nextId,
        type: 'DIRECTED',
        name: transitionName,
        description: 'Shows the transition screen with the fixed-timezone field.',
        toStatusReference: byName['Selected for Development'],
        links: [{ fromStatusReference: byName.Backlog, fromPort: 0, toPort: 0 }],
        properties: {},
        actions: [],
        validators: [],
        triggers: [],
        transitionScreen: {
          ruleKey: 'system:transition-screen',
          parameters: { screenId: String(screen.id) },
        },
      });
      const payload = {
        scope: { type: 'GLOBAL' },
        statuses: source.statuses.map(({ id, name, statusCategory, statusReference }) => ({
          id,
          name,
          statusCategory,
          statusReference,
        })),
        workflows: [
          {
            name: names.workflow,
            description,
            statuses: base.statuses.map(({ statusReference, properties }) => ({
              statusReference,
              properties,
            })),
            transitions,
          },
        ],
      };
      const validation = await api('/workflows/create/validation', 'POST', { payload });
      assert.deepEqual(validation?.errors ?? [], [], 'Jira refused the workflow');
      await step('create workflow', () => api('/workflows/create', 'POST', payload));
      workflow = await findWorkflow();
      assert.ok(workflow, 'Created workflow not found');
    }
    // The copied transitions keep the source's conditions (who may use each one).
    const conditions = (w) =>
      Object.fromEntries(w.transitions.map((t) => [t.id, withoutIds(t.conditions ?? null)]));
    const copied = conditions(workflow);
    for (const [id, expected] of Object.entries(conditions(base)))
      assert.deepEqual(
        copied[id],
        expected,
        `Transition ${id}'s conditions differ from the source`,
      );
    assert.ok(isMarker(workflow.description, description), 'Workflow marker differs');
    const screenTransition = workflow.transitions.find((t) => t.name === transitionName);
    assert.equal(
      String(screenTransition?.transitionScreen?.parameters?.screenId),
      String(screen.id),
      'The workflow has no transition showing the screen',
    );
    state.workflowId = workflow.id;
    save();

    // The workflow scheme.
    const findScheme = async () => {
      for (let startAt = 0; startAt < 2000; startAt += 50) {
        const batch = await api(`/workflowscheme?startAt=${startAt}&maxResults=50`);
        const found = batch.values.find((s) => s.name === names.scheme);
        if (found || batch.isLast) return found;
      }
    };
    let scheme = await findScheme();
    if (!scheme) {
      await step('create workflow scheme', () =>
        api('/workflowscheme', 'POST', {
          name: names.scheme,
          description,
          defaultWorkflow: names.workflow,
        }),
      );
      scheme = await findScheme();
      assert.ok(scheme, 'Created workflow scheme not found');
    }
    assert.ok(
      isMarker(scheme.description, description) &&
        scheme.defaultWorkflow === names.workflow &&
        !Object.keys(scheme.issueTypeMappings ?? {}).length,
      'Workflow scheme differs',
    );
    state.schemeId = String(scheme.id);
    save();

    // Only the space may use the scheme and the workflow.
    const schemeUsers = await api(`/workflowscheme/${scheme.id}/projectUsages`);
    const usedBy = (schemeUsers?.projects?.values ?? []).map((p) => String(p.id));
    assert.ok(
      usedBy.every((id) => id === String(project.id)),
      'The workflow scheme is used by another space',
    );
    const workflowSchemes = await api(`/workflow/${workflow.id}/workflowSchemes`);
    assert.ok(
      (workflowSchemes?.workflowSchemes?.values ?? []).every(
        (s) => String(s.id) === state.schemeId,
      ),
      'The workflow is used by another workflow scheme',
    );
    if (String(current.id) !== state.schemeId) {
      state.originalSchemeId ??= String(current.id);
      save();
    }
    // The original scheme is kept on the space as well, so a restore works from any machine.
    if (state.originalSchemeId && String(await recorded()) !== state.originalSchemeId)
      await step('record original workflow scheme on the space', () =>
        api(originalProperty, 'PUT', { schemeId: state.originalSchemeId }),
      );
    if (String(current.id) !== state.schemeId) {
      await step('switch space to workflow scheme', () => switchScheme(project.id, scheme.id));
      assert.equal(String((await schemeOf(project.id)).id), state.schemeId, 'Switch not applied');
      console.log(`${key} uses the marked workflow scheme`);
    }

    // The board's card layout.
    const board = await boardOf(request, project);
    state.boardId = String(board.id);
    save();
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({
      storageState: target.auth,
      viewport: { width: 1440, height: 1000 },
    });
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    await dismissAnnouncements(page);
    await page.goto(`${target.site}/jira/software/c/projects/${key}/boards/${board.id}`);
    const settings = page.getByRole('dialog', { name: 'View settings' });
    const shown = settings.getByRole('group', { name: 'Show fields' });
    // An announcement that opens after the board closes the panel, so it opens again until shown.
    const openSettings = () =>
      expect(async () => {
        if (!(await settings.isVisible()))
          await page.getByRole('button', { name: 'View settings', exact: true }).click();
        await expect(shown.getByRole('listitem').first()).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 90_000, intervals: [1000] });
    await openSettings();
    const onCards = () => shown.getByRole('listitem').filter({ hasText: fieldName() });
    if (!(await onCards().count())) {
      await step('show field on board cards', async () => {
        // The list loads when the search box opens; a typed name finds nothing until then.
        const option = page.getByRole('option', { name: fieldName(), exact: true });
        try {
          await shown.getByRole('combobox', { name: 'Search fields' }).click();
          await expect(option).toBeVisible({ timeout: 30_000 });
        } catch (error) {
          throw Object.assign(error, { definitiveRejection: true });
        }
        // The page shows the choice at once; Jira saves it with a request of its own.
        const saved = page.waitForResponse(
          (r) => /operation=CardFieldsSettingsSet/.test(r.url()) && r.ok(),
          { timeout: 30_000 },
        );
        await option.click();
        await saved;
        await page.reload();
        await openSettings();
        await expect(onCards()).toHaveCount(1, { timeout: 30_000 });
      });
      console.log(`Field shown on board ${board.id}'s cards`);
    }
    state.verified = new Date().toISOString();
    save();
    console.log(
      `Prepared: screen ${screen.id}, workflow ${workflow.id}, scheme ${scheme.id}, board ${board.id} cards`,
    );
  }
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${target.directory}/fixed-timezone-workflow-failure.png` });
    writeFileSync(
      `${target.directory}/fixed-timezone-workflow-failure.yml`,
      await page.locator('body').ariaSnapshot(),
    );
  }
  throw error;
} finally {
  await release();
  await browser?.close();
  await request.dispose();
}
