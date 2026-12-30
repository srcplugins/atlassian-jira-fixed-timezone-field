// Mounts the real src/field-edit.tsx or src/field-config.tsx over a fake bridge
// (tests/support/ui-harness.mjs) and records what the component asked the bridge for and what it
// handed to view.submit.
import './typescript-loader.mjs';
import { mount } from './ui-harness.mjs';
const response = await import('../../src/shared/response.mjs');
// The loader above compiles TypeScript; the path is a URL so the type checker doesn't follow it.
const zone = await import(new URL('../../src/zone.ts', import.meta.url).href);
const modules = { './shared/response.mjs': response, './zone': zone };

const zoneAnswer = (offsetMinutes) => ({ ok: true, value: { offsetMinutes } });

/**
 * A fake @forge/bridge. `extension` is the view context's extension; `zone` is the resolver's
 * answer (an Error rejects the invoke, a Promise is awaited as it is); `context` may be any thrown value; `submit` may be a
 * thrown value or a function answering view.submit.
 * @param {{ extension: unknown, zone?: unknown, context?: unknown, submit?: unknown }} options
 */
function bridge({ extension, zone: answer, context, submit }) {
  const calls = { invoke: [], submit: [], close: 0, getContext: 0 };
  return {
    calls,
    invoke: async (...args) => {
      calls.invoke.push(args);
      if (answer instanceof Error) throw answer;
      // A pending promise stands for an answer that hasn't arrived.
      if (answer instanceof Promise) return answer;
      return structuredClone(answer);
    },
    view: {
      getContext: async () => {
        calls.getContext++;
        if (context !== undefined) throw context;
        return { extension: structuredClone(extension) };
      },
      submit: async (value) => {
        calls.submit.push(value);
        if (typeof submit === 'function') return submit(value);
        if (submit !== undefined) throw submit;
      },
      close: async () => {
        calls.close++;
      },
    },
  };
}

/**
 * The editor, loaded: effects run and promises settled. `renderContext` is where Jira shows it:
 * 'issue-view' (the work item view) or 'issue-create' (as measured on development).
 */
export async function openEditor({
  fieldValue,
  offset = 0,
  renderContext = 'issue-view',
  ...rest
}) {
  const fake = bridge({
    extension: { fieldId: 'customfield_10500', fieldType: 'datetime', fieldValue, renderContext },
    zone: zoneAnswer(offset),
    ...rest,
  });
  const ui = await mount('field-edit.tsx', fake, modules);
  const first = { texts: ui.texts(), editor: ui.has('CustomFieldEdit') };
  await ui.runEffects();
  return {
    ui,
    first,
    calls: fake.calls,
    date: () => ui.one('DatePicker').props.value,
    time: () => ui.one('TimePicker').props.value,
    submit: () => ui.fire('CustomFieldEdit', 'onSubmit'),
    errors: () => ui.texts('ErrorMessage'),
  };
}

/** The context configuration screen, loaded. */
export async function openConfig({ configuration, ...rest }) {
  const fake = bridge({
    extension: configuration === undefined ? {} : { configuration },
    ...rest,
  });
  const ui = await mount('field-config.tsx', fake, modules);
  const first = { texts: ui.texts(), select: ui.has('Select') };
  await ui.runEffects();
  return {
    ui,
    first,
    calls: fake.calls,
    save: () => ui.fire('LoadingButton', 'onClick'),
    errors: () => ui.texts('ErrorMessage'),
    // A section message's text is in the Text nodes it holds.
    notices: () =>
      ui.nodes('SectionMessage').map((node) =>
        [node.props.children]
          .flat(Infinity)
          .filter((child) => child?.type === 'Text')
          .map((child) => [child.props.children].flat(Infinity).join(''))
          .join(' '),
      ),
  };
}
