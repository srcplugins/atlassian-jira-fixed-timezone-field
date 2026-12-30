import type { FetchAPI } from '@forge/api';
import { JiraHttpError, jiraReader, UserError } from './shared/jira.mjs';
import { logOperational } from './shared/logging.mjs';
import { isRecord } from './shared/response.mjs';

export interface JiraDeps {
  api: Pick<FetchAPI, 'asUser' | 'asApp'>;
  route: typeof import('@forge/api').route;
}

/** Where the editor is open: an existing work item, or a space and work type on Create. */
export type Target = { issueId: string } | { projectId: string; issueTypeId: string };

const unreadable = () => new UserError('Jira returned unreadable data.');

/**
 * A rate-limited read (429). Both reads draw on the app's shared hourly quota (measured: each
 * answers the `global-app-quota` policy), which resets only on the hour, so the read isn't tried
 * again. One fixed log line shows the quota running out; the person is told Jira is busy.
 */
function throttled(error: unknown) {
  if (!(error instanceof JiraHttpError) || error.status !== 429) return null;
  logOperational('resolver_failed', { category: 'unexpected' });
  return new UserError(
    "Jira is busy, so the field's timezone can't be loaded now. Try again later.",
  );
}

// Tests substitute the SDK below this boundary, so these exact requests are verified.
export function createJira({ api, route }: JiraDeps) {
  const read = jiraReader(api);
  // The app's own reads: Jira lets only Jira administrators, and the app that provides the field
  // type, read a field context's configuration.
  const readAsApp = jiraReader({
    asUser: () => ({
      requestJira: (path, options) =>
        // eslint-disable-next-line no-restricted-properties -- Only the providing app (or a Jira administrator) can read a field context's configuration. The service first checks, as the invoking user, that they can browse the work item or space (canBrowse), tested in tests/boundary.test.mjs; the read returns only the zone offset.
        api.asApp().requestJira(path, options),
    }),
  } as Pick<FetchAPI, 'asUser'>);
  return {
    /** Whether the invoking user has Browse spaces for the work item or the space. */
    async canBrowse(target: Target) {
      const params = new URLSearchParams(
        'issueId' in target
          ? { issueId: target.issueId, permissions: 'BROWSE_PROJECTS' }
          : { projectId: target.projectId, permissions: 'BROWSE_PROJECTS' },
      );
      let body: unknown;
      try {
        body = await read(route`/rest/api/3/mypermissions?${params}`);
      } catch (error) {
        // Jira answers 404 when the person can't see the work item or space.
        if (error instanceof JiraHttpError && error.status === 404) return false;
        throw throttled(error) ?? error;
      }
      if (!isRecord(body) || !isRecord(body.permissions)) throw unreadable();
      const browse = body.permissions.BROWSE_PROJECTS;
      return isRecord(browse) && browse.havePermission === true;
    },
    /**
     * The configurations of the field's context that applies to the target: Jira answers one,
     * or none when no context applies.
     */
    async configurations(fieldId: string, target: Target) {
      const params = new URLSearchParams(
        'issueId' in target
          ? { issueId: target.issueId }
          : { projectKeyOrId: target.projectId, issueTypeId: target.issueTypeId },
      );
      let body: unknown;
      try {
        body = await readAsApp(
          route`/rest/api/3/app/field/${fieldId}/context/configuration?${params}`,
        );
      } catch (error) {
        // The person may browse the work item, so a refusal here is the app's own (scope or
        // grant). It becomes an unexpected failure: logged under its fixed category, and shown
        // as the generic message, so the answer never tells kinds of field apart. A rate limit
        // says nothing about the field, so it is told as Jira being busy.
        const busy = throttled(error);
        if (busy) throw busy;
        if (error instanceof JiraHttpError) throw Error('App read refused', { cause: error });
        throw error;
      }
      if (!isRecord(body) || !Array.isArray(body.values) || body.isLast !== true)
        throw unreadable();
      return body.values as unknown[];
    },
  };
}
