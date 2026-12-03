/*
 * token-radar-01: rank pre-token protocols by implied value.
 *
 * Takes the sealed snapshot -- a directory holding snapshot.json, or the
 * file itself -- scores every protocol with the model in lib/model.ts, and
 * writes one complete output directory: board.json (the ranked board),
 * data.js (the same data as a script the dashboard loads), dashboard/ (the
 * static page), screenshots/ (three stills, the dossier's cover images),
 * and dossier.json (the make.fun dossier, written last from the outputs).
 *
 * The build is fully deterministic: the same snapshot always produces the
 * same bytes. No clock, no random number, no network call, and no input
 * other than the snapshot and the two knobs below.
 *
 * Knobs: --input <snapshot.json|directory>, default /input (the sealed
 * mount); --output <directory>, default $MAKEFUN_OUTPUT_DIR, else /output.
 * Local run: MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
 */

// --- imports ---------------------------------------------------------------
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from './lib/model.ts';
import {
  buildDossier,
} from './vendor/makefun-board.ts';

// --- limits the scorer enforces --------------------------------------------
// These mirror reference/gate.json. Only the text cap shapes the dossier's
// bytes; the screenshot and dashboard caps only refuse a build that breaks
// them, so they never change what a passing build writes.
const DOSSIER_TEXT_BYTES = 65_536;
const SHOT_LIMIT = { max: 4, maxBytes: 524_288 };
const DASHBOARD_LIMIT = { maxFiles: 400, maxBytes: 4_194_304 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// --- command line ----------------------------------------------------------
// Reads `--name value` or `--name=value` from the arguments. The space form
// is looked up first, so it wins when both spellings are given at once.
function flagValue(flag: string, fallback: string): string {
  const args = process.argv.slice(2);
  for (let i = 0; i + 1 < args.length; i += 1) {
    if (args[i] === `--${flag}`) return args[i + 1] as string;
  }
  const joined = `--${flag}=`;
  for (const token of args) {
    if (token.startsWith(joined)) return token.slice(joined.length);
  }
  return fallback;
}

// --- small helpers ---------------------------------------------------------
// Writes one complaint line and stops with the given status.
function die(message: string, status: number): never {
  process.stderr.write(`${message}\n`);
  process.exit(status);
}

// Copies one directory's regular files into `target`, skipping dotfiles, and
// returns the copied names in directory order. A missing source copies
// nothing; the dossier step below is what complains about a missing page.
function mirrorFiles(source: string, target: string): string[] {
  if (!fs.existsSync(source)) return [];
  fs.mkdirSync(target, { recursive: true });
  const names: string[] = [];
  for (const name of fs.readdirSync(source)) {
    if (name.charAt(0) === '.') continue;
    const from = path.join(source, name);
    if (!fs.statSync(from).isFile()) continue;
    fs.copyFileSync(from, path.join(target, name));
    names.push(name);
  }
  return names;
}

// --- the build -------------------------------------------------------------
function run(): void {
  const inputGiven = flagValue('input', '/input');
  const snapshotPath = inputGiven.endsWith('.json')
    ? inputGiven
    : path.join(inputGiven, 'snapshot.json');
  if (!fs.existsSync(snapshotPath)) {
    die(
      `token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`,
      2,
    );
  }
  const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(fs.readFileSync(snapshotPath, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const problem = boardIssue(board, snapshot);
  if (problem !== null) {
    die(`token radar: the model wrote a board the gate refuses: ${problem}`, 1);
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  fs.writeFileSync(path.join(outDir, 'data.js'), dataScript(radar));

  const repoRoot = url.fileURLToPath(new URL('.', import.meta.url));
  mirrorFiles(path.join(repoRoot, 'dashboard'), path.join(outDir, 'dashboard'));
  const shots = mirrorFiles(path.join(repoRoot, 'screenshots'), path.join(outDir, 'screenshots'));
  if (shots.length < 3) {
    die(
      `token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`,
      1,
    );
  }
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) {
      die(
        `token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`,
        1,
      );
    }
  }

  // The dossier is written last: the scorer rebuilds it from this output
  // directory and compares bytes, so it must see the finished dashboard.
  const dossierCaps = {
    text_max_bytes: DOSSIER_TEXT_BYTES,
    screenshots: { max: SHOT_LIMIT.max, max_bytes: SHOT_LIMIT.maxBytes },
    dashboard: { max_files: DASHBOARD_LIMIT.maxFiles, max_bytes: DASHBOARD_LIMIT.maxBytes },
  };
  fs.writeFileSync(path.join(outDir, 'dossier.json'), buildDossier(outDir, dossierCaps));

  const summary = [
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)`,
    `token radar: wrote ${path.join(outDir, 'board.json')}, ${path.join(outDir, 'data.js')}, ${path.join(outDir, 'dashboard')} (3 files), ${path.join(outDir, 'screenshots')} (${shots.length} images) and ${path.join(outDir, 'dossier.json')}`,
  ];
  process.stdout.write(`${summary.join('\n')}\n`);
}

run();
