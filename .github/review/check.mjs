// Publishes review results as GitHub check runs.
//   start  -> opens review/<lens> as in_progress
//   finish -> reads Claude's verdict and closes review/<lens> with annotations
//   gate   -> reads every expected review/<lens> and publishes review/gate
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { LENSES } from './lens-config.mjs';

const { GH_TOKEN, REPO, HEAD_SHA, LENS } = process.env;
const STATE = '/tmp/check-run-id';
const MAX_ANNOTATIONS_PER_CALL = 50;

async function gh(method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
}

const checkName = (lens) => `review/${lens}`;

async function start() {
  const run = await gh('POST', '/check-runs', {
    name: checkName(LENS),
    head_sha: HEAD_SHA,
    status: 'in_progress',
    output: { title: `${LENSES[LENS].title}: reviewing…`, summary: 'Review in progress.' },
  });
  writeFileSync(STATE, String(run.id));
}

function readVerdict() {
  if (!existsSync('/tmp/claude-out.json')) return { error: 'The lens produced no output.' };
  let out;
  try {
    out = JSON.parse(readFileSync('/tmp/claude-out.json', 'utf8'));
  } catch {
    return { error: 'The lens output is not valid JSON.' };
  }
  if (out.is_error) return { error: `Claude returned an error: ${out.result ?? out.subtype}` };
  let verdict = out.structured_output;
  if (!verdict && typeof out.result === 'string') {
    const text = out.result;
    try {
      verdict = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } catch {
      return { error: 'Could not find a verdict in the lens output.' };
    }
  }
  if (!verdict || !Array.isArray(verdict.findings)) return { error: 'The verdict has no findings list.' };
  return { verdict, cost: out.total_cost_usd, turns: out.num_turns };
}

/** Explains why Claude Code exited with an error, from its JSON output if there is one. */
function claudeFailure() {
  if (!existsSync('/tmp/claude-out.json')) return null;
  const raw = readFileSync('/tmp/claude-out.json', 'utf8').trim();
  if (!raw) return null;
  try {
    const out = JSON.parse(raw);
    const reason = out.subtype === 'error_max_turns'
      ? `Claude Code hit the turn limit (${out.num_turns ?? '?'} turns).`
      : `Claude Code ended with "${out.subtype ?? 'error'}".`;
    const detail = typeof out.result === 'string' && out.result ? `\n\n${out.result.slice(0, 2000)}` : '';
    return reason + detail;
  } catch {
    return `Claude Code failed:\n\n${raw.slice(0, 2000)}`;
  }
}

const LEVEL = { blocker: 'failure', major: 'failure', minor: 'warning' };

async function finish() {
  const id = existsSync(STATE) ? readFileSync(STATE, 'utf8').trim() : null;
  if (!id) throw new Error('No check run was opened for this lens.');
  const title = LENSES[LENS].title;
  const { verdict, error, cost, turns } = process.env.RUN_OUTCOME === 'success'
    ? readVerdict()
    : { error: existsSync('/tmp/lens-error')
        ? readFileSync('/tmp/lens-error', 'utf8').trim()
        : claudeFailure() ?? `The lens step ended with outcome "${process.env.RUN_OUTCOME}".` };

  if (error) {
    // A lens that could not run is not a pass: the gate treats this as a failure.
    await gh('PATCH', `/check-runs/${id}`, {
      status: 'completed',
      conclusion: 'neutral',
      output: { title: `${title}: did not run`, summary: error },
    });
    return;
  }

  const changed = new Set(
    readFileSync('/tmp/pr.diff', 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('+++ b/'))
      .map((l) => l.slice(6)),
  );
  const annotations = verdict.findings
    .filter((f) => changed.has(f.path))
    .map((f) => ({
      path: f.path,
      start_line: f.line,
      end_line: f.line,
      annotation_level: LEVEL[f.severity] ?? 'notice',
      title: `[${f.severity}] ${f.title}`.slice(0, 255),
      message: f.detail,
    }));

  const counts = { blocker: 0, major: 0, minor: 0 };
  for (const f of verdict.findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  const failed = counts.blocker + counts.major > 0;

  const lines = [
    verdict.summary,
    '',
    `| blocker | major | minor |`,
    `|---|---|---|`,
    `| ${counts.blocker} | ${counts.major} | ${counts.minor} |`,
    '',
    ...verdict.findings.map((f) => `- **[${f.severity}]** \`${f.path}:${f.line}\` ${f.title}`),
    '',
    `<sub>model: ${LENSES[LENS].model} · turns: ${turns ?? '?'} · cost: ${cost != null ? `$${cost.toFixed(3)}` : '?'}</sub>`,
  ];
  const output = {
    title: failed
      ? `${title}: ${counts.blocker + counts.major} issue(s) to fix`
      : `${title}: no blocking issues`,
    summary: lines.join('\n').slice(0, 65000),
  };

  // The Checks API takes at most 50 annotations per call, so send them in batches.
  const batches = [];
  for (let i = 0; i < annotations.length; i += MAX_ANNOTATIONS_PER_CALL) {
    batches.push(annotations.slice(i, i + MAX_ANNOTATIONS_PER_CALL));
  }
  for (const batch of batches.slice(0, -1)) {
    await gh('PATCH', `/check-runs/${id}`, { output: { ...output, annotations: batch } });
  }
  await gh('PATCH', `/check-runs/${id}`, {
    status: 'completed',
    conclusion: failed ? 'failure' : 'success',
    output: { ...output, annotations: batches.at(-1) ?? [] },
  });
}

async function gate() {
  const expected = JSON.parse(process.env.EXPECTED || '[]');
  const rows = [];
  let pass = true;
  for (const lens of expected) {
    const { check_runs: runs } = await gh(
      'GET',
      `/commits/${HEAD_SHA}/check-runs?check_name=${encodeURIComponent(checkName(lens))}&filter=latest`,
    );
    const run = runs[0];
    const conclusion = run?.conclusion ?? 'missing';
    if (conclusion !== 'success') pass = false;
    rows.push(`| ${checkName(lens)} | ${conclusion} | ${run?.output?.title ?? ''} |`);
  }
  const summary = expected.length === 0
    ? 'No lens applies to the files in this pull request.'
    : ['| Check | Result | Notes |', '|---|---|---|', ...rows].join('\n');
  await gh('POST', '/check-runs', {
    name: 'review/gate',
    head_sha: HEAD_SHA,
    status: 'completed',
    conclusion: pass ? 'success' : 'failure',
    output: {
      title: pass ? 'All review lenses passed' : 'At least one review lens did not pass',
      summary,
    },
  });
  if (!pass) process.exitCode = 1;
}

const cmd = process.argv[2];
await ({ start, finish, gate }[cmd] ?? (() => { throw new Error(`Unknown command: ${cmd}`); }))();
