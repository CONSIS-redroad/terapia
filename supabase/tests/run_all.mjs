// PATH: supabase/tests/run_all.mjs | REQ-ID: TERAPIA-DB-T
// Uruchamia po kolei wszystkie testy migracji `NNNN_pglite.mjs` z tego katalogu (każdy w osobnym procesie).
// Kod wyjścia 0 = wszystkie przeszły. Dzięki temu gałęzie dokładające testy (0016, 0017) nie kłócą się o package.json.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(HERE).filter(f => /^\d{4}_pglite\.mjs$/.test(f)).sort();
let bad = 0;
for (const f of files) {
  console.log(`\n===== ${f} =====`);
  const r = spawnSync(process.execPath, [path.join(HERE, f)], { stdio: 'inherit' });
  if (r.status !== 0) { bad++; console.log(`!!!!! ${f}: kod wyjścia ${r.status}`); }
}
console.log(`\n${files.length - bad}/${files.length} plików testów OK`);
process.exit(bad ? 1 : 0);
