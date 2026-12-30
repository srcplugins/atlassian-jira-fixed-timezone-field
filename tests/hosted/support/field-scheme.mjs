// The fixture space's marked field scheme (prepare-required-field.mjs): a clone of the space's
// own field scheme in which the prepared field is required on the Task work type. Jira's Field
// Schemes resource (/config/fieldschemes) answers several writes with 207 and a result per item,
// so each write here checks every result.
import { markers } from '@srcplugins/atlassian-forge-test-framework/core';
import { app, spaceKey } from './field.mjs';

/** The marked field scheme's name. */
export const fieldSchemeName = () => `${spaceKey()}: ${markers.acceptance(app, 'field scheme')}`;

/** Throws unless every per-item result of a Field Schemes write succeeded. */
function settled(response, what) {
  const results = response?.results ?? [];
  if (results.some((r) => r.success !== true))
    throw Object.assign(Error(`${what}: Jira refused part of the change`), {
      // A per-item refusal is Jira's answer, not an uncertain outcome.
      definitiveRejection: results.every((r) => r.success !== true),
    });
}

/** The ID of the field scheme the space `projectId` uses. */
export async function schemeOfProject(api, projectId) {
  const found = await api(`/config/fieldschemes/projects?projectId=${projectId}`);
  if (found?.values?.length !== 1) throw Error('Expected one field scheme for the space');
  return String(found.values[0].schemeId);
}

/** The field scheme named `name`, if any. */
export async function schemeNamed(api, name) {
  for (let startAt = 0; startAt < 1000; startAt += 100) {
    const page = await api(
      `/config/fieldschemes?query=${encodeURIComponent(name)}&startAt=${startAt}&maxResults=100`,
    );
    if (!Array.isArray(page?.values)) throw Error('Invalid field scheme list');
    const match = page.values.find((s) => s.name === name);
    if (match || page.isLast !== false) return match;
  }
  throw Error('Field scheme list too long');
}

/** The IDs of the spaces that use the scheme. */
export async function schemeProjects(api, schemeId) {
  const ids = [];
  for (let startAt = 0; startAt < 5000; startAt += 100) {
    const page = await api(
      `/config/fieldschemes/${schemeId}/projects?startAt=${startAt}&maxResults=100`,
    );
    if (!Array.isArray(page?.values)) throw Error('Invalid field scheme space list');
    ids.push(...page.values.map((p) => String(p.id)));
    if (page.isLast !== false) return ids;
  }
  throw Error('Field scheme space list too long');
}

/** The field's parameters in the scheme, or undefined when the scheme doesn't hold the field. */
export async function fieldParameters(api, schemeId, fieldId) {
  const found = await api(
    `/config/fieldschemes/${schemeId}/fields?fieldId=${encodeURIComponent(fieldId)}`,
  );
  return found?.values?.find((f) => f.fieldId === fieldId);
}

/** Whether the scheme makes the field required on the work type `workTypeId`. */
export function requiredOn(parameters, workTypeId) {
  const own = parameters?.workTypeParameters?.find(
    (p) => String(p.workTypeId) === String(workTypeId),
  );
  return (own?.isRequired ?? parameters?.parameters?.isRequired) === true;
}

/** Makes the field required (or optional) on one work type in the scheme. */
export async function setRequired(api, schemeId, fieldId, workTypeId, isRequired) {
  settled(
    await api('/config/fieldschemes/fields/parameters', 'PUT', {
      [fieldId]: [
        {
          schemeIds: [Number(schemeId)],
          workTypeParameters: [{ workTypeId: Number(workTypeId), isRequired }],
        },
      ],
    }),
    'Field parameters',
  );
}

/** Moves the space to the field scheme `schemeId`. */
export async function useScheme(api, projectId, schemeId) {
  settled(
    await api('/config/fieldschemes/projects', 'PUT', {
      [String(schemeId)]: { projectIds: [Number(projectId)] },
    }),
    'Field scheme association',
  );
}
