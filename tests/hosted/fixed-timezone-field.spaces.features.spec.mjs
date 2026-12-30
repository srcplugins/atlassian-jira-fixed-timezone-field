// One journey per other supported space type (prepare-spaces.mjs): the zone of the context that
// space resolves to is set, a value is entered in the work item view's editor of a disposable
// work item there, and what Jira stores and shows is read back. Team-managed spaces resolve to
// the field's global context; company-managed ones to a context limited to the space. Expected
// instants are worked out by hand from the wall-clock time and the offset.
import { test, expect } from '@srcplugins/atlassian-forge-test-framework/jira';
import { fixtureField, globalContextId, limitedContextId, setZone } from './support/field.mjs';
import { spaceContextName, spaces } from './support/spaces.mjs';
import { enter, openEditor, openItem, read, stored, workItem } from './support/journey.mjs';

test.use({ fixtureApp: 'fixed-timezone-field' });
test.describe.configure({ mode: 'serial' });

const journeys = [
  // 10:00 at UTC-03:30 is 13:30 UTC.
  {
    id: 'FTZ-07',
    fixture: 'fixed-timezone-team',
    offsetMinutes: -210,
    zone: 'UTC-03:30',
    date: '2026-11-20',
    time: '10:00',
    instant: '2026-11-20T13:30:00.000Z',
  },
  // 09:00 at UTC+09:00 is midnight UTC the same day.
  {
    id: 'FTZ-08',
    fixture: 'fixed-timezone-business',
    offsetMinutes: 540,
    zone: 'UTC+09:00',
    date: '2026-11-20',
    time: '09:00',
    instant: '2026-11-20T00:00:00.000Z',
  },
  // 05:30 on the 21st at UTC+05:45 is 23:45 UTC on the 20th.
  {
    id: 'FTZ-09',
    fixture: 'fixed-timezone-business-team',
    offsetMinutes: 345,
    zone: 'UTC+05:45',
    date: '2026-11-21',
    time: '05:30',
    instant: '2026-11-20T23:45:00.000Z',
  },
  // 15:00 at UTC+01:00 is 14:00 UTC, entered on the agent's work item view.
  {
    id: 'FTZ-10',
    fixture: 'fixed-timezone-service',
    offsetMinutes: 60,
    zone: 'UTC+01:00',
    date: '2026-11-20',
    time: '15:00',
    instant: '2026-11-20T14:00:00.000Z',
    // The API test account is a Jira Service Management agent on the primary site, so it can
    // delete the work item it creates.
  },
];

for (const journey of journeys) {
  const space = spaces[journey.fixture];
  test.describe(space.label, () => {
    test.use({ fixtureProfile: journey.fixture });
    if (journey.blocked) test.fixme(true, journey.blocked);
    test(`${journey.id} in a ${space.label} space the editor takes ${journey.zone} and the value shows in it`, async ({
      page,
      owned,
    }) => {
      test.setTimeout(240_000);
      const field = await fixtureField(owned.api);
      const contextId =
        space.style === 'next-gen'
          ? await globalContextId(owned.api, field.id)
          : await limitedContextId(
              owned.api,
              field.id,
              spaceContextName(owned.project.key),
              owned.project.id,
            );
      await setZone(owned.api, field.id, contextId, { offsetMinutes: journey.offsetMinutes });
      const type = owned.project.issueTypes.find((t) => t.name === space.workType && !t.subtask);
      const { issue, key } = await workItem(owned, field, `Entered in ${journey.zone}`, null, {
        typeId: type.id,
      });
      const value = stored(journey.instant);
      const shown = `${journey.date} ${journey.time} ${journey.zone}`;

      await openItem(page, key);
      const editor = await openEditor(page, journey.zone);
      await enter(page, editor, journey.date, journey.time);
      issue.expected.customField = { id: field.id, value };
      owned.run.persist();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(async () => {
        expect(await read(owned.api, issue.id, field.id)).toEqual({ value, rendered: shown });
      }).toPass({ timeout: 30_000 });
      await openItem(page, key, shown);
    });
  });
}
