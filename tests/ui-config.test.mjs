// The context configuration screen's own logic, src/field-config.tsx, run for real over a fake
// bridge; hosted FTZ-05 saves one offset (345). Not proved here: Forge rendering and what the
// UI Kit Select hands to onChange.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openConfig } from './support/editor.mjs';

const selected = (screen) => screen.ui.one('Select').props.value;

test('before the context is read the screen shows only Loading', async () => {
  const screen = await openConfig({ configuration: { offsetMinutes: 330 } });
  assert.deepEqual(screen.first, { texts: ['Loading…'], select: false });
});

test('the screen opens at the stored zone and offers the 11 named timezones, then the 105 offsets', async () => {
  const screen = await openConfig({ configuration: { offsetMinutes: -570 } });
  assert.deepEqual(selected(screen), { label: 'UTC-09:30', value: -570 });
  const { options, inputId } = screen.ui.one('Select').props;
  assert.equal(inputId, screen.ui.one('Label').props.labelFor);
  assert.equal(options.length, 11 + 105);
  assert.deepEqual(options[0], {
    label: 'Anchorage, Alaska (UTC-09:00 / UTC-08:00)',
    value: 'America/Anchorage',
  });
  assert.deepEqual(options[4], {
    label: 'New York, US and Canada Eastern (UTC-05:00 / UTC-04:00)',
    value: 'America/New_York',
  });
  assert.deepEqual(options[6], {
    label: 'London, UK, Ireland and Portugal (UTC / UTC+01:00)',
    value: 'Europe/London',
  });
  assert.deepEqual(options[10], {
    label: 'Auckland, New Zealand (UTC+12:00 / UTC+13:00)',
    value: 'Pacific/Auckland',
  });
  assert.deepEqual(options[11], { label: 'UTC-12:00', value: -720 });
  assert.deepEqual(options[11 + 48], { label: 'UTC', value: 0 });
  assert.deepEqual(options.at(-1), { label: 'UTC+14:00', value: 840 });
  assert.deepEqual(screen.calls.submit, [], 'opening saves nothing');
});

test('the screen names where the zone shows, board cards included, and where Jira’s own picker takes the time (bulk edit, a List view cell)', async () => {
  const screen = await openConfig({ configuration: { offsetMinutes: 330 } });
  const help = screen.ui.texts().filter((text) => text.startsWith('The work item view'));
  assert.deepEqual(help, [
    "The work item view, board cards, History, the List view, search, CSV exports and Jira's notification emails show this field's values in this zone, and the field's editor takes them in it. Bulk edit uses Jira's own date-time picker in each person's profile timezone, and editing a value straight in a List view cell uses it in the browser's timezone. A named timezone moves between its standard and daylight saving offsets on its region's rules; a UTC offset never changes. Changing the zone changes how existing values show; the times they record stay the same.",
  ]);
});

test('a named timezone opens selected and is saved by its name', async () => {
  const screen = await openConfig({ configuration: { zone: 'Europe/Paris' } });
  assert.deepEqual(selected(screen), {
    label: 'Paris, Central Europe (UTC+01:00 / UTC+02:00)',
    value: 'Europe/Paris',
  });
  assert.deepEqual(screen.notices(), []);
  await screen.ui.fire('Select', 'onChange', {
    label: 'Sydney, New South Wales, Victoria, ACT and Tasmania (UTC+10:00 / UTC+11:00)',
    value: 'Australia/Sydney',
  });
  await screen.save();
  assert.deepEqual(screen.calls.submit, [{ configuration: { zone: 'Australia/Sydney' } }]);

  // From an offset to a name and back: only the chosen one is stored.
  const offset = await openConfig({ configuration: { offsetMinutes: 330 } });
  await offset.ui.fire('Select', 'onChange', { value: 'America/Chicago' });
  await offset.save();
  assert.deepEqual(offset.calls.submit, [{ configuration: { zone: 'America/Chicago' } }]);
  const name = await openConfig({ configuration: { zone: 'America/Chicago' } });
  await name.ui.fire('Select', 'onChange', { value: 60 });
  await name.save();
  assert.deepEqual(name.calls.submit, [{ configuration: { offsetMinutes: 60 } }]);
});

test('an unknown timezone name is named before Save replaces it, with the zone its values show in', async () => {
  const notice = (zone) =>
    `This context's stored timezone isn't one the app offers, so its values show in ${zone}. Choose a zone and save it.`;
  for (const [configuration, zone, value] of [
    [{ zone: 'Mars/Base' }, 'UTC', 0],
    [{ zone: 'Mars/Base', offsetMinutes: 330 }, 'UTC+05:30', 330],
    [{ zone: 'europe/london' }, 'UTC', 0],
    [{ zone: 5 }, 'UTC', 0],
  ]) {
    const screen = await openConfig({ configuration });
    assert.deepEqual(screen.notices(), [notice(zone)], JSON.stringify(configuration));
    assert.equal(selected(screen).value, value, JSON.stringify(configuration));
  }
});

test('no configuration, or one that is not an allowed offset, opens at UTC', async () => {
  for (const configuration of [
    undefined,
    null,
    {},
    'UTC+5',
    [330],
    { offsetMinutes: '330' },
    { offsetMinutes: 7 },
    { offsetMinutes: 855 },
  ]) {
    const screen = await openConfig({ configuration });
    assert.deepEqual(selected(screen), { label: 'UTC', value: 0 }, JSON.stringify(configuration));
  }
});

test('a stored configuration that is not an allowed zone is named before Save replaces it', async () => {
  const notice =
    "This context's stored timezone isn't one the app offers, so its values show in UTC. Choose a zone and save it.";
  for (const configuration of [{ offsetMinutes: 7 }, { offsetMinutes: '330' }, 'UTC+5', [330]]) {
    const screen = await openConfig({ configuration });
    assert.deepEqual(screen.notices(), [notice], JSON.stringify(configuration));
  }
  for (const configuration of [undefined, null, {}, { offsetMinutes: 0 }, { offsetMinutes: 330 }]) {
    const screen = await openConfig({ configuration });
    assert.deepEqual(screen.notices(), [], JSON.stringify(configuration));
  }
});

test('Save submits exactly the chosen offset as a number', async () => {
  const screen = await openConfig({ configuration: { offsetMinutes: 330, label: 'IST' } });
  await screen.ui.fire('Select', 'onChange', { label: 'UTC+05:45', value: 345 });
  assert.deepEqual(selected(screen), { label: 'UTC+05:45', value: 345 });
  assert.deepEqual(screen.calls.submit, [], 'choosing saves nothing');
  await screen.save();
  // Nothing else from the stored configuration is carried over.
  assert.deepEqual(screen.calls.submit, [{ configuration: { offsetMinutes: 345 } }]);
  assert.deepEqual(screen.errors(), []);
  assert.equal(screen.ui.one('LoadingButton').props.isLoading, false);

  // Saving without choosing keeps the stored zone; an invalid stored one is saved as UTC.
  const untouched = await openConfig({ configuration: { offsetMinutes: -570 } });
  await untouched.save();
  assert.deepEqual(untouched.calls.submit, [{ configuration: { offsetMinutes: -570 } }]);
  const invalid = await openConfig({ configuration: { offsetMinutes: 7 } });
  await invalid.save();
  assert.deepEqual(invalid.calls.submit, [{ configuration: { offsetMinutes: 0 } }]);
});

test('a choice that is not one of the options changes nothing', async () => {
  const screen = await openConfig({ configuration: { offsetMinutes: 330 } });
  for (const option of [
    null,
    undefined,
    { value: '345' },
    345,
    [],
    { value: 'Mars/Base' },
    { value: 7 },
    'Europe/London',
  ]) {
    await screen.ui.fire('Select', 'onChange', option);
    assert.deepEqual(selected(screen), { label: 'UTC+05:30', value: 330 });
  }
});

test("Jira's rejection is shown on the screen and the choice is kept", async () => {
  for (const [thrown, message] of [
    [Error('Not permitted.'), "Jira didn't save the timezone: Not permitted."],
    [Error(' '), "Jira didn't save the timezone. Try again."],
    ['rejected', "Jira didn't save the timezone. Try again."],
  ]) {
    const screen = await openConfig({ configuration: { offsetMinutes: 330 }, submit: thrown });
    await screen.ui.fire('Select', 'onChange', { label: 'UTC+09:00', value: 540 });
    await screen.save();
    assert.deepEqual(screen.calls.submit, [{ configuration: { offsetMinutes: 540 } }]);
    assert.deepEqual(screen.errors(), [message]);
    assert.deepEqual(selected(screen), { label: 'UTC+09:00', value: 540 });
    assert.equal(screen.ui.one('LoadingButton').props.isLoading, false);
  }
});

test('a context that cannot be read shows a message and no way to save', async () => {
  const screen = await openConfig({ context: Error('PRIVATE bridge detail') });
  assert.deepEqual(screen.errors(), [
    "The context's configuration couldn't be loaded. Reload the page.",
  ]);
  assert.equal(screen.ui.has('Select'), false);
  assert.equal(screen.ui.has('LoadingButton'), false);
});

test('a second click on Save while the first save is with Jira sends nothing more', async () => {
  let answer;
  const screen = await openConfig({
    configuration: { offsetMinutes: 0 },
    submit: () => new Promise((resolve) => (answer = resolve)),
  });
  const click = screen.ui.one('LoadingButton').props.onClick;
  click();
  click();
  await screen.ui.settle();
  assert.equal(screen.calls.submit.length, 1);
  answer();
  await screen.ui.settle();
  // Once Jira has answered, Save works again.
  await screen.save();
  assert.equal(screen.calls.submit.length, 2);
});
