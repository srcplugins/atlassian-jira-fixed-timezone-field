// A cut-down copy of Agent Prompts' app-owned tests/support/ui-harness.mjs: it runs the real component code of a UI Kit resource with a tiny
// hook host and string stand-ins for the library components. It proves the component's own
// logic (what it loads, shows, and hands to view.submit); it does not prove Forge rendering,
// layout, accessibility, or how Jira drives an inline editor (blur, Enter, Escape).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

function compile(file) {
  return ts.transpileModule(readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}

/**
 * Evaluate a `src/` module with only the listed imports resolving. It runs in this realm, so the
 * objects it creates compare equal to a test's literals.
 */
function load(file, dependencies) {
  const exports = {};
  compileFunction(compile(file), ['exports', 'require'], { filename: `src/${file}` })(
    exports,
    (name) => {
      if (!Object.hasOwn(dependencies, name))
        throw Error(`Unexpected dependency of ${file}: ${name}`);
      return dependencies[name];
    },
  );
  return exports;
}

async function turns(count = 10) {
  for (let i = 0; i < count; i++) await new Promise(setImmediate);
}

/** Hook host keyed by call order; effects are queued once, on the first render. */
function hookHost() {
  const slots = [];
  const effects = [];
  let index = 0;
  const react = {
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(initial) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = initial;
      return [
        slots[slot],
        (value) => {
          slots[slot] = typeof value === 'function' ? value(slots[slot]) : value;
        },
      ];
    },
    useRef(initial) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = { current: initial };
      return slots[slot];
    },
    useEffect(fn) {
      const slot = index++;
      if (!(slot in slots)) {
        slots[slot] = true;
        effects.push(fn);
      }
    },
  };
  return {
    react: { __esModule: true, default: react, ...react },
    effects,
    render(fn) {
      index = 0;
      return fn();
    },
  };
}

const text = (node) =>
  [node.props.children]
    .flat(Infinity)
    .filter((c) => typeof c === 'string' || typeof c === 'number')
    .join('');

/**
 * Mounts a UI Kit resource (`src/<file>`, which ends in `ForgeReconciler.render(<Root />)`) with
 * the given bridge. Returns queries over the rendered tree; every interaction re-renders after
 * pending promises settle.
 * @param {string} file
 * @param {{ invoke?: Function, view: { getContext: Function, submit: Function } }} bridge
 * @param {Record<string, unknown>} modules The app's own modules the resource imports.
 */
export async function mount(file, bridge, modules) {
  const hooks = hookHost();
  /** @type {any} */
  let root;
  const components = new Proxy(
    { __esModule: true, default: { render: (element) => (root = element) } },
    { get: (target, name) => (name in target ? target[name] : String(name)), has: () => true },
  );
  load(file, {
    react: hooks.react,
    '@forge/react': components,
    '@forge/react/jira': { CustomFieldEdit: 'CustomFieldEdit' },
    '@forge/bridge': bridge,
    ...modules,
  });
  assert.ok(root && typeof root.type === 'function', `${file} rendered no root component`);
  let tree;
  const render = () => {
    tree = hooks.render(() => root.type(root.props));
  };
  const nodes = (type) => {
    const found = [];
    const visit = (value) => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== 'object') return;
      if (value.type === type) found.push(value);
      visit(value.props?.children);
    };
    visit(tree);
    return found;
  };
  const one = (type) => {
    const found = nodes(type);
    assert.equal(found.length, 1, `Expected one ${type}, found ${found.length}`);
    return found[0];
  };
  render();
  const ui = {
    nodes,
    one,
    has: (type) => nodes(type).length > 0,
    texts: (type = 'Text') => nodes(type).map(text),
    async settle() {
      await turns();
      render();
    },
    /** Calls a handler prop of the one node of `type` (or the node `pick` selects), then settles. */
    async fire(type, prop, argument, pick = (found) => found[0]) {
      const node = pick(nodes(type));
      assert.ok(node, `Missing ${type}`);
      assert.equal(typeof node.props[prop], 'function', `${type} has no ${prop}`);
      node.props[prop](argument);
      await ui.settle();
    },
    async click(label) {
      await ui.fire('Button', 'onClick', undefined, (found) =>
        found.find((n) => text(n) === label),
      );
    },
  };
  // First render is the pre-effect state; callers read it, then run the effects.
  ui.runEffects = async () => {
    for (const effect of hooks.effects.splice(0)) effect();
    await ui.settle();
  };
  return ui;
}
