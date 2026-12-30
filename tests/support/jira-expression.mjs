// A strict evaluator for the subset of Jira
// expressions the formatter uses. Unlike running the expression as JavaScript, it never coerces:
// a comparison or arithmetic on a non-number, a non-boolean condition, or a member of null THROWS,
// as the spec records Jira failing the whole expression (measured: `"330" >= -720`). It keeps the
// two rules tests/zone.test.mjs already emulates (`typeof` names "Map"/"List"; `==` tells -0
// from 0). It is deliberately stricter than Jira where Jira's rule isn't recorded (null in a
// comparison, a non-boolean operand of && or ?:), so an expression that passes here relies on no
// coercion at all. It is still a model: the hosted journeys are the only evidence of Jira itself.
const tokenPattern =
  /\s*(?:(\d+(?:\.\d+)?)|"((?:[^"\\]|\\.)*)"|([A-Za-z_]\w*)|(==|!=|<=|>=|&&|\|\||[-+*/%<>?:;.,()[\]=!]))/y;

function tokenize(source) {
  const tokens = [];
  tokenPattern.lastIndex = 0;
  while (tokenPattern.lastIndex < source.trimEnd().length) {
    const at = tokenPattern.lastIndex;
    const match = tokenPattern.exec(source);
    if (!match) throw Error(`Unreadable expression at ${at}: ${source.slice(at, at + 20)}`);
    if (match[1] !== undefined) tokens.push({ kind: 'number', value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ kind: 'string', value: match[2] });
    else if (match[3] !== undefined) tokens.push({ kind: 'name', value: match[3] });
    else tokens.push({ kind: 'op', value: match[4] });
  }
  return tokens;
}

/** The identifiers an expression mentions (so a test can refuse `app`). */
export const identifiers = (source) =>
  tokenize(source)
    .filter((t) => t.kind === 'name')
    .map((t) => t.value);

function parse(source) {
  const tokens = tokenize(source);
  let at = 0;
  const peek = (value) => tokens[at]?.kind !== 'string' && tokens[at]?.value === value;
  const take = (value) => (peek(value) ? (at++, true) : false);
  const need = (value) => {
    if (!take(value)) throw Error(`Expected ${value} at token ${at}`);
  };
  const binary =
    (next, ...ops) =>
    () => {
      let left = next();
      for (;;) {
        const op = ops.find((o) => tokens[at]?.kind === 'op' && tokens[at].value === o);
        if (!op) return left;
        at++;
        left = { type: 'binary', op, left, right: next() };
      }
    };
  function primary() {
    const token = tokens[at++];
    if (!token) throw Error('Unexpected end of expression');
    if (token.kind === 'number' || token.kind === 'string')
      return { type: 'literal', value: token.value };
    if (token.kind === 'name') {
      if (token.value === 'null') return { type: 'literal', value: null };
      if (token.value === 'true' || token.value === 'false')
        return { type: 'literal', value: token.value === 'true' };
      // `new Date(text)`, the only constructor the formatter uses.
      if (token.value === 'new') {
        if (tokens[at++]?.value !== 'Date') throw Error('Only new Date(…) is modelled');
        need('(');
        const arg = expression();
        need(')');
        return { type: 'date', arg };
      }
      return { type: 'name', name: token.value };
    }
    if (token.value === '(') {
      const inner = expression();
      need(')');
      return inner;
    }
    if (token.value === '[') {
      const items = [];
      if (!take(']')) {
        do items.push(expression());
        while (take(','));
        need(']');
      }
      return { type: 'list', items };
    }
    throw Error(`Unexpected ${token.value}`);
  }
  function postfix() {
    let node = primary();
    for (;;) {
      if (take('[')) {
        const index = expression();
        need(']');
        node = { type: 'index', target: node, index };
        continue;
      }
      if (!take('.')) return node;
      const name = tokens[at++].value;
      if (take('(')) {
        const args = [];
        if (!take(')')) {
          do args.push(expression());
          while (take(','));
          need(')');
        }
        node = { type: 'call', target: node, name, args };
      } else node = { type: 'member', target: node, name };
    }
  }
  function unary() {
    if (take('-')) return { type: 'unary', op: '-', operand: unary() };
    if (take('!')) return { type: 'unary', op: '!', operand: unary() };
    if (tokens[at]?.kind === 'name' && tokens[at].value === 'typeof') {
      at++;
      return { type: 'unary', op: 'typeof', operand: unary() };
    }
    return postfix();
  }
  const product = binary(unary, '*', '/', '%');
  const sum = binary(product, '+', '-');
  const relation = binary(sum, '<=', '>=', '<', '>');
  const equality = binary(relation, '==', '!=');
  const and = binary(equality, '&&');
  const or = binary(and, '||');
  function expression() {
    const condition = or();
    if (!take('?')) return condition;
    const then = expression();
    need(':');
    return { type: 'ternary', condition, then, otherwise: expression() };
  }
  const lets = [];
  while (tokens[at]?.kind === 'name' && tokens[at].value === 'let') {
    at++;
    const name = String(tokens[at++].value);
    need('=');
    lets.push({ name, value: expression() });
    need(';');
  }
  const result = expression();
  if (at !== tokens.length) throw Error(`Unexpected token ${at}: ${tokens[at].value}`);
  return { lets, result };
}

const typeName = (x) =>
  x === null || x === undefined
    ? 'null'
    : Array.isArray(x)
      ? 'List'
      : x instanceof JiraDate
        ? 'Date'
        : typeof x === 'object'
          ? 'Map'
          : typeof x;

/**
 * Jira's Date as the formatter uses it: plusMinutes, getTime, a UTC toISOString, and getFullYear
 * in the viewer's timezone (measured), here a fixed offset in minutes.
 */
class JiraDate {
  constructor(ms, viewer = 0) {
    this.ms = ms;
    this.viewer = viewer;
  }
}
const number = (x, what) => {
  if (typeof x !== 'number') throw Error(`${what} of a ${typeName(x)}: Jira fails the expression`);
  return x;
};
const boolean = (x, what) => {
  if (typeof x !== 'boolean') throw Error(`${what} is a ${typeName(x)}, not a boolean`);
  return x;
};

function evaluate(node, scope) {
  switch (node.type) {
    case 'literal':
      return node.value;
    case 'name':
      if (!scope.has(node.name)) throw Error(`Unknown name ${node.name}`);
      return scope.get(node.name);
    case 'unary': {
      const value = evaluate(node.operand, scope);
      if (node.op === 'typeof') return typeName(value);
      if (node.op === '!') return !boolean(value, 'Operand of !');
      return -number(value, 'Negation');
    }
    case 'ternary':
      return boolean(evaluate(node.condition, scope), 'Condition')
        ? evaluate(node.then, scope)
        : evaluate(node.otherwise, scope);
    case 'list':
      return node.items.map((item) => evaluate(item, scope));
    case 'date': {
      // Measured: new Date("2026-03-08T07:00:00Z") is that instant; new Date(2026, 2, 8) fails.
      // Jira also takes epoch milliseconds, which the formatter doesn't use, so here it throws.
      const text = evaluate(node.arg, scope);
      if (typeof text !== 'string') throw Error(`new Date of a ${typeName(text)}`);
      const ms = Date.parse(text);
      if (Number.isNaN(ms)) throw Error(`new Date of unreadable text ${text}`);
      return new JiraDate(ms);
    }
    case 'index': {
      // Measured: an index out of range (or negative) is null.
      const target = evaluate(node.target, scope);
      const index = number(evaluate(node.index, scope), 'Index');
      if (!Array.isArray(target)) throw Error(`Index into a ${typeName(target)}`);
      return Number.isInteger(index) && index >= 0 && index < target.length ? target[index] : null;
    }
    case 'member': {
      const target = evaluate(node.target, scope);
      if (typeName(target) !== 'Map') throw Error(`.${node.name} of a ${typeName(target)}`);
      return Object.hasOwn(target, node.name) ? (target[node.name] ?? null) : null;
    }
    case 'call': {
      const target = evaluate(node.target, scope);
      const args = node.args.map((arg) => evaluate(arg, scope));
      if (target instanceof JiraDate && node.name === 'plusMinutes')
        return new JiraDate(target.ms + number(args[0], 'plusMinutes') * 60_000, target.viewer);
      if (target instanceof JiraDate && node.name === 'getFullYear')
        return new Date(target.ms + target.viewer * 60_000).getUTCFullYear();
      // The formatter reads only the year, date and minutes of this, never the milliseconds.
      if (target instanceof JiraDate && node.name === 'toISOString')
        return new Date(target.ms).toISOString();
      if (target instanceof JiraDate && node.name === 'getTime') return target.ms;
      if (Array.isArray(target) && node.name === 'indexOf')
        return target.findIndex((item) => item === args[0]);
      if (typeof target === 'string' && node.name === 'slice')
        return target.slice(number(args[0], 'slice'), number(args[1], 'slice'));
      throw Error(`No method ${node.name} on a ${typeName(target)}`);
    }
    case 'binary': {
      if (node.op === '&&' || node.op === '||') {
        const left = boolean(evaluate(node.left, scope), `Left of ${node.op}`);
        if (node.op === '&&' ? !left : left) return left;
        return boolean(evaluate(node.right, scope), `Right of ${node.op}`);
      }
      const left = evaluate(node.left, scope);
      const right = evaluate(node.right, scope);
      const same = (a, b) =>
        typeof a === 'number' && typeof b === 'number' ? Object.is(a, b) : a === b;
      switch (node.op) {
        case '==':
          return same(left, right);
        case '!=':
          return !same(left, right);
        case '<':
          return number(left, 'Comparison') < number(right, 'Comparison');
        case '<=':
          return number(left, 'Comparison') <= number(right, 'Comparison');
        case '>':
          return number(left, 'Comparison') > number(right, 'Comparison');
        case '>=':
          return number(left, 'Comparison') >= number(right, 'Comparison');
        case '+':
          if (typeof left === 'string' || typeof right === 'string') {
            for (const side of [left, right])
              if (typeof side !== 'string' && typeof side !== 'number')
                throw Error(`Concatenation of a ${typeName(side)}`);
            return `${left}${right}`;
          }
          return number(left, 'Sum') + number(right, 'Sum');
        case '-':
          return number(left, 'Difference') - number(right, 'Difference');
        case '*':
          return number(left, 'Product') * number(right, 'Product');
        case '/':
          return number(left, 'Division') / number(right, 'Division');
        case '%':
          return number(left, 'Remainder') % number(right, 'Remainder');
      }
    }
  }
  throw Error(`Cannot evaluate ${node.type}`);
}

/**
 * Evaluates a formatter expression for a stored instant (ISO text) and a context configuration
 * (any JSON value; undefined is Jira's null). Throws where Jira would fail the expression.
 */
const parsed = new Map();
const program = (expression) => {
  if (!parsed.has(expression)) parsed.set(expression, parse(expression));
  return parsed.get(expression);
};
export function formatStrictly(expression, value, configuration, viewerOffsetMinutes = 0) {
  const { lets, result } = program(expression);
  const scope = new Map([
    ['value', new JiraDate(Date.parse(value), viewerOffsetMinutes)],
    ['configuration', configuration ?? null],
  ]);
  for (const { name, value: node } of lets) scope.set(name, evaluate(node, scope));
  return evaluate(result, scope);
}

/**
 * The number of syntax nodes in the expression once every `let` is substituted wherever it is
 * used, as Jira does on the work item view (measured).
 */
export function inlinedSize(expression) {
  const { lets, result } = program(expression);
  const sizes = new Map();
  const size = (node) =>
    node === null || typeof node !== 'object'
      ? 0
      : node.type === 'name' && sizes.has(node.name)
        ? sizes.get(node.name)
        : Array.isArray(node)
          ? node.reduce((n, child) => n + size(child), 0)
          : 1 +
            Object.entries(node)
              .filter(([key]) => key !== 'type')
              .reduce((n, [, child]) => n + size(child), 0);
  for (const { name, value: node } of lets) sizes.set(name, size(node));
  return size(result);
}
