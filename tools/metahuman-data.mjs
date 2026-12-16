#!/usr/bin/env node
/**
 * Fetches the MetaHuman files the hero is made from into public/metahuman (git-ignored; the build
 * copies them into dist). They are Epic Games MetaHuman content (see README_ORIGIN.md, kept next
 * to them): shipped only inside the built game, never committed.
 *
 * The source is the Actors release archive `metahuman-data-<n>` (the files Actors' own MetaHuman
 * creator serves). The hero is made with `MetaHuman.create` from the template character
 * (`Neutral`), so only it and the shared libraries are kept (face sliders, body controls, skins,
 * irises, grooms, the Actors-wardrobe map); the 20 preset characters are left out.
 *
 *   npm run metahuman            (also runs after npm install)
 *   npm run metahuman -- --force
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The archive (an Actors release asset). A new archive: change this line. */
export const METAHUMAN_DATA = 'metahuman-data-3';
const URL = `https://github.com/ArndRosemeier/Actors/releases/download/${METAHUMAN_DATA}/${METAHUMAN_DATA}.tar.gz`;
/** What the hero needs from the archive (paths inside it). */
const KEEP = ['README_ORIGIN.md', 'controls.json', 'controls.bin', 'face.json', 'face.bin', 'makehuman.json', 'makehuman.bin', 'expressions.json', 'Neutral', 'skins', 'eyes', 'hair'];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'public/metahuman');
const stamp = join(dest, '.data');
const force = process.argv.includes('--force');

if (!force && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === METAHUMAN_DATA) process.exit(0);
if (process.env.SCALE_SKIP_METAHUMAN) {
  console.log('metahuman: SCALE_SKIP_METAHUMAN set, skipped');
  process.exit(0);
}

const cache = join(root, '.cache');
mkdirSync(cache, { recursive: true });
const archive = join(cache, `${METAHUMAN_DATA}.tar.gz`);
if (!existsSync(archive)) {
  console.log(`metahuman: fetching ${URL} (about 350 MB, once)`);
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`metahuman: ${URL}: ${res.status} ${res.statusText}`);
  const part = `${archive}.part`;
  writeFileSync(part, Buffer.from(await res.arrayBuffer()));
  renameSync(part, archive);
}

// Unpack into a fresh folder, then keep what the hero needs.
const tmp = join(cache, 'metahuman-unpack');
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
execFileSync('tar', ['-xzf', archive, '-C', tmp], { stdio: 'inherit' });
// (The archive may hold the files at its top level or in one folder.)
const top = existsSync(join(tmp, 'index.json')) ? tmp : join(tmp, 'metahuman');
if (!existsSync(join(top, 'index.json'))) throw new Error('metahuman: the archive has no index.json');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const k of KEEP) if (existsSync(join(top, k))) renameSync(join(top, k), join(dest, k));
const index = JSON.parse(readFileSync(join(top, 'index.json'), 'utf8'));
writeFileSync(join(dest, 'index.json'), JSON.stringify({ ...index, characters: ['Neutral'] }, null, 1));
rmSync(tmp, { recursive: true, force: true });
writeFileSync(stamp, `${METAHUMAN_DATA}\n`);
console.log(`metahuman: ${METAHUMAN_DATA} unpacked into public/metahuman`);
