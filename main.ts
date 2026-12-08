// NEON STRIKER CUP — make.fun entry program (Node 22, standard library only).
//
// Hands the entry in the way the bounty gate expects: copies game/ and
// screenshots/ from beside this file to the output directory (/output in the
// grader, or $MAKEFUN_OUTPUT_DIR outside it) and writes dossier.json there
// with buildDossier from the vendored make.fun library, byte for byte what
// the scorer rebuilds and compares against.
//
// Run locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps (the bounty's gate): only text_max_bytes shapes the
// dossier's bytes; the rest make this program refuse exactly what the
// scorer would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('NEON STRIKER CUP handed in ->', out);
} catch (err) {
  if (err instanceof DossierError) {
    console.error('main.ts: no dossier.json written:', err.message, err.limit ? `(cap: ${err.limit})` : '');
    process.exitCode = 1;
  } else {
    throw err;
  }
}
