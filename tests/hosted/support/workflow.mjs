// The fixture space's marked workflow configuration and board (prepare-transition-board.mjs).
import { activeTarget, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, spaceKey } from './field.mjs';

/** The transition that shows the transition screen, from Backlog to Selected for Development. */
export const transitionName = 'Schedule window';

/** The marked names of the transition screen, workflow and workflow scheme. */
export const workflowNames = () => ({
  screen: `${spaceKey()}: ${markers.acceptance(app, 'transition screen')}`,
  workflow: `${spaceKey()}: ${markers.acceptance(app, 'workflow')}`,
  scheme: `${spaceKey()}: ${markers.acceptance(app, 'workflow scheme')}`,
});

/**
 * The fixture space's one board, verified to show that space only: its filter's JQL names the
 * space and nothing else. Jira Software's board API is outside the v3 client.
 */
export async function boardOf(request, project) {
  const agile = async (path) => {
    const response = await request.fetch(`${activeTarget().site}/rest/agile/1.0${path}`, {
      timeout: 30000,
      maxRedirects: 0,
    });
    if (!response.ok()) throw Error(`Board request failed (HTTP ${response.status()})`);
    return response.json();
  };
  const boards = (await agile(`/board?projectKeyOrId=${project.id}`)).values.filter(
    (b) => String(b.location?.projectId) === String(project.id),
  );
  if (boards.length !== 1) throw Error(`Expected one board in ${project.key}`);
  const { filter } = await agile(`/board/${boards[0].id}/configuration`);
  const response = await request.fetch(`${activeTarget().site}/rest/api/3/filter/${filter.id}`, {
    timeout: 30000,
    maxRedirects: 0,
  });
  const { jql } = await response.json();
  if (!new RegExp(`^project = "?${project.key}"? ORDER BY`, 'i').test(jql ?? ''))
    throw Error(`Board ${boards[0].id} shows more than ${project.key}`);
  return boards[0];
}

/**
 * Closes Jira's "Welcoming agentic teammates" modal (since 2026-12-08) whenever it covers what
 * the page clicks or checks. It opens once per account, after the board view, and its blanket
 * takes every click; opening it also closes an open View settings panel.
 */
export async function dismissAnnouncements(page) {
  const modal = page.getByRole('dialog').filter({ hasText: /welcoming agentic teammates/i });
  await page.addLocatorHandler(modal, async () => {
    const done = modal.getByRole('button', { name: /^(close|dismiss|got it|ok|done|skip)\b/i });
    if (await done.first().isVisible()) await done.first().click();
    else await page.keyboard.press('Escape');
  });
}
