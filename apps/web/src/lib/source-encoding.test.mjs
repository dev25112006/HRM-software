import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const sourceRoots = [path.join(appRoot, 'web', 'src'), path.join(appRoot, 'api', 'src')];
const schemaFile = path.resolve(appRoot, '..', 'schema.prisma');
const mojibakeMarkers = [
  String.fromCharCode(0x00c3),
  String.fromCharCode(0x00c2, 0x00b7),
  String.fromCharCode(0x00e2, 0x20ac),
  String.fromCharCode(0x00e2, 0x201a),
  String.fromCharCode(0x00c2, 0x00a3),
  String.fromCharCode(0x00c2, 0x00a5),
  String.fromCharCode(0x00c2, 0x20ac),
  String.fromCharCode(0x00d8, 0x00af, 0x002e, 0x00d8, 0x00a5),
  String.fromCharCode(0x00ef, 0x00bf, 0x00bd),
  String.fromCharCode(0xfffd),
];
const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);

async function collectSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectSourceFiles(fullPath));
    else if (sourceExtensions.has(path.extname(entry.name))) files.push(fullPath);
  }
  return files;
}

test('application TypeScript and JavaScript sources contain no known mojibake markers', async () => {
  const matches = [];
  for (const root of sourceRoots) {
    for (const file of await collectSourceFiles(root)) {
      const source = await readFile(file, 'utf8');
      if (mojibakeMarkers.some((marker) => source.includes(marker))) {
        matches.push(path.relative(appRoot, file));
      }
    }
  }
  const schema = await readFile(schemaFile, 'utf8');
  if (mojibakeMarkers.some((marker) => schema.includes(marker))) matches.push(path.relative(appRoot, schemaFile));
  assert.deepEqual(matches, []);
});
