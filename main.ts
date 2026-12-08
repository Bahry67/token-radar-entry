// Token launch radar entry (token-radar-01, Node 22 standard library only).
//
// Reads the sealed DefiLlama snapshot, ranks every protocol that records no token
// by the implied-value model in lib/model.ts, and writes the entry's outputs:
// board.json (the ranked board), data.js (the dashboard's data), dashboard/ and
// screenshots/ copied across, and dossier.json from the vendored make.fun library.
//
// Local run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;

function argValue(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? undefined : eq.slice(name.length + 3);
}

const inputArg = argValue('input') ?? process.env.MAKEFUN_INPUT ?? '/input';
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = argValue('output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: board refused by local gate check: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
const boardJson = `${JSON.stringify({ rows: board })}\n`;
if (Buffer.byteLength(boardJson) > 8 * 1024 * 1024) {
  process.stderr.write('token radar: board.json exceeds the 8 MiB gate cap\n');
  process.exit(1);
}
writeFileSync(join(out, 'board.json'), boardJson);
writeFileSync(join(out, 'data.js'), dataScript(board, radar));

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const dashBytes = dashFiles.reduce((sum, name) => sum + statSync(join(out, 'dashboard', name)).size, 0);
if (dashFiles.length > 400 || dashBytes > 4 * 1024 * 1024) {
  process.stderr.write(`token radar: dashboard/ is ${dashFiles.length} files, ${dashBytes} bytes: past the gate caps\n`);
  process.exit(1);
}
if (dashBytes >= TEXT_MAX_BYTES) {
  process.stderr.write(`token radar: warning: dashboard source is ${dashBytes} bytes; the dossier text cap is ${TEXT_MAX_BYTES}, so the judge would read it cut\n`);
}
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, the entry needs 3 to 4\n`);
  process.exit(1);
}
for (const name of shots) {
  const size = statSync(join(out, 'screenshots', name)).size;
  if (size > 512 * 1024) {
    process.stderr.write(`token radar: screenshots/${name} is ${size} bytes, past the 512 KiB cap\n`);
    process.exit(1);
  }
}

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
if (Buffer.byteLength(dossier) > 1.5 * 1024 * 1024) {
  process.stderr.write('token radar: dossier.json exceeds the 1.5 MiB gate cap\n');
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier);

const top = board.slice(0, 3).map((r) => `#${r.rank} ${r.name}`).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${board.length} rows (${radar.early_size} early below the floor, ${radar.live_size} with a trading token set aside)\n` +
    `token radar: top of the board: ${top}\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files, ${dashBytes} bytes), screenshots/ (${shots.length} images), dossier.json (${Buffer.byteLength(dossier)} bytes) to ${out}\n`,
);
