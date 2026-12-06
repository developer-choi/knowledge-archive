/**
 * Picks the documents the validate skill's 「중복 설명 탐지」 must look at, and records the
 * baseline it measures from.
 *
 * Baseline = the HEAD the last full validate run took its scope from, kept per checkout (each
 * worktree has its own) in a gitignored file (.claude/cache/validate-last-full.txt). Documents
 * whose body did not change since then were already checked against each other by that run, so
 * only changed documents need checking. When the judging criteria change, unchanged documents
 * may judge differently, so `--full` ignores the baseline.
 *
 * "Changed" means the body changed: frontmatter-only edits (bulk key removals, priority tweaks)
 * cannot create or remove a duplicate explanation, and counting them would turn one bulk chore
 * into a full scan. Uncommitted and untracked files count as changed.
 *
 * Usage:
 *   npm run validate-dup-scope                       # print the scope from the stored baseline
 *   npm run validate-dup-scope -- --base <ref>       # print the scope from <ref> instead
 *   npm run validate-dup-scope -- --full             # print a full scope regardless of baseline
 *   npm run validate-dup-scope -- --mark <sha>       # store <sha> as the baseline
 *
 * Output (scope):
 *   첫 줄 `범위: 전체 (<사유>)` — check every document
 *   첫 줄 `범위: 바뀐 문서 N개 (기준점 <sha>)` — then one line per document (after the HEAD line):
 *   둘째 줄 `기준점으로 적을 HEAD: <sha>` — what `--mark` should store once the run completes
 *   `판정 기준 파일이 기준점 뒤 바뀜: …` — criteria changed since the baseline; decide on --full
 *     `  <path>`          — body changed: check whether it explains another dedicated doc's topic
 *     `  <path> [전용]`   — knowledge/ doc added or renamed: also check whether any other doc
 *                           explains its topic
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const KA_ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE_FILE = path.join(KA_ROOT, '.claude', 'cache', 'validate-last-full.txt');
const DIRS = ['knowledge', 'reference', 'explained'];
// Where the duplicate-explanation criteria and the dedicated-doc rule live.
const CRITERIA_FILES = ['.claude/skills/validate/SKILL.md', 'meta/conventions/file-placement.md'];

function git(args: string[]): string {
  // stderr is kept out of our output: a failed `git show` just means "not in base".
  // quotePath=false: otherwise non-ASCII paths come back quoted and octal-escaped, fail the .md
  // check, and silently drop out of the scope.
  return execFileSync('git', ['-c', 'core.quotePath=false', '-C', KA_ROOT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function tryGit(args: string[]): string | null {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function body(text: string): string {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = normalized.match(/^---\n[\s\S]*?\n---\n/);
  return (m ? normalized.slice(m[0].length) : normalized).trim();
}

function die(msg: string): never {
  console.error(msg);
  process.exit(2);
}

const args = process.argv.slice(2);

function argValue(flag: string): string | undefined {
  const i = args.indexOf(flag);
  if (i === -1) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) die(`${flag} 뒤에 커밋을 준다`);
  return v;
}

function resolveCommit(ref: string): string | null {
  return tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])?.trim() || null;
}

if (args.includes('--mark')) {
  // The baseline must be the HEAD the scope was taken from, not the HEAD at the end of the run:
  // commits landing in between were never checked and would otherwise hide behind the baseline.
  const ref = argValue('--mark');
  const sha = resolveCommit(ref!) ?? die(`커밋을 찾지 못했다: ${ref}`);
  fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
  fs.writeFileSync(BASELINE_FILE, sha + '\n');
  console.log(`기준점 갱신: ${sha}`);
  process.exit(0);
}

// Every scope output names the HEAD it was taken from, for a later `--mark <sha>`.
const head = git(['rev-parse', 'HEAD']).trim();
function full(reason: string): never {
  console.log(`범위: 전체 (${reason})`);
  console.log(`기준점으로 적을 HEAD: ${head}`);
  process.exit(0);
}

if (args.includes('--full')) full('--full');

let base: string | null = null;
let baseSource = '';
const baseArg = argValue('--base');
if (baseArg) {
  base = baseArg;
  baseSource = '--base';
} else if (fs.existsSync(BASELINE_FILE)) {
  base = fs.readFileSync(BASELINE_FILE, 'utf8').trim() || null;
  baseSource = '기준점 파일';
}

if (!base) full('기준점 없음');

const sha = resolveCommit(base);
if (!sha) {
  if (baseSource === '--base') die(`커밋을 찾지 못했다: ${base}`);
  full(`기준점 ${base}가 이 레포에 없음`);
}

// base → working tree, so uncommitted edits count too. Without rename detection a rename is a
// delete plus an add, which is what we want: the new path is a new topic name.
const diff = git(['diff', '--name-status', '--no-renames', sha, '--', ...DIRS]);
const untracked = git(['ls-files', '--others', '--exclude-standard', '--', ...DIRS]);

const scope = new Map<string, boolean>(); // path → dedicated (added/renamed under knowledge/)
const isMd = (p: string) => p.endsWith('.md');

for (const line of diff.split('\n')) {
  const [status, p] = line.split('\t');
  if (!status || !p || !isMd(p)) continue;
  if (status === 'D') continue; // a removed doc cannot explain anything
  if (status === 'A') {
    scope.set(p, p.startsWith('knowledge/'));
    continue;
  }
  const before = tryGit(['show', `${sha}:${p}`]);
  const after = fs.readFileSync(path.join(KA_ROOT, p), 'utf8');
  if (before === null || body(before) !== body(after)) scope.set(p, false);
}
for (const p of untracked.split('\n')) {
  if (p && isMd(p)) scope.set(p, p.startsWith('knowledge/'));
}

const paths = [...scope.keys()].sort();
console.log(`범위: 바뀐 문서 ${paths.length}개 (기준점 ${sha.slice(0, 7)})`);
console.log(`기준점으로 적을 HEAD: ${head}`);
// Unchanged documents can judge differently once the criteria change. Not switched to a full scope
// automatically: most edits to these files are wording, and a full scope is the expensive path.
const criteriaChanged = git(['diff', '--name-only', sha, '--', ...CRITERIA_FILES]).split('\n').filter(Boolean);
if (criteriaChanged.length) {
  console.log(`판정 기준 파일이 기준점 뒤 바뀜: ${criteriaChanged.join(', ')}. 판정이 달라지는 변경이면 --full로 다시 받는다`);
}
for (const p of paths) console.log(`  ${p}${scope.get(p) ? ' [전용]' : ''}`);
