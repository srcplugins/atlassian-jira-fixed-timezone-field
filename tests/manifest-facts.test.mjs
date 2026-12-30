// Manifest facts the spec's Modules and Surfaces
// tables rely on and nothing offline pins: a hosted journey would notice each, minutes later.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const [field, ...others] = manifest.modules['jira:customFieldType'];

test('one field type: a datetime, so the stored value is an instant JQL and REST understand', () => {
  assert.deepEqual(others, []);
  assert.equal(field.type, 'datetime');
  assert.deepEqual(Object.keys(manifest.modules).sort(), ['function', 'jira:customFieldType']);
});

test('the formatter also renders exports (the CSV column shows the zone)', () => {
  assert.equal(field.view.formatter.export, true);
  assert.equal(typeof field.view.formatter.expression, 'string');
});

test('the editor is inline on the view, Create and transition screens, and both resources exist', () => {
  assert.deepEqual(field.edit, {
    resource: 'field-edit',
    render: 'native',
    isInline: true,
    experience: ['issue-view', 'issue-create', 'issue-transition'],
  });
  assert.deepEqual(field.contextConfig, { resource: 'field-config', render: 'native' });
  for (const key of [field.edit.resource, field.contextConfig.resource]) {
    const resource = manifest.resources.find((r) => r.key === key);
    assert.ok(resource && existsSync(new URL(`../${resource.path}`, import.meta.url)), key);
  }
});

test('two read scopes, no egress, and licensing on', () => {
  assert.deepEqual(manifest.permissions, {
    scopes: ['read:jira-work', 'read:custom-field-contextual-configuration:jira'],
  });
  assert.equal(manifest.app.licensing.enabled, true);
  assert.equal(manifest.remotes, undefined);
});
