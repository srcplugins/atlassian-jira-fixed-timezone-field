// The marked spaces of the other supported space types, beside the company-managed Software
// main fixture space: team-managed Software, company- and team-managed Business, and a company-managed
// Jira Service Management space (agent view). prepare-spaces.mjs creates or verifies them. Each is
// a framework fixture profile, so journeys open runs there with test.use({ fixtureProfile }).
import { fixtureProject, markers, siteFor } from '@srcplugins/atlassian-forge-test-framework/core';
import { registerProfile } from '@srcplugins/atlassian-forge-test-framework/jira';
import { app } from './field.mjs';

/**
 * By fixture name (its key is under `fixtures.projects`): the product type, the style, the
 * template a REST create uses (none: Jira's own Create space flow), the work type the journeys
 * use, and the page path of the product's space pages.
 */
export const spaces = {
  'fixed-timezone-team': {
    label: 'team-managed Software',
    type: 'software',
    style: 'next-gen',
    template: 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban',
    workType: 'Task',
    product: 'software',
  },
  'fixed-timezone-business': {
    label: 'company-managed Business',
    type: 'business',
    style: 'classic',
    template: 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking',
    workType: 'Task',
    product: 'core',
  },
  'fixed-timezone-business-team': {
    label: 'team-managed Business',
    type: 'business',
    style: 'next-gen',
    template: null,
    uiTemplate: { category: 'Work management', name: 'Task tracking' },
    workType: 'Task',
    product: 'core',
  },
  'fixed-timezone-service': {
    label: 'company-managed Service',
    type: 'service_desk',
    style: 'classic',
    template: 'com.atlassian.servicedesk:company-managed-general-service-project',
    workType: 'Task',
    product: 'servicedesk',
  },
};

/** The context a company-managed space of another type gets, limited to that space. */
export const spaceContextName = (key) => markers.acceptance(app, `space context ${key}`);

for (const [fixture, space] of Object.entries(spaces))
  registerProfile(fixture, {
    project: () => fixtureProject(fixture),
    marker: () => markers.browserProject(fixture),
    allow: ({ app: fixtureApp, host }) => {
      if (fixtureApp !== app || host !== siteFor('primary'))
        throw Error(`The ${space.label} fixture is for ${app} on the primary site`);
    },
    missing: `Marked ${space.label} space required; run FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-spaces.mjs.`,
    style: space.style,
    type: space.type,
  });
