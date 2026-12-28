#!/usr/bin/env node
/**
 * Lightweight syntax check for every JavaScript module in the repository.
 * Uses Node's built-in parser via `node --check`; no extra dependencies.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = ['src', 'public', 'scripts', 'test'];
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (full.endsWith('.js') || full.endsWith('.mjs')) files.push(full);
  }
}

for (const target of targets) walk(path.join(root, target));

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed += 1;
    console.error(`Syntax error in ${path.relative(root, file)}:\n${result.stderr}`);
  }
}

if (failed) {
  console.error(`\n${failed} file(s) failed syntax check.`);
  process.exit(1);
}
console.log(`Syntax check passed for ${files.length} file(s).`);
