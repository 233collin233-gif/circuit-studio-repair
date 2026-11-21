import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { historyView, reportView } from './context-view.mjs';
import { appendRound, initHistory, loadHistoryContext, recordReport } from './history.mjs';
import { sha256 } from './report.mjs';

const script = fileURLToPath(new URL('./context-view.mjs', import.meta.url));
const example = name => fileURLToPath(new URL('../assets/examples/' + name + '.json', import.meta.url));
const scope = { project: 'view-test', document: 'SYNTHETIC-EXAMPLE' };

async function tempDir(t) {
  const parent = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(parent, 'circuit-context-view-'));
  t.after(async () => {
    const target = await fs.realpath(dir);
    assert.equal(path.dirname(target), parent);
    assert.ok(path.basename(target).startsWith('circuit-context-view-'));
    await fs.rm(target, { recursive: true });
  });
  return dir;
}

test('actual Hybrid retains its note, original error, absent freshness and exact affected pin', async () => {
  const file = example('hybrid'), summary = await reportView(file, {});
  assert.equal(summary.drcStatus, 'failed');
  assert.equal(summary.drcFreshness, 'not-established');
  assert.match(summary.checkError, /timeout/);
  assert.match(summary.items.find(row => row.id === 'N1').preview, /original input/);
  assert.deepEqual(await reportView(file, {}), summary);
  assert.ok(!JSON.stringify(summary).includes('initialSource'));
  assert.equal(summary.sha256, sha256(await fs.readFile(file)));
  const options = { id: 'E1', pointer: '/after/connections/endpoints/1/pins/0', sha256: summary.sha256 };
  const selection = await reportView(file, options);
  assert.equal(JSON.parse(selection.data).primitiveId, 'u1pout');
  assert.equal(selection.pointer, '/events/0/after/connections/endpoints/1/pins/0');
  await assert.rejects(reportView(file, { ...options, sha256: 'incorrect' }), /SHA-256 mismatch/);
});

test('searches full evidence beyond the preview and keeps duplicate Lint rows and summary', async () => {
  const found = await reportView(example('recorder'), { channel: 'event', find: 'u1pout' });
  assert.deepEqual(found.items.map(row => row.id), ['E1']);
  const file = example('lint');
  const first = await reportView(file, { find: 'ISOLATED NET', limit: '1' });
  const next = await reportView(file, { find: 'ISOLATED NET', offset: String(first.page.nextOffset), limit: '1' });
  assert.equal(first.page.total, 2);
  assert.equal(first.items[0].id, 'D2');
  assert.equal(next.items[0].id, 'D3');
  assert.equal(next.page.nextOffset, null);
  assert.equal((await reportView(file, { id: 'D4', pointer: '/isSummary' })).data, 'true');
  assert.equal((await reportView(file, { pointer: '/diag/rerun' })).data, 'false');
});

test('legacy timeline-only notes surface with pointers and no invented evidence IDs', async t => {
  const file = path.join(await tempDir(t), 'legacy.json'), note = { kind: 'note', text: 'Original note' };
  const extra = { kind: 'note', text: 'Another observation' };
  await fs.writeFile(file, JSON.stringify({ kind: 'hybrid', events: [], notes: [note], timeline: [note, extra] }));
  const index = await reportView(file, {});
  assert.equal(index.counts.note, 1);
  assert.equal(index.counts['timeline-note'], 1);
  assert.equal(index.drcStatus, 'absent');
  const found = await reportView(file, { channel: 'timeline-note', find: 'observation' });
  assert.equal(found.items[0].id, undefined);
  assert.equal(found.items[0].pointer, '/timeline/1');
  assert.equal((await reportView(file, { pointer: found.items[0].pointer + '/text' })).data, extra.text);
});

test('long Unicode text can be recovered without splitting characters; invalid pointers and limits fail', async t => {
  const dir = await tempDir(t), file = path.join(dir, 'notes.txt'), original = ' 😀中文\r\n'.repeat(480);
  await fs.writeFile(file, original);
  const overview = await reportView(file, {});
  assert.equal(overview.mode, 'text');
  assert.ok(overview.items[0].preview.endsWith('…'));
  assert.equal(overview.drcStatus, 'unverified');
  let offset = 0, recovered = '';
  do {
    const selected = await reportView(file, { id: 'T1', offset: String(offset), limit: '521' });
    assert.equal(selected.page.total, Array.from(original).length);
    assert.ok(selected.page.partial);
    assert.ok(!/[\uD800-\uDBFF]$/u.test(selected.data));
    recovered += selected.data;
    offset = selected.page.nextOffset;
  } while (offset !== null);
  assert.equal(recovered, original);
  for (const options of [{ limit: '5000' }, { id: 'T1', limit: '0' }, { offset: '-1' }, { offset: '2' },
    { id: 'D666' }, { pointer: '/toString' }, { pointer: '/bad~2' }, { id: 'T1', channel: 'note' }]) {
    await assert.rejects(reportView(file, options));
  }
});

test('dense long previews are paginated by byte size and omitted matches remain reachable', async t => {
  const file = path.join(await tempDir(t), 'large.json');
  await fs.writeFile(file, JSON.stringify({ kind: 'recorder', events: [], notes: Array(24).fill('\u0001'.repeat(5000)) }));
  const first = await reportView(file, { limit: '20' });
  assert.ok(first.page.returned >= 1 && first.page.returned < 20);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < 5200);
  assert.equal((await reportView(file, { offset: String(first.page.nextOffset) })).items[0].id, 'N' + (first.page.returned + 1));
  const detail = await reportView(file, { id: 'N24', offset: '4999' });
  assert.equal(detail.data, '\u0001');
  assert.equal(detail.page.nextOffset, null);
});

test('scoped history verifies all artifacts but shows only summaries, then the intended archived slice', async t => {
  const dir = await tempDir(t), history = path.join(dir, 'history'), code = path.join(dir, 'initial.js');
  const marker = '// archived test source; never run';
  await fs.writeFile(code, marker);
  await initHistory(history, { projectId: scope.project, documentId: scope.document });
  const request = { userRequest: 'Inspect the isolated net', goal: 'Identify the net', clarifications: [] };
  const old = await recordReport(history, { input: example('lint'), context: request, generationCode: code });
  const clarification = { id: 'Q1', question: 'Which pin?', answer: 'U1.1', at: '2026-10-01T09:01:00Z' };
  const latest = await recordReport(history, { input: example('hybrid'), context: { ...request,
    userRequest: 'Keep the original input', clarifications: [clarification], supersedes: [old.id] } });
  const legacy = await loadHistoryContext(history);
  assert.equal(legacy.entries[0].artifacts['supplied-generation.js'].content, marker);
  const view = await historyView(history, scope);
  assert.deepEqual(view.items.map(row => row.id), [latest.id, old.id]);
  assert.equal(view.currentReportEntryId, latest.id);
  assert.deepEqual((await historyView(history, { ...scope, find: 'WHICH PIN?' })).items.map(row => row.id), [latest.id]);
  assert.equal(view.items[0].clarifications, 1);
  assert.equal(view.items[0].supersedes, 1);
  assert.equal(view.items[1].suppliedGenerationCode, true);
  assert.ok(!JSON.stringify(view).includes(marker));
  assert.ok(!JSON.stringify(view).includes('initialSource'));
  assert.deepEqual(await historyView(history, scope), view);
  for (const key of ['document', 'project']) {
    await assert.rejects(historyView(history, { ...scope, [key]: 'unrelated' }), /scope mismatch/);
  }
  await assert.rejects(historyView(history, { project: scope.project }), /requires --project and --document/);
  await assert.rejects(historyView(history, { ...scope, head: old.id }), /head changed/);
  const id = latest.id, detail = await historyView(history, { ...scope, head: id, id, artifact: 'request.json', pointer: '/clarifications/0/answer' });
  assert.equal(detail.data, 'U1.1');
  assert.equal(detail.sha256, latest.files.find(file => file.file === 'request.json').sha256);
  assert.deepEqual((await historyView(history, { ...scope, id })).items, latest.files);
  await assert.rejects(historyView(history, { ...scope, id, artifact: '../escape' }), /Unknown artifact/);
  await fs.appendFile(legacy.entries[0].artifacts['supplied-generation.js'].file, 'tampered');
  await assert.rejects(historyView(history, scope), /artifact changed/);
});

test('a verified archived round keeps execution uncertainty, DRC failure and unassessed preservation visible', async t => {
  const dir = await tempDir(t), history = path.join(dir, 'history');
  await initHistory(history, { projectId: scope.project, documentId: scope.document });
  const input = await fs.readFile(example('hybrid'));
  const metadata = { roundId: 'synthetic-round', documentId: scope.document, inputSha256: sha256(input), status: 'execution-unknown' };
  const files = {
    'input.txt': input, 'repair-plan.json': await fs.readFile(example('hybrid-plan')), 'repair-prompt.md': 'synthetic historical prompt',
    'patch.js': '// synthetic archived code', 'baseline.json': JSON.stringify({ document: { uuid: scope.document } }),
    'execution-result.json': JSON.stringify({ ...metadata, checks: { drcStatus: 'failed', readback: 'captured',
      requirements: 'not-assessed', preservation: 'not-assessed' } })
  };
  const manifest = { ...metadata, schema: 'circuit-studio-round/v1', previousRoundId: null, previousManifest: null,
    stepId: 'inspect-1', planSha256: sha256(files['repair-plan.json']), codeSha256: sha256(files['patch.js']), artifacts: [] };
  for (const [file, bytes] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, file), bytes);
    manifest.artifacts.push({ file, bytes: Buffer.byteLength(bytes), sha256: sha256(bytes) });
  }
  const roundFile = path.join(dir, 'round.json');
  await fs.writeFile(roundFile, JSON.stringify(manifest));
  await appendRound(history, roundFile);
  const view = await historyView(history, { ...scope, find: 'execution-unknown' });
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].roundId, metadata.roundId);
  assert.equal(view.items[0].status, 'execution-unknown');
  assert.equal(view.items[0].drcStatus, 'failed');
  assert.equal(view.items[0].preservation, 'not-assessed');
  assert.ok(!JSON.stringify(view).includes(files['patch.js']));
});

test('normal CLI accepts an exact lookup and rejects unrelated flags', async () => {
  const run = promisify(execFile);
  const args = [script, 'report', example('hybrid')];
  const { stdout } = await run(process.execPath, [...args, '--id', 'LS', '--pointer', '/error']);
  assert.match(JSON.parse(stdout).data, /no fresh DRC/);
  await assert.rejects(run(process.execPath, [...args, '--project', 'unused']));
});
