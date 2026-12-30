// The editor's own logic, src/field-edit.tsx, run for real over a fake bridge: what it loads,
// what it shows, and exactly what it hands to view.submit (tests/editor-writes.test.mjs covers
// what it must never write). Not proved here: Forge rendering, what the UI Kit pickers hand to onChange, and how Jira
// drives an inline editor (blur, Enter, Escape); those need the hosted journeys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openEditor } from './support/editor.mjs';

const generic =
  "The field's timezone couldn't be loaded, so it can't be edited now. The stored value is unchanged.";

test("before the zone is known the editor shows only Loading, inside Jira's inline editor", async () => {
  const editor = await openEditor({ fieldValue: null, offset: 330 });
  assert.deepEqual(editor.first, { texts: ['Loading…'], editor: true });
});

test('an existing value opens as wall-clock time in the zone, labelled with the zone', async () => {
  // 14:00Z as Jira hands it to a viewer whose profile zone is America/New_York.
  const editor = await openEditor({ fieldValue: '2026-11-20T09:00:00.000-0500', offset: 330 });
  assert.equal(editor.date(), '2026-11-20');
  assert.equal(editor.time(), '19:30');
  assert.equal(editor.ui.one('TimePicker').props.label, 'Time (UTC+05:30)');
  assert.deepEqual(editor.ui.texts(), ['Timezone: UTC+05:30']);
  assert.deepEqual(editor.errors(), []);
  // One resolver call, with no payload: the field and work item come from Forge's context.
  assert.deepEqual(editor.calls.invoke, [['zone']]);
  assert.equal(editor.calls.getContext, 1);
  assert.deepEqual(editor.calls.submit, [], 'opening submits nothing');
});

test('in a named timezone the editor names it, opens at the wall clock of the season and submits the offset in force', async () => {
  const named = (zone) => ({ zone: { ok: true, value: { zone } } });
  // 14:00Z in July is 10:00 in New York (UTC-04:00).
  const editor = await openEditor({
    fieldValue: '2026-07-20T14:00:00.000+0000',
    ...named('America/New_York'),
  });
  assert.deepEqual([editor.date(), editor.time()], ['2026-07-20', '10:00']);
  assert.equal(editor.ui.one('TimePicker').props.label, 'Time (New York)');
  assert.deepEqual(editor.ui.texts(), [
    'Timezone: New York, US and Canada Eastern (UTC-05:00 / UTC-04:00)',
  ]);
  // The same wall clock in December is standard time.
  await editor.ui.fire('DatePicker', 'onChange', '2026-12-01');
  await editor.submit();
  assert.deepEqual(editor.calls.submit, ['2026-12-01T10:00:00-05:00']);

  // 02:30 on 8 March 2026 doesn't exist in New York: refused, nothing submitted.
  const gap = await openEditor({ fieldValue: null, ...named('America/New_York') });
  await gap.ui.fire('DatePicker', 'onChange', '2026-03-08');
  await gap.ui.fire('TimePicker', 'onChange', '02:30');
  await gap.submit();
  assert.deepEqual(gap.calls.submit, []);
  assert.deepEqual(gap.errors(), [
    "02:30 doesn't exist on 2026-03-08 in New York: the clocks go forward then. Enter another time.",
  ]);

  // 01:30 on 25 October 2026 comes twice in London; the first (BST) is taken.
  const twice = await openEditor({ fieldValue: null, ...named('Europe/London') });
  await twice.ui.fire('DatePicker', 'onChange', '2026-10-25');
  await twice.ui.fire('TimePicker', 'onChange', '01:30');
  await twice.submit();
  assert.deepEqual(twice.calls.submit, ['2026-10-25T01:30:00+01:00']);

  // The second 01:30 (01:30Z, GMT) opens as 01:30 and, unchanged on the view, writes nothing.
  const second = await openEditor({
    fieldValue: '2026-10-25T01:30:00.000+0000',
    ...named('Europe/London'),
  });
  assert.deepEqual([second.date(), second.time()], ['2026-10-25', '01:30']);
  await second.submit();
  assert.deepEqual(second.calls.submit, []);
  assert.equal(second.calls.close, 1);
});

test('a value opens at its wall clock in each zone; submitted unchanged in a form, it is handed back as is', async () => {
  for (const [fieldValue, offset, date, time] of [
    ['2026-11-20T14:00:00.000+0000', 330, '2026-11-20', '19:30'],
    ['2026-11-20T14:00:00.000+0000', -570, '2026-11-20', '04:30'],
    ['2026-11-20T14:00:00.000+0000', 840, '2026-11-21', '04:00'],
    ['2026-11-20T14:00:00.000+0000', 0, '2026-11-20', '14:00'],
    ['2026-01-01T00:10:00.000+0000', -60, '2025-12-31', '23:10'],
  ]) {
    const editor = await openEditor({ fieldValue, offset, renderContext: 'issue-create' });
    assert.deepEqual([editor.date(), editor.time()], [date, time]);
    await editor.submit();
    assert.deepEqual(editor.calls.submit, [fieldValue]);
    assert.deepEqual(editor.errors(), []);
  }
});

test('a date and time entered are submitted as that wall clock in the zone', async () => {
  // Hand-derived: 10:15 on 22 November at UTC+14:00 is 20:15Z on the 21st (spec, FTZ-13).
  const editor = await openEditor({ fieldValue: '2026-11-20T14:00:00.000+0000', offset: 840 });
  await editor.ui.fire('DatePicker', 'onChange', '2026-11-22');
  await editor.ui.fire('TimePicker', 'onChange', '10:15');
  await editor.submit();
  assert.deepEqual(editor.calls.submit, ['2026-11-22T10:15:00+14:00']);
  assert.equal(new Date(editor.calls.submit[0]).toISOString(), '2026-11-21T20:15:00.000Z');

  const empty = await openEditor({ fieldValue: null, offset: -570 });
  assert.deepEqual([empty.date(), empty.time()], ['', '']);
  await empty.ui.fire('DatePicker', 'onChange', '2026-11-20');
  await empty.ui.fire('TimePicker', 'onChange', '04:30');
  await empty.submit();
  assert.deepEqual(empty.calls.submit, ['2026-11-20T04:30:00-09:30']);
  assert.equal(new Date(empty.calls.submit[0]).toISOString(), '2026-11-20T14:00:00.000Z');
});

test('Clear date and time empties both pickers; submitting then stores no value', async () => {
  const editor = await openEditor({ fieldValue: '2026-11-20T14:00:00.000+0000', offset: 330 });
  await editor.ui.click('Clear date and time');
  assert.deepEqual([editor.date(), editor.time()], ['', '']);
  assert.deepEqual(editor.calls.submit, [], 'Clear alone submits nothing');
  await editor.submit();
  assert.deepEqual(editor.calls.submit, [null]);
});

test('an empty field submitted untouched in a form stays empty', async () => {
  for (const fieldValue of [null, undefined, '']) {
    const editor = await openEditor({ fieldValue, offset: 330, renderContext: 'issue-create' });
    await editor.submit();
    assert.deepEqual(editor.calls.submit, [null]);
  }
});

test('an incomplete or impossible entry is refused with a message, and nothing is submitted', async () => {
  for (const [date, time, message] of [
    ['', '19:30', 'Enter both a date and a time, or clear both.'],
    ['2026-11-20', '', 'Enter both a date and a time, or clear both.'],
    ['2026-02-30', '19:30', 'Enter a valid date and time.'],
    ['2026-11-20', '24:00', 'Enter a valid date and time.'],
    ['20/11/2026', '19:30', 'Enter a valid date and time.'],
    ['2026-11-20', '7:30 pm', 'Enter a valid date and time.'],
  ]) {
    const editor = await openEditor({ fieldValue: '2026-11-20T14:00:00.000+0000', offset: 330 });
    await editor.ui.fire('DatePicker', 'onChange', date);
    await editor.ui.fire('TimePicker', 'onChange', time);
    await editor.submit();
    assert.deepEqual(editor.calls.submit, [], `${date} ${time}`);
    assert.deepEqual(editor.errors(), [message]);
    // The entry stays for the person to correct, and a corrected entry clears the message.
    assert.deepEqual([editor.date(), editor.time()], [date, time]);
    await editor.ui.fire('DatePicker', 'onChange', '2026-11-21');
    await editor.ui.fire('TimePicker', 'onChange', '08:00');
    await editor.submit();
    assert.deepEqual(editor.calls.submit, ['2026-11-21T08:00:00+05:30']);
    assert.deepEqual(editor.errors(), []);
  }
});

test("the resolver's refusal is shown as it is, and there is no editor", async () => {
  const refusal = 'Fixed Timezone Field has no active subscription on this site.';
  for (const error of [refusal, "You don't have permission to browse this work item."]) {
    const editor = await openEditor({
      fieldValue: '2026-11-20T14:00:00.000+0000',
      zone: { ok: false, error },
    });
    assert.deepEqual(editor.errors(), [error]);
    // Inside Jira's inline editor, so it can be confirmed or cancelled like any field.
    assert.equal(editor.ui.has('CustomFieldEdit'), true);
    assert.equal(editor.ui.has('DatePicker'), false);
  }
});

test('a zone that cannot be read stops the editor: never a guessed zone, never a private detail', async () => {
  const fieldValue = '2026-11-20T14:00:00.000+0000';
  for (const [name, options] of [
    ['invoke rejects', { zone: Error('PRIVATE upstream detail') }],
    ['no envelope', { zone: null }],
    ['a bare offset', { zone: { offsetMinutes: 330 } }],
    ['off-grid offset', { zone: { ok: true, value: { offsetMinutes: 7 } } }],
    ['string offset', { zone: { ok: true, value: { offsetMinutes: '330' } } }],
    ['extra field', { zone: { ok: true, value: { offsetMinutes: 330, zone: 'IST' } } }],
    ['unknown name', { zone: { ok: true, value: { zone: 'Mars/Base' } } }],
    ['name and offset', { zone: { ok: true, value: { zone: 'Europe/London', offsetMinutes: 0 } } }],
    ['missing value', { zone: { ok: true } }],
    ['refusal without text', { zone: { ok: false, error: ' ' } }],
    ['getContext rejects', { context: Error('PRIVATE bridge detail') }],
  ]) {
    const editor = await openEditor({ fieldValue, ...options });
    assert.deepEqual(editor.errors(), [generic], name);
    assert.equal(editor.ui.has('DatePicker'), false, name);
    assert.deepEqual(editor.calls.submit, [], name);
  }
});

test("Jira's rejection of the value is shown inline and the entry is kept", async () => {
  for (const [thrown, message] of [
    [Error('Field is required.'), "Jira didn't save the value: Field is required."],
    [Error(''), "Jira didn't save the value. Try again."],
    [Error('x'.repeat(301)), "Jira didn't save the value. Try again."],
    ['rejected', "Jira didn't save the value. Try again."],
  ]) {
    const editor = await openEditor({
      fieldValue: '2026-11-20T14:00:00.000+0000',
      offset: 330,
      submit: thrown,
    });
    await editor.ui.fire('TimePicker', 'onChange', '20:45');
    await editor.submit();
    assert.deepEqual(editor.calls.submit, ['2026-11-20T20:45:00+05:30']);
    assert.deepEqual(editor.errors(), [message]);
    assert.deepEqual([editor.date(), editor.time()], ['2026-11-20', '20:45']);
    // The rejected entry can be submitted again.
    await editor.submit();
    assert.equal(editor.calls.submit.length, 2);
  }
  // In a form an unchanged value is handed back; Jira's rejection of it is shown too.
  const form = await openEditor({
    fieldValue: '2026-11-20T14:00:00.000+0000',
    offset: 330,
    renderContext: 'issue-create',
    submit: Error('Field is required.'),
  });
  await form.submit();
  assert.deepEqual(form.calls.submit, ['2026-11-20T14:00:00.000+0000']);
  assert.deepEqual(form.errors(), ["Jira didn't save the value: Field is required."]);
});

test('an editor that is loading or refused writes nothing: on the view a submit closes it, in a form the stored value goes back as given', async () => {
  const fieldValue = '2026-11-20T14:00:00.000+0000';
  const refused = { zone: { ok: false, error: 'No subscription.' } };
  for (const [name, options, submitted, closed] of [
    ['refused on the view', { fieldValue, ...refused }, [], 1],
    [
      'refused on Create',
      { fieldValue, renderContext: 'issue-create', ...refused },
      [fieldValue],
      0,
    ],
    [
      'refused, empty, on Create',
      { fieldValue: null, renderContext: 'issue-create', ...refused },
      [null],
      0,
    ],
    [
      'zone unreadable on a transition',
      { fieldValue, renderContext: 'issue-transition', zone: null },
      [fieldValue],
      0,
    ],
    [
      'value unreadable on Create',
      { fieldValue: 'not a date', renderContext: 'issue-create' },
      ['not a date'],
      0,
    ],
    ['no context at all', { fieldValue, context: Error('PRIVATE') }, [], 1],
  ]) {
    const editor = await openEditor({ offset: 330, ...options });
    assert.equal(editor.ui.has('CustomFieldEdit'), true, name);
    await editor.submit();
    assert.deepEqual(editor.calls.submit, submitted, name);
    assert.equal(editor.calls.close, closed, name);
  }
  // Still loading: the zone answer never arrives.
  const loading = await openEditor({
    fieldValue,
    renderContext: 'issue-create',
    zone: new Promise(() => {}),
  });
  assert.deepEqual(loading.ui.texts(), ['Loading…']);
  await loading.submit();
  assert.deepEqual(loading.calls.submit, [fieldValue]);
});
