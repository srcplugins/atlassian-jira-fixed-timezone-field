import { UserError, requireEmptyPayload } from './shared/jira.mjs';
import { isRecord } from './shared/response.mjs';
import type { Target } from './integration';
import { configurationOf, zoneOf } from './zone';
export { UserError };

interface Jira {
  canBrowse(target: Target): Promise<boolean>;
  configurations(fieldId: string, target: Target): Promise<unknown[]>;
}

const id = /^[1-9]\d{0,17}$/;
const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/**
 * The field and the work item (or, on Create, the space and work type) from the editor's
 * invocation context, which Forge supplies; never from the payload.
 */
function editorContext(context: unknown): { fieldId: string; target: Target } {
  const extension = isRecord(context) && isRecord(context.extension) ? context.extension : {};
  const fieldId = text(extension.fieldId);
  const issue = isRecord(extension.issue) ? extension.issue : {};
  const project = isRecord(extension.project) ? extension.project : {};
  const issueType = isRecord(extension.issueType) ? extension.issueType : {};
  const issueId = text(issue.id);
  const projectId = text(project.id);
  const issueTypeId = text(issue.typeId) || text(issueType.id);
  const signedIn =
    isRecord(context) && typeof context.accountId === 'string' && context.accountId.trim();
  if (!signedIn || !/^customfield_\d{1,18}$/.test(fieldId))
    throw new UserError('Open this field on a work item.');
  if (id.test(issueId)) return { fieldId, target: { issueId } };
  if (id.test(projectId) && id.test(issueTypeId))
    return { fieldId, target: { projectId, issueTypeId } };
  throw new UserError('Open this field on a work item.');
}

export function createService({ jira }: { jira: Jira }) {
  return {
    /** The zone of the field's context for the work item the editor is open on. */
    async zone(context: unknown, payload?: unknown) {
      const { fieldId, target } = editorContext(context);
      requireEmptyPayload(payload);
      if (!(await jira.canBrowse(target)))
        throw new UserError("You don't have permission to browse this work item.");
      const values = await jira.configurations(fieldId, target);
      if (values.length > 1) throw new UserError('Jira returned unreadable data.');
      const [value] = values;
      if (value !== undefined && !isRecord(value))
        throw new UserError('Jira returned unreadable data.');
      // `{ offsetMinutes }` or `{ zone }`: what the editor's readZone accepts.
      return configurationOf(zoneOf(value?.configuration));
    },
  };
}
