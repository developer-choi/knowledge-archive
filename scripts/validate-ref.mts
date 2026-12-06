/**
 * validate 「Reference 보완」: Reference가 없거나 `URL_UNKNOWN`인 영어 Official Answer의 출처 URL을 찾는다.
 *
 * Gemini(ask-llm `--tools web`)가 OA마다 후보 URL을 찾아 오고, 후보마다 `digest page`·`digest has --md`로
 * OA와 글자 대조를 한다. OA의 모든 문장이 후보들 중 어딘가에 글자 그대로 있을 때만 그 URL을 낸다.
 * Gemini가 틀리면 "못 찾음"으로 끝나고, 틀린 URL이 보고되지는 않는다. 메인은 웹 페이지를 열지 않는다.
 *
 * Usage:
 *   npm run --silent validate-ref                 # knowledge/·reference/ 전체
 *   npm run --silent validate-ref -- <경로>...     # 파일·폴더만
 *
 * Output (stdout): 첫 줄 `대상 OA N건`, 그 뒤 OA마다 한 줄
 *   `O <파일>:<줄> 「<질문>」 <URL> [<URL>...]`   — 대조 통과. 이 URL로 Reference를 채운다
 *   `X <파일>:<줄> 「<질문>」 못 찾음 (<사유>)`
 *   `! <파일>:<줄> 「<질문>」 Gemini 실패` — 끝에 `[Gemini 실패]` 안내가 붙는다
 * <줄>은 URL_UNKNOWN 항목 줄, Reference가 항목 없이 헤딩만 있으면 그 헤딩 줄, 아예 없으면 `### Official Answer` 줄이다.
 * OA마다 Gemini 호출이 수 분 걸리고 4건씩 나란히 돈다 — 셸 도구로 부를 때는 백그라운드로 돌린다.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KA_ROOT = path.resolve(import.meta.dirname, '..');
// explained/에는 Official Answer가 없다.
const DIRS = ['knowledge', 'reference'];
const DIGEST_PATH = path.join(import.meta.dirname, 'digest.mts');
const ASK_LLM_PATH = path.join(os.homedir(), 'WebstormProjects', 'main', 'ai-contexts', 'plugins', 'ac', 'contexts', 'ask-llm.mjs');
const SCHEMA_PATH = path.join(import.meta.dirname, 'validate-ref.schema.json');
// 웹 검색·페이지 열기를 여러 번 하므로 ask-llm 기본 240초보다 길게 둔다.
const GEMINI_TIMEOUT = 400;
const CONCURRENCY = 4;

interface Target {
  file: string; // KA 루트 기준
  line: number;
  question: string;
  oa: string; // OA 마크다운(H4 소제목 포함)
  hint: string; // URL_UNKNOWN 항목의 출처 설명. Reference가 없으면 ''
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function listFiles(args: string[]): string[] {
  const roots = args.length ? args : DIRS;
  const out: string[] = [];
  for (const root of roots) {
    const abs = path.resolve(KA_ROOT, root);
    if (!fs.existsSync(abs)) fail(`경로가 없다: ${root}`);
    const files = fs.statSync(abs).isDirectory()
      ? fs.readdirSync(abs, { recursive: true, encoding: 'utf8' }).filter((rel) => rel.endsWith('.md')).map((rel) => path.join(abs, rel))
      : [abs];
    for (const file of files) out.push(path.relative(KA_ROOT, file).split(path.sep).join('/'));
  }
  return [...new Set(out)];
}

// 한글이 글자의 10% 이상이면 영어 원문 OA로 보지 않는다. 원문인지 AI가 지은 영어인지는 「OA 언어」 판단 체크가 본다.
function isEnglish(text: string): boolean {
  const hangul = (text.match(/[가-힣]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return latin > 0 && hangul / (hangul + latin) < 0.1;
}

// H2 블록마다 OA(H3와 뒤따르는 H4)와 Reference를 모은다. 코드 펜스 안의 `#`는 헤딩이 아니다.
function targetsOf(file: string): Target[] {
  const lines = fs.readFileSync(path.join(KA_ROOT, file), 'utf8').split(/\r?\n/);
  const targets: Target[] = [];
  let question = '';
  let section = '';
  let inFence = false;
  let oa: { line: number; body: string[] } | null = null;
  let ref: { line: number; body: { n: number; text: string }[] } | null = null;
  const flush = () => {
    if (oa) {
      const text = oa.body.join('\n').trim();
      if (text && isEnglish(text)) {
        const items = ref?.body.filter((l) => /^\s*-\s+\S/.test(l.text)) ?? [];
        // 헤딩만 있고 항목이 없는 Reference도 비어 있는 것으로 본다.
        if (!items.length) targets.push({ file, line: ref?.line ?? oa.line, question, oa: text, hint: '' });
        else {
          const unknown = items.filter((l) => l.text.includes('(URL_UNKNOWN)'));
          if (unknown.length) {
            const hint = unknown.map((l) => l.text.replace(/^\s*-\s+/, '').replace('(URL_UNKNOWN)', '').trim()).join(', ');
            targets.push({ file, line: unknown[0].n, question, oa: text, hint });
          }
        }
      }
    }
    oa = null;
    ref = null;
  };
  lines.forEach((text, index) => {
    const n = index + 1;
    if (/^\s*```/.test(text)) inFence = !inFence;
    const h2 = !inFence && text.match(/^##\s+(?!#)(.+?)\s*$/);
    const h3 = !inFence && text.match(/^###\s+(?!#)(.+?)\s*$/);
    if (h2) {
      flush();
      question = h2[1].replace(/\s*\[UNVERIFIED\]\s*/, '').trim();
      section = '';
      return;
    }
    if (h3) {
      section = h3[1].trim();
      if (section === 'Official Answer') oa = { line: n, body: [] };
      if (section === 'Reference') ref = { line: n, body: [] };
      return;
    }
    if (!inFence && /^---\s*$/.test(text)) return;
    // H4는 OA 안의 소제목이라 OA 본문에 남긴다(has --md가 빈 줄로 바꿔 문단을 가른다).
    if (section === 'Official Answer' && oa) oa.body.push(text);
    if (section === 'Reference' && ref) ref.body.push({ n, text });
  });
  flush();
  return targets;
}

function prompt(target: Target): string {
  return `아래 영어 단락은 어느 공개 웹 페이지(공식 문서·교재 사이트 등)에서 글자 그대로 옮겨 온 것이다. 그 출처 페이지의 URL을 찾는다.

- 웹 검색으로 찾고, 후보 페이지를 직접 열어 단락의 문장이 그 페이지에 글자 그대로 있는지 확인한 뒤 낸다
- 단락이 빈 줄로 나뉜 여러 문단이면, 문단마다 출처가 다를 수 있다. 그때는 문단들을 다 덮는 URL을 모두 낸다
- 번역본·요약본·옛 버전 페이지가 아니라 지금 그 문장이 실린 원본 페이지를 낸다
- 찾지 못했으면 빈 목록을 낸다. 지어낸 URL을 내지 않는다
- URL은 최대 3개
${target.hint ? `- 출처에 대해 알려진 것: ${target.hint}\n` : ''}
--- 단락 ---
${target.oa}
`;
}

interface GeminiResult {
  urls?: string[];
  error?: string;
}

function askGemini(target: Target): Promise<GeminiResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ASK_LLM_PATH, '--vendor', 'gemini', '--tools', 'web', '--schema', SCHEMA_PATH, '--timeout', String(GEMINI_TIMEOUT), '-'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => {
      if (code !== 0) return resolve({ error: stderr.trim() || `ask-llm이 종료코드 ${code}로 끝났다` });
      try {
        const { urls } = JSON.parse(stdout) as { urls: unknown };
        if (!Array.isArray(urls)) return resolve({ error: `Gemini 답에 urls 배열이 없다: ${stdout.slice(0, 300)}` });
        resolve({ urls: urls.filter((url): url is string => typeof url === 'string' && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) });
      } catch {
        resolve({ error: `Gemini 답이 JSON이 아니다: ${stdout.slice(0, 300)}` });
      }
    });
    child.stdin.end(prompt(target));
  });
}

function digest(args: string[], input?: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', DIGEST_PATH, ...args], {
    cwd: KA_ROOT,
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

// 후보마다 원문을 받아 has --md로 대조하고, OA 문장을 모두 덮는 URL을 고른다. 못 덮으면 null과 사유.
function verify(target: Target, urls: string[]): { urls: string[] } | { reason: string } {
  if (!urls.length) return { reason: 'Gemini가 후보를 내지 못함' };
  const covered = new Map<string, Set<string>>();
  let total: string[] = [];
  const pageErrors: string[] = [];
  for (const url of urls) {
    const page = digest(['page', url]);
    if (page.status !== 0) {
      pageErrors.push(`${url}: ${(page.stderr ?? page.error?.message ?? '').trim().split('\n').pop()}`);
      continue;
    }
    const has = digest(['has', url, '--md'], target.oa);
    const lines = (has.stdout ?? '').split(/\r?\n/);
    // has는 다른 문장이 있어도 exit 1이다. O/X 줄이 하나도 없을 때만 실행 실패로 본다.
    if (!lines.some((line) => /^[OX] /.test(line))) {
      pageErrors.push(`${url}: has 실행 실패 ${(has.stderr ?? has.error?.message ?? '').trim().split('\n').pop()}`);
      continue;
    }
    const sentences = lines.filter((line) => /^[OX] /.test(line)).map((line) => line.slice(2));
    if (sentences.length > total.length) total = sentences;
    covered.set(url, new Set(lines.filter((line) => line.startsWith('O ')).map((line) => line.slice(2))));
  }
  if (!total.length) return { reason: `후보 ${urls.length}개 모두 대조하지 못함 (${pageErrors.join(' / ')})` };
  // 많이 덮는 후보부터 골라, 쓸모 있는 URL만 남긴다.
  const left = new Set(total);
  const chosen: string[] = [];
  for (const [url, set] of [...covered].sort((a, b) => b[1].size - a[1].size)) {
    if ([...set].some((sentence) => left.has(sentence))) {
      chosen.push(url);
      for (const sentence of set) left.delete(sentence);
    }
  }
  if (left.size) return { reason: `후보 ${urls.length}개로 ${total.length - left.size}/${total.length}문장만 대조 통과` };
  return { urls: chosen };
}

async function main() {
  const targets = listFiles(process.argv.slice(2)).flatMap(targetsOf);
  console.log(`대상 OA ${targets.length}건`);
  if (!targets.length) return;
  const results: string[] = new Array(targets.length);
  const failures: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const index = next++;
      const target = targets[index];
      const where = `${target.file}:${target.line} 「${target.question}」`;
      const gemini = await askGemini(target);
      if (gemini.error) {
        results[index] = `! ${where} Gemini 실패`;
        failures.push(`${where}: ${gemini.error}`);
        continue;
      }
      const verdict = verify(target, gemini.urls ?? []);
      results[index] = 'urls' in verdict ? `O ${where} ${verdict.urls.join(' ')}` : `X ${where} 못 찾음 (${verdict.reason})`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
  console.log(results.join('\n'));
  if (failures.length) {
    console.log(`${failures.join('\n')}\n[Gemini 실패] 위 사유를 사용자에게 보이고, 실패한 OA만 메인이 WebFetch로 출처를 찾을지 묻는다(묻지 않고 찾으면 사용자는 Gemini가 사용되지 않은 것도, Claude 한도가 사용된 것도 모른다). 승인하면 찾은 URL마다 \`npm run --silent digest -- page <URL>\`와 \`digest -- has <URL> --md\`(stdin에 OA)로 대조해 통과한 것만 보고한다. 거절하면 그 OA는 "못 찾음"으로 보고한다.`);
  }
}

await main();
