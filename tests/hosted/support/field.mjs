// The persistent marked field the journeys use: a field of the app's type with a context for the
// fixture space, on that space's Task screen (prepare-field.mjs creates it once). Journeys set
// the context's zone and the field's values on their own work items; nothing else changes.
import { fixtureProject, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { installation } from '@srcplugins/atlassian-forge-test-framework/jira';

export const app = 'fixed-timezone-field';
export const fieldName = () => markers.acceptance(app, 'field');
export const contextName = () => markers.acceptance(app, 'space context');
/** The Jira key of the app's field type in the installation under test. */
export function typeKey() {
  const { appId, environmentId } = installation(app);
  return `ari:cloud:ecosystem::extension/${appId}/${environmentId}/static/fixed-timezone-datetime`;
}
export const spaceKey = () => fixtureProject(app);

/** The marked fields of the app's type; a prepared site has exactly one. */
export async function markedFields(api) {
  const found = await api(
    `/field/search?type=custom&query=${encodeURIComponent(fieldName())}&maxResults=50`,
  );
  if (!Array.isArray(found?.values) || found.isLast === false) throw Error('Invalid field search');
  return found.values.filter((f) => f.name === fieldName() && f.schema?.custom === typeKey());
}

/** The field's contexts: the global one Jira made and the fixture space's own. */
export async function contexts(api, fieldId) {
  const found = await api(`/field/${fieldId}/context?maxResults=50`);
  if (!Array.isArray(found?.values) || found.isLast === false) throw Error('Invalid context list');
  return found.values;
}

/** Every configuration of the field, by context ID. */
export async function configurations(api, fieldId) {
  const found = await api(`/app/field/${fieldId}/context/configuration?maxResults=100`);
  if (!Array.isArray(found?.values) || found.isLast === false)
    throw Error('Invalid configuration list');
  return new Map(found.values.map((v) => [String(v.fieldContextId), v]));
}

/**
 * The prepared field, verified: its marked name and the app's type, a context marked for the
 * fixture space and limited to it, and a place on the space's Task screen.
 */
export async function fixtureField(api) {
  const fields = await markedFields(api);
  if (fields.length !== 1)
    throw Error(
      'Prepared field missing: run FIXED_TIMEZONE_PREPARE=1 node tests/hosted/prepare-field.mjs',
    );
  const field = fields[0];
  const project = await api(`/project/${spaceKey()}`);
  const own = (await contexts(api, field.id)).filter((c) => c.name === contextName());
  if (own.length !== 1 || own[0].isGlobalContext) throw Error('Fixture space context missing');
  const scope = await api(`/field/${field.id}/context/projectmapping?contextId=${own[0].id}`);
  if (
    !Array.isArray(scope?.values) ||
    scope.values.length !== 1 ||
    String(scope.values[0].projectId) !== String(project.id)
  )
    throw Error('Fixture context is not limited to the fixture space');
  return { id: field.id, contextId: String(own[0].id), project };
}

/** The ID of the field's global context, the one team-managed spaces resolve to. */
export async function globalContextId(api, fieldId) {
  const global = (await contexts(api, fieldId)).filter((c) => c.isGlobalContext);
  if (global.length !== 1) throw Error('Expected one global context');
  return String(global[0].id);
}

/** The ID of the context named `name`, which must be limited to the space `projectId`. */
export async function limitedContextId(api, fieldId, name, projectId) {
  const own = (await contexts(api, fieldId)).filter((c) => c.name === name);
  if (own.length !== 1 || own[0].isGlobalContext) throw Error(`Context ${name} missing`);
  const scope = await api(`/field/${fieldId}/context/projectmapping?contextId=${own[0].id}`);
  if (scope?.values?.length !== 1 || String(scope.values[0].projectId) !== String(projectId))
    throw Error(`Context ${name} is not limited to its space`);
  return String(own[0].id);
}

/**
 * Sets the zone of a context through Jira's REST resource as the administrator, as the
 * context configuration screen does through view.submit. `undefined` removes the configuration.
 */
export async function setZone(api, fieldId, contextId, configuration) {
  const current = (await configurations(api, fieldId)).get(String(contextId));
  if (!current) throw Error('Context configuration entry missing');
  await api(`/app/field/${fieldId}/context/configuration`, 'PUT', {
    configurations: [
      configuration === undefined ? { id: current.id } : { id: current.id, configuration },
    ],
  });
  const after = (await configurations(api, fieldId)).get(String(contextId));
  if (JSON.stringify(after?.configuration) !== JSON.stringify(configuration))
    throw Error('Context configuration did not change as requested');
}

/**
 * Places the field on the Create, Edit and View screens of a company-managed space's work type,
 * as the space's screen schemes map them, sending each missing placement through the journal's
 * `step`. Every screen must be the space's own (named "<key>: …"). Returns the screen IDs.
 */
export async function placeOnScreens(api, project, type, fieldId, step) {
  const schemes = await api(`/issuetypescreenscheme/project?projectId=${project.id}`);
  const schemeId = schemes?.values?.[0]?.issueTypeScreenScheme?.id;
  if (!schemeId || schemes.values.length !== 1) throw Error('Expected one work type screen scheme');
  const mappings = (await api(`/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=${schemeId}`))
    .values;
  const mapping =
    mappings.find((m) => m.issueTypeId === type.id) ??
    mappings.find((m) => m.issueTypeId === 'default');
  const screenScheme = (await api(`/screenscheme?id=${mapping.screenSchemeId}`)).values[0];
  const screenIds = [...new Set(Object.values(screenScheme.screens))];
  for (const screenId of screenIds) {
    const screen = (await api(`/screens?id=${screenId}`)).values[0];
    if (!screen?.name?.startsWith(`${project.key}:`))
      throw Error(`Screen ${screenId} isn't the space ${project.key}'s own`);
    const tabs = await api(`/screens/${screenId}/tabs`);
    let placed = false;
    for (const tab of tabs)
      if ((await api(`/screens/${screenId}/tabs/${tab.id}/fields`)).some((f) => f.id === fieldId))
        placed = true;
    if (!placed) {
      await step(`add field to screen ${screenId}`, () =>
        api(`/screens/${screenId}/tabs/${tabs[0].id}/fields`, 'POST', { fieldId }),
      );
      console.log(`Field placed on screen ${screenId}`);
    }
  }
  return screenIds;
}
