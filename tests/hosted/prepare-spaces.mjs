// Creates once, or verifies, the marked spaces of the other supported space types (support/
// spaces.mjs) and puts the prepared field (prepare-field.mjs, run first) where a Jira or space
// administrator would:
// - company-managed Business and Service: a context limited to the space (UTC until a journey
//   sets it) and the field on the work type's Create, Edit and View screens, all the space's own;
// - team-managed Software and Business: the field added in Space settings → Fields and placed on
//   the work type's layout through Jira's own pages (no API places it). These spaces resolve to
//   the field's global context, so their zone is the global context's.
// A team-managed Business space has no REST template, so it is created through Jira's own Create
// space flow and then given its marker description. Each step first checks Jira and runs only
// when it is missing; intent is journaled before every write, and an unresolved write stops the
// next run for inspection. The spaces are persistent, like the other prepared spaces.
//   FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-spaces.mjs [fixture name...]
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { client, tokenRequest } from '@srcplugins/atlassian-forge-test-framework/jira';
import {
  activeTarget,
  fixtureProject,
  isMarker,
  markers,
  siteFor,
} from '@srcplugins/atlassian-forge-test-framework/core';
import { app, contexts, fieldName, markedFields, placeOnScreens } from './support/field.mjs';
import { openJournal } from './support/journal.mjs';
import { holdSite } from './support/lease.mjs';
import { spaceContextName, spaces } from './support/spaces.mjs';

assert.equal(process.env.FIXED_TIMEZONE_PREPARE, '1', 'Explicit fixture preparation required');
const target = activeTarget();
assert.equal(target.host, siteFor('primary'), 'The fixture spaces live on the primary site');
const chosen = process.argv.slice(2);
for (const name of chosen) assert.ok(spaces[name], `Unknown fixture space ${name}`);

const request = await tokenRequest();
const api = client(request);
const release = await holdSite(api, 'prepare spaces');
/** @type {import('@playwright/test').Browser | undefined} */
let browser;
/** @type {import('@playwright/test').Page | undefined} */
let page;
/** A signed-in admin page, opened once and only when a step needs Jira's own pages. */
async function adminPage(user) {
  if (page) return page;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    storageState: target.auth,
    viewport: { width: 1440, height: 1000 },
  });
  assert.equal((await client(context.request)('/myself')).accountId, user.accountId);
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  return page;
}
/** Marks a failure before the one click that may write: nothing changed. */
const unchanged = (error) => Object.assign(error, { definitiveRejection: true });

try {
  const user = await api('/myself');
  const [field, ...extra] = await markedFields(api);
  assert.ok(field && !extra.length, 'Run prepare-field.mjs first: exactly one marked field');

  for (const [fixture, space] of Object.entries(spaces)) {
    if (chosen.length && !chosen.includes(fixture)) continue;
    const key = fixtureProject(fixture);
    const marker = markers.browserProject(fixture);
    const { state, save, step } = openJournal(`fixed-timezone-field-${key}`, { app, key, fixture });

    // The space.
    let project = await api(`/project/${key}`);
    if (!project && space.template) {
      await step('create space', () =>
        api('/project', 'POST', {
          key,
          name: markers.browserProjectName(fixture),
          description: marker,
          projectTypeKey: space.type,
          projectTemplateKey: space.template,
          leadAccountId: user.accountId,
          assigneeType: 'UNASSIGNED',
        }),
      );
      project = await api(`/project/${key}`);
    } else if (!project) {
      const p = await adminPage(user);
      await step('create space in Jira', async () => {
        try {
          await p.goto(`${target.site}/jira/projects`);
          // On a new site Jira first sends an administrator to its welcome page; Show all spaces
          // goes on to the spaces list (an onboarding preference only).
          // The sidebar and the spaces list each have a Create space button; both open the flow.
          const create = p.getByRole('button', { name: 'Create space', exact: true }).first();
          const welcome = p.getByRole('link', { name: 'Show all spaces', exact: true });
          await expect(create.or(welcome).first()).toBeVisible({ timeout: 60_000 });
          if (await welcome.isVisible()) await welcome.click();
          await create.click();
          await p.getByRole('button', { name: space.uiTemplate.category, exact: true }).click();
          await p.getByRole('button', { name: space.uiTemplate.name, exact: true }).click();
          const setup = p.getByRole('region', { name: 'Space setup' });
          await setup
            .getByRole('textbox', { name: 'Name' })
            .fill(markers.browserProjectName(fixture));
          await expect(setup.getByText('Team-managed', { exact: true })).toBeVisible();
          const keyBox = setup.getByRole('textbox', { name: 'Key' });
          await keyBox.fill(key);
          await expect(keyBox).toHaveValue(key);
          // Next does nothing while Jira is still checking the name and key. Some sites keep
          // requests going on this page, so network idle is waited for only so long.
          await p.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
          await p.waitForTimeout(5000);
        } catch (error) {
          throw unchanged(error);
        }
        await p.getByRole('button', { name: 'Next', exact: true }).click();
        // Next creates the space; the second step offers to invite people, which is skipped.
        const skip = p.getByRole('button', { name: "I'll do this later", exact: true });
        await expect(async () => {
          if (await api(`/project/${key}`)) return;
          if (await skip.first().isVisible()) await skip.first().click();
          throw Error('Space not created yet');
        }).toPass({ timeout: 90_000 });
      });
      project = await api(`/project/${key}`);
      assert.ok(project, 'Created space not found');
    }
    // A space this journal created in Jira's own flow gets its marker afterwards.
    const createdHere = state.steps.some(
      (e) => e.name === 'create space in Jira' && e.status === 'done',
    );
    if (project && createdHere && !isMarker(project.description, marker)) {
      assert.equal(project.name, markers.browserProjectName(fixture), 'Space name differs');
      await step('mark space', () => api(`/project/${key}`, 'PUT', { description: marker }));
      project = await api(`/project/${key}`);
    }
    assert.ok(
      isMarker(project?.description, marker) &&
        project.key === key &&
        project.style === space.style &&
        project.projectTypeKey === space.type,
      `Space ownership mismatch ${key}`,
    );
    state.id = project.id;
    save();

    // The API account in the space's administrator role, so fixture runs can delete their work
    // items ("Administrators" in company-managed spaces, "Administrator" in team-managed ones).
    const roles = await api(`/project/${project.id}/role`);
    const roleId = (roles.Administrators ?? roles.Administrator)?.match(/\/role\/(\d+)$/)?.[1];
    assert.ok(roleId, 'Expected administrator role missing');
    const inRole = async () =>
      (await api(`/project/${project.id}/role/${roleId}`)).actors.some(
        (a) => a.actorUser?.accountId === user.accountId,
      );
    if (!(await inRole())) {
      await step('administrator role', () =>
        api(`/project/${project.id}/role/${roleId}`, 'POST', { user: [user.accountId] }),
      );
      assert.ok(await inRole(), 'Administrator assignment unverified');
    }

    const types =
      space.style === 'classic'
        ? project.issueTypes
        : await api(`/issuetype/project?projectId=${project.id}`);
    const type = types.find((t) => t.name === space.workType && !t.subtask);
    assert.ok(type, `${key} has no ${space.workType} work type`);
    state.typeId = type.id;

    if (space.style === 'classic') {
      let own = (await contexts(api, field.id)).find((c) => c.name === spaceContextName(key));
      if (!own) {
        await step('create space context', () =>
          api(`/field/${field.id}/context`, 'POST', {
            name: spaceContextName(key),
            projectIds: [project.id],
            issueTypeIds: [],
          }),
        );
        own = (await contexts(api, field.id)).find((c) => c.name === spaceContextName(key));
        assert.ok(own, 'Created context not found');
      }
      state.contextId = String(own.id);
      state.screenIds = await placeOnScreens(api, project, type, field.id, step);
    } else {
      const created = async () =>
        (
          (await api(`/issue/createmeta/${project.id}/issuetypes/${type.id}?maxResults=200`))
            ?.fields ?? []
        ).some((f) => f.fieldId === field.id);
      if (!(await created())) {
        const p = await adminPage(user);
        const settings = `${target.site}/jira/${space.product}/projects/${key}/settings`;
        const rowName = new RegExp(`^${fieldName()} `);
        const inSpace = () => p.getByRole('table').getByRole('row', { name: rowName });
        await p.goto(`${settings}/fields`);
        await expect(p.getByRole('table').getByRole('row').nth(1)).toBeVisible();
        if (!(await inSpace().count()))
          await step('add field to space', async () => {
            try {
              await p.getByRole('button', { name: 'Add field' }).click();
              const panel = p.getByRole('region', { name: 'Add fields' });
              await panel.getByRole('textbox', { name: 'Search fields' }).fill(fieldName());
              // A checkbox is named "<field type> field <name>. <description>".
              await panel.getByRole('checkbox', { name: ` field ${fieldName()}.` }).check();
            } catch (error) {
              throw unchanged(error);
            }
            await p.getByRole('button', { name: /^Add 1 field$/ }).click();
            await expect(inSpace()).toBeVisible();
          });
        // The work type's layout lists a field just added to the space after a while.
        const offered = p
          .getByRole('complementary')
          .getByRole('listitem')
          .filter({ hasText: fieldName() });
        await expect(async () => {
          await p.goto(`${settings}/issuetypes/${type.id}`);
          await p.getByRole('heading', { name: type.name, level: 1 }).waitFor();
          await expect(offered).toBeVisible({ timeout: 10_000 });
        }).toPass({ timeout: 120_000 });
        await step('place field on layout', async () => {
          try {
            await offered.dragTo(
              p
                .getByRole('main')
                .getByRole('listitem')
                .filter({ hasText: /^Summary/ }),
            );
          } catch (error) {
            throw unchanged(error);
          }
          await p.getByRole('button', { name: 'Save changes' }).click();
          await expect(async () => expect(await created()).toBe(true)).toPass({
            timeout: 60_000,
          });
        });
        console.log(`${key}: field placed on the ${type.name} layout`);
      }
    }
    state.verified = new Date().toISOString();
    save();
    console.log(`${key}: ${space.label} fixture ready (work type ${type.id})`);
  }
} catch (error) {
  // What Jira showed when a page step failed, beside the journals (no request data).
  if (page) {
    await page.screenshot({ path: `${target.directory}/fixed-timezone-spaces-failure.png` });
    writeFileSync(
      `${target.directory}/fixed-timezone-spaces-failure.yml`,
      await page.locator('body').ariaSnapshot(),
    );
  }
  throw error;
} finally {
  await release();
  await browser?.close();
  await request.dispose();
}
