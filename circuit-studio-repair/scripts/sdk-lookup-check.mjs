import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./sdk-lookup.mjs', import.meta.url));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'circuit-sdk-lookup-'));
const classes = path.join(root, 'classes');
const className = 'SCH_Example';

function section(anchor, name, signature) {
  return [`### ${anchor}`, '', `# SCH\\_Example.${name.replaceAll('_', '\\_')}() method`, '',
    '## Signature', '', '```typescript', signature, '```', ''].join('\r\n');
}

function invoke(...args) {
  const { status, stdout, error } = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', env: { ...process.env, EASYEDA_API_REFERENCES: root },
  });
  if (error) throw error;
  return { status, result: JSON.parse(stdout) };
}

try {
  await fs.mkdir(classes);
  const sample = [section('getone', 'getOne', 'function getOne(id: string): Item;'),
    section('getone_1', 'getOne', 'function getOne(ids: string[]): Item[];'),
    section('getstate_id', 'getState_Id', 'function getState_Id(): string;'),
    section('wrong', 'wrong', 'function another(): number;')].join('\r\n');
  await fs.writeFile(path.join(classes, `${className}.md`), sample);

  await test('Exact method lookup preserves overloads, underscores and line citations', () => {
    const { status, result } = invoke(className, 'getOne', 'getState_Id');
    assert.equal(status, 0);
    assert.equal(result.source, `classes/${className}.md`);
    assert.deepEqual(result.results.map(entry => entry.method), ['getOne', 'getOne', 'getState_Id']);
    const lines = sample.trimEnd().split('\r\n');
    for (const entry of result.results) {
      assert.match(lines[entry.startLine - 1], /^### /);
      assert.equal(lines[entry.signatureLine - 1], entry.signature);
      assert.ok(entry.endLine <= lines.length && entry.endLine >= entry.signatureLine);
    }
  });

  await test('Absent and malformed signatures remain unresolved', () => {
    const { status, result } = invoke(className, 'getOne', 'getone', 'wrong');
    assert.equal(status, 1);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.missing, ['getone']);
    assert.equal(result.results.at(-1).signature, null);
    assert.ok(result.fallback);
    assert.equal(invoke(className.toLowerCase(), 'getOne').result.status, 'no-match');
    assert.equal(invoke(className, 'get').result.status, 'no-match');
  });

  await test('Class index is distinct and an explicit reference path is authoritative', () => {
    assert.deepEqual(invoke('--references', root, className).result.methods, ['getOne', 'getState_Id', 'wrong']);
    assert.equal(invoke(className, '--references', path.join(root, 'absent')).result.status, 'unavailable');
    assert.equal(invoke('../SCH_Example', 'getOne').result.status, 'invalid-query');
    assert.equal(invoke(className, 'a', 'b', 'c', 'd', 'e', 'f', 'g').result.status, 'invalid-query');
  });

  await test('A bounded result keeps excess overloads visible in the total', async () => {
    const overloads = Array.from({ length: 13 }, (_, i) => section(`read_${i}`, 'read', `function read(x: ${i}): number;`));
    await fs.writeFile(path.join(classes, `${className}.md`), overloads.join('\n'));
    const { result } = invoke(className, 'read');
    assert.equal(result.status, 'partial');
    assert.equal(result.totalMatchingSections, 13);
    assert.equal(result.results.length, 12);
  });
} finally {
  if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('circuit-sdk-lookup-')) {
    await fs.rm(root, { recursive: true, force: true });
  }
}
