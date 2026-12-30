// Hosted acceptance for Fixed Timezone Field (`npx forge-test suite <name> [--only a,b]`):
// delivery to the Forge development environment, then the journeys. A failed delivery step stops
// it; a failed journey's work items are cleaned up by the fixture run.
// The other space types' fixture profiles, so `forge-test cleanup` can recover their runs.
import './tests/hosted/support/spaces.mjs';

/** The guarded Forge CLI wrapper (only development without the owner's opt-in). */
export const forge = ['node', 'config/forge.mjs'];
/**
 * What the hosted runs change, so other apps' runs can share the site: this app's installation,
 * and in the app's own fixture spaces (one per space type) its prepared field's context zone and disposable work items.
 */
export const leaseUses = ['app:fixed-timezone-field', 'jira:fixed-timezone-field-spaces'];

const step = (name, command, env = {}, more = {}) => ({ name, command, env, ...more });
const prerequisite = (name, command) => step(name, command, {}, { prerequisite: true });
const forgeTest = (...args) => ['npx', 'forge-test', ...args];

const doctor = prerequisite('Jira credentials', forgeTest('doctor'));
const deploy = prerequisite('Deploy to development', [
  ...forge,
  'deploy',
  '-e',
  'development',
  '--non-interactive',
]);
const install = prerequisite('Install or upgrade on the primary site', forgeTest('install'));
const prepare = step(
  'Prepared field',
  ['node', 'tests/hosted/prepare-field.mjs'],
  { FIXED_TIMEZONE_PREPARE: '1' },
  { prerequisite: true },
);
// The other space types, and the main fixture space's marked workflow, transition screen and board card field:
// created once, verified on every run.
const spaces = step(
  'Prepared spaces',
  ['node', 'tests/hosted/prepare-spaces.mjs'],
  { FIXED_TIMEZONE_PREPARE: '1' },
  { prerequisite: true },
);
const transitionBoard = step(
  'Prepared transition screen and board',
  ['node', 'tests/hosted/prepare-transition-board.mjs'],
  { FIXED_TIMEZONE_PREPARE: '1' },
  { prerequisite: true },
);
const journeys = step(
  'Feature journeys',
  forgeTest('lane', 'features'),
  {},
  { cleanup: 'fixtures' },
);

export const suites = {
  features: [doctor, deploy, install, prepare, spaces, transitionBoard, journeys],
  full: [doctor, deploy, install, prepare, spaces, transitionBoard, journeys],
  // Publish deploys its tagged build to development itself, then runs this.
  release: [doctor, install, prepare, spaces, transitionBoard, journeys],
};
