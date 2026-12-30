// The editor stores only what the person entered, and never changes or clears a value they didn't
// ask to change. Each case drives the real src/field-edit.tsx over a fake bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openEditor } from './support/editor.mjs';

/**
 * The handlers of one rendered document, as the host holds them when a change (onChange) and a
 * submit (onSubmit) both arrive before the app's next render. (Enter itself no longer submits:
 * see the disableSubmitOnEnter test and hosted FTZ-15.)
 */
const held = (editor) => ({
  date: editor.ui.one('DatePicker').props.onChange,
  time: editor.ui.one('TimePicker').props.onChange,
  submit: editor.ui.one('CustomFieldEdit').props.onSubmit,
});

test("a change that reaches the app before a submit is what's submitted, not the previous render's state", async () => {
  // Existing value, a new time, then a submit from the render before it.
  const existing = await openEditor({ fieldValue: '2026-11-20T14:00:00.000+0000', offset: 0 });
  let keys = held(existing);
  keys.time('15:00');
  keys.submit();
  await existing.ui.settle();
  assert.deepEqual(existing.calls.submit, ['2026-11-20T15:00:00+00:00']);

  // Empty field: date picked, then a time and the submit.
  const empty = await openEditor({ fieldValue: null, offset: 330 });
  await empty.ui.fire('DatePicker', 'onChange', '2026-11-20');
  keys = held(empty);
  keys.time('19:30');
  keys.submit();
  await empty.ui.settle();
  assert.deepEqual(empty.calls.submit, ['2026-11-20T19:30:00+05:30']);
  assert.deepEqual(empty.errors(), []);

  // Empty field: a date alone and the submit is incomplete, never a clear.
  const dateOnly = await openEditor({ fieldValue: null, offset: 0 });
  keys = held(dateOnly);
  keys.date('2026-11-20');
  keys.submit();
  await dateOnly.ui.settle();
  assert.deepEqual(dateOnly.calls.submit, []);
  assert.deepEqual(dateOnly.errors(), ['Enter both a date and a time, or clear both.']);
});

test('a stored value the editor cannot read stops the editor and is never cleared', async () => {
  for (const fieldValue of [
    'not a date',
    1795183200000, // epoch milliseconds
    '1795183200000',
    { iso8601: '2026-11-20T14:00:00.000+0000' },
    '2026-11-20T14:00:00', // no zone: the browser's own zone would be guessed
    '+012026-11-20T14:00:00.000Z', // a year the pickers can't hold
    '0050-11-20T14:00:00.000Z',
  ]) {
    const editor = await openEditor({ fieldValue, offset: 330 });
    assert.equal(editor.ui.has('DatePicker'), false, JSON.stringify(fieldValue));
    assert.deepEqual(
      editor.errors(),
      ["This field's value can't be edited here. The stored value is unchanged."],
      JSON.stringify(fieldValue),
    );
    assert.deepEqual(editor.calls.submit, [], JSON.stringify(fieldValue));
  }
});

test('opened and submitted unchanged on the work item view, the editor closes and writes nothing', async () => {
  for (const fieldValue of [
    '2026-11-20T14:00:59.000+0000', // seconds the editor doesn't show
    '2026-11-20T09:00:00.000-0500', // the viewer's own zone
    '2026-11-20T14:00:00Z',
    null,
  ]) {
    const editor = await openEditor({ fieldValue, offset: 330 });
    await editor.submit();
    assert.deepEqual(editor.calls.submit, [], JSON.stringify(fieldValue));
    assert.equal(editor.calls.close, 1, JSON.stringify(fieldValue));
  }
  // Changed and changed back is unchanged too.
  const editor = await openEditor({ fieldValue: '2026-11-20T14:00:59.000+0000', offset: 0 });
  await editor.ui.fire('TimePicker', 'onChange', '15:00');
  await editor.ui.fire('TimePicker', 'onChange', '14:00');
  await editor.submit();
  assert.deepEqual(editor.calls.submit, []);
  assert.equal(editor.calls.close, 1);
});

test('submitted unchanged in a form, the stored value is handed back exactly as Jira gave it', async () => {
  for (const [fieldValue, expected] of [
    ['2026-11-20T14:00:59.000+0000', '2026-11-20T14:00:59.000+0000'],
    ['2026-11-20T09:00:00.000-0500', '2026-11-20T09:00:00.000-0500'],
    [null, null],
    [undefined, null],
  ]) {
    for (const renderContext of ['issue-create', 'issue-transition', null]) {
      const editor = await openEditor({ fieldValue, offset: 330, renderContext });
      await editor.submit();
      const label = `${JSON.stringify(fieldValue)} in ${renderContext}`;
      assert.deepEqual(editor.calls.submit, [expected], label);
      assert.equal(editor.calls.close, 0, label);
    }
  }
});

test('Enter in a picker is not a submit: the inline edit is told not to submit on Enter', async () => {
  const editor = await openEditor({ fieldValue: '2026-11-20T14:00:00.000+0000', offset: 0 });
  assert.equal(editor.ui.one('CustomFieldEdit').props.disableSubmitOnEnter, true);
});

test('a second submit while the first is with Jira sends nothing more', async () => {
  let release = () => {};
  const editor = await openEditor({
    fieldValue: '2026-11-20T14:00:00.000+0000',
    offset: 0,
    submit: () => new Promise((resolve) => (release = resolve)),
  });
  await editor.ui.fire('TimePicker', 'onChange', '15:00');
  const { submit } = held(editor);
  submit(); // blur
  submit(); // Confirm
  await editor.ui.settle();
  assert.deepEqual(editor.calls.submit, ['2026-11-20T15:00:00+00:00']);
  release();
  await editor.ui.settle();
  await editor.submit();
  assert.equal(editor.calls.submit.length, 2, 'once settled, a later submit goes through');
});
