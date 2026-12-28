#!/usr/bin/env node
/**
 * Generate a local .env file with strong random secrets.
 * Existing files are never overwritten unless --force is passed.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplePath = path.join(root, '.env.example');
const targetPath = path.join(root, '.env');
const force = process.argv.includes('--force');

if (existsSync(targetPath) && !force) {
  console.log('.env already exists — leaving it untouched. Use "npm run setup -- --force" to replace it.');
  process.exit(0);
}

const token = randomBytes(24).toString('hex');
const sessionSecret = randomBytes(32).toString('hex');

let content = readFileSync(examplePath, 'utf8');
content = content.replace(/^WEB_ACCESS_TOKEN=.*$/m, `WEB_ACCESS_TOKEN=${token}`);
content = content.replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${sessionSecret}`);

writeFileSync(targetPath, content, { mode: 0o600 });
try {
  chmodSync(targetPath, 0o600);
} catch {
  // Best effort on platforms without POSIX permissions.
}

console.log('Created .env with fresh random secrets (permissions: 600).');
console.log('');
console.log(`  WEB_ACCESS_TOKEN=${token}`);
console.log('');
console.log('Keep this token private — it is the password for the web console.');
console.log('Next steps:');
console.log('  1. npm start');
console.log(`  2. Open http://127.0.0.1:8787 and sign in with the token above.`);
console.log('  3. Enable "Local scripts" on an OpenBot agent so the server can read its automation credentials.');
