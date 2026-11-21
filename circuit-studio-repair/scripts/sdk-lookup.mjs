import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const usage = 'Usage: node sdk-lookup.mjs CLASS [METHOD ...] [--references DIR]';
const identifier = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;
const maxMethods = 6;
const maxIndexEntries = 50;
const maxSignatures = 12;
const maxSignatureLength = 2048;
const maxFileBytes = 1024 * 1024;

function parseArguments(args) {
  const names = [];
  let directory;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--references') {
      const value = args[++index];
      if (directory || !value || value.startsWith('--')) throw new Error(usage);
      directory = value;
    } else {
      if (!identifier.test(args[index])) throw new Error(`Use exact SDK identifiers. ${usage}`);
      names.push(args[index]);
    }
  }
  const [className, ...methods] = names;
  if (!className || methods.length > maxMethods || new Set(methods).size !== methods.length) {
    throw new Error(`Select one class and up to ${maxMethods} distinct methods. ${usage}`);
  }
  return { className, methods, directory };
}

async function referenceRoot(directory) {
  const override = directory || process.env.EASYEDA_API_REFERENCES;
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const candidates = override ? [override] : [
    fileURLToPath(new URL('../../easyeda-api/references/', import.meta.url)),
    path.join(codexHome, 'skills', 'easyeda-api', 'references'),
  ];
  for (const candidate of candidates) {
    if (/^(?:[\\/]{2}|[A-Za-z]+:\/\/)/.test(candidate)) throw new Error('Select a local filesystem directory.');
    try {
      const root = await fs.realpath(candidate);
      const classes = path.join(root, 'classes');
      if (await fs.realpath(classes) !== classes) throw new Error('The classes directory redirects outside the selected reference path.');
      if ((await fs.stat(classes)).isDirectory()) return root;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }
  throw new Error('Set --references to the installed EasyEDA references directory containing classes/.');
}

function methodSections(text, className) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const starts = [];
  for (const [index, line] of lines.entries()) if (/^###\s/.test(line)) starts.push(index);
  const sections = [];
  for (const [index, start] of starts.entries()) {
    const end = starts[index + 1] ?? lines.length;
    const linesInSection = lines.slice(start, end);
    // The SDK lowercases section anchors and numbers overloads (e.g. get_1).
    // Its title preserves the case and underscores of the actual JS method.
    const titleLine = linesInSection.find(line => line.startsWith('# '));
    const title = titleLine?.replaceAll('\\_', '_').match(/^# (\w+)\.(\w+)\(\) method\s*$/);
    if (!title || title[1] !== className || !identifier.test(title[2])) continue;
    const method = title[2];
    const signatureHeader = linesInSection.findIndex(line => /^## Signature\s*$/.test(line));
    let fence = signatureHeader + 1;
    while (fence < linesInSection.length && !linesInSection[fence].trim()) fence++;
    let signature = null;
    if (signatureHeader >= 0 && /^```typescript\s*$/.test(linesInSection[fence])) {
      const closingFence = linesInSection.findIndex((line, i) => i > fence && /^```\s*$/.test(line));
      if (closingFence > fence) {
        const code = linesInSection.slice(fence + 1, closingFence).join('\n').trim();
        if (code.length <= maxSignatureLength && /^function\s+(\w+)\s*[<(]/.exec(code)?.[1] === method) signature = code;
      }
    }
    sections.push({ method, startLine: start + 1, endLine: end, signatureLine: signature ? start + fence + 2 : null, signature });
  }
  return sections;
}

async function lookup({ className, methods, directory }) {
  const references = await referenceRoot(directory);
  const classes = path.join(references, 'classes');
  const classFile = `${className}.md`;
  // Enforce the documented spelling on case-insensitive filesystems too.
  if (!(await fs.readdir(classes)).includes(classFile)) {
    return { status: 'no-match', references, className, fallback: 'Check the class name in the local _index.md, then retry.' };
  }
  const file = path.join(classes, classFile);
  if (await fs.realpath(file) !== file) throw new Error('The class reference redirects outside the selected file path.');
  const metadata = await fs.stat(file);
  if (!metadata.isFile() || metadata.size > maxFileBytes) throw new Error('The class reference must be a regular file of at most 1 MiB.');
  const sections = methodSections(await fs.readFile(file, 'utf8'), className);
  const source = `classes/${classFile}`;
  if (!methods.length) {
    const names = [...new Set(sections.map(section => section.method))];
    return { status: 'class-index', references, source, className, methodCount: names.length,
      methods: names.slice(0, maxIndexEntries), truncated: names.length > maxIndexEntries };
  }
  const selected = methods.flatMap(method => sections.filter(section => section.method === method));
  const missing = methods.filter(method => !selected.some(section => section.method === method));
  const results = selected.slice(0, maxSignatures);
  const incomplete = missing.length > 0 || results.length < selected.length || results.some(section => !section.signature);
  const status = results.length === 0 ? 'no-match' : incomplete ? 'partial' : 'matched';
  const response = { status, references, source, className, missing, totalMatchingSections: selected.length, results };
  if (incomplete) response.fallback = 'Inspect the cited local class file for exact signatures and remarks, or rerun with fewer methods. Keep any unresolved call out of the patch.';
  return response;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(`${usage}\nDIR contains classes/. Select up to ${maxMethods} case-sensitive method names. Omit methods for a class index.`);
    return;
  }
  let query;
  try {
    query = parseArguments(args);
    const result = await lookup(query);
    console.log(JSON.stringify(result, null, 2));
    if (!['matched', 'class-index'].includes(result.status)) process.exitCode = 1;
  } catch (error) {
    const status = query ? 'unavailable' : 'invalid-query';
    console.log(JSON.stringify({ status, message: error.message }, null, 2));
    process.exitCode = 2;
  }
}

await main();
