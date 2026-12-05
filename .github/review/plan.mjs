// Prints `lenses=[...]` for $GITHUB_OUTPUT: the lenses that apply to this PR.
import { execFileSync } from 'node:child_process';
import { LENSES } from './lens-config.mjs';

const { BASE_SHA, HEAD_SHA } = process.env;
const changed = execFileSync('git', ['diff', '--name-only', `${BASE_SHA}...${HEAD_SHA}`], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

// Changes to CI configuration (including this review setup) are not reviewed by the lenses.
const reviewable = changed.filter((f) => !f.startsWith('.github/'));

const lenses = reviewable.length === 0
  ? []
  : Object.entries(LENSES)
      .filter(([, cfg]) => !cfg.paths || reviewable.some((f) => cfg.paths.some((re) => re.test(f))))
      .map(([name]) => name);

console.log(`lenses=${JSON.stringify(lenses)}`);
console.error(`Changed files: ${changed.length}. Lenses: ${lenses.join(', ') || 'none'}`);
