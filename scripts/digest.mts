/**
 * digest 스킬이 판단 없이 정해지는 일을 맡는 CLI. 손으로 하면 한 단계만 빠져도 조용히 틀리는 것들이다.
 *
 * - slug: 손으로 바꾸면 끝 `/`·확장자·camelCase에서 값이 갈려, compact 뒤 다시 만든 slug가 다른 파일을 가리킨다.
 * - refs: ON의 겹침 찾기에서 출처 URL이 걸린 knowledge 파일을 찾는다. Reference는 같은 페이지를
 *   `#앵커`·끝 `/`·`www.`를 붙여 적어 두기도 해서, 손으로 깎다 한 단계만 빠지면 0건으로 조용히 넘어간다.
 * - page·has: 붙여넣은 단락과 저장한 Official Answer가 출처 페이지 원문에 글자 그대로 있는지 대조한다. WebFetch는 작은 모델이
 *   요약한 답을 돌려줘 원문 대조에 못 쓰고, Official Answer는 원문 그대로여야 한다.
 * - 질문 로그(reset·append·read): 세션 중 사용자가 채팅으로 물은 것을 OFF의 explained 생성 재료로 모은다.
 *   비우는 쪽(ON)·쓰는 쪽(순회~OFF)·읽는 쪽(OFF explained 생성)이 경로를 저마다 손으로 만들면 slug 하나만
 *   어긋나도 OFF가 빈 로그를 조용히 읽는다.
 *
 * Usage:
 *   npm run --silent digest -- slug <URL>
 *   npm run --silent digest -- refs <URL>     # 걸린 knowledge 파일 경로를 한 줄씩
 *   npm run --silent digest -- page <URL>     # 원문을 tmp에 저장. JS로 그리는 페이지라 본문이 없으면 exit 1
 *   npm run --silent digest -- concepts <URL> [--timeout <초>]   # page로 받은 원문에서 Gemini가 뽑은 개념·태그를 tmp에 저장하고 stdout에 경로만 낸다
 *   npm run --silent digest -- has <URL> [--md] <<'P'    # 문장마다 O/X, X면 가장 가까운 원문 문장. 하나라도 X면 exit 1
 *   <붙여넣은 단락, 또는 --md로 knowledge의 OA 마크다운>
 *   P
 *   npm run --silent digest -- image <URL>    # 다이어그램 이미지를 tmp에 받아 경로를 낸다
 *   npm run --silent digest -- reset <slug>
 *   npm run --silent digest -- append <slug> <<'LOG'
 *   <대상>
 *   <무엇을 헷갈렸나>
 *   <어떻게 풀어줬나>
 *   LOG
 *   npm run --silent digest -- read <slug>   # 로그가 없으면 exit 1
 *   npm run --silent digest -- gloss <slug> <URL> [--by-main] <<'S'   # 회차를 기록하고 Gemini 카드·단락 요약을 받는다 → {round, cards, summary}
 *   ["문장1", "문장2"]                                              # --by-main: Gemini 없이 기록만, 빈 카드 + 작성 지시(prompt)
 *   S
 *   npm run --silent digest -- select <slug> <<'J'   # 페이지에서 복사한 선택 JSON을 그 회차에 붙인다
 *   <선택 JSON>
 *   J
 *   npm run --silent digest -- selections <slug>   # 회차별 URL·문장·판정. 선택 안 받은 회차가 있으면 exit 1
 *   npm run --silent digest -- skip <slug> <회차>   # 선택을 받지 못하는 회차를 OFF 후보에서 뺀다
 *   npm run --silent digest -- fill <slug> <explained 파일>   # `<!-- card r<회차>:<문장 번호> -->` 자리를 그 카드의 인용·의역·영단어 해설로 바꾼다. 못 바꾼 자리가 있으면 exit 1
 *   npm run --silent digest -- draft <slug> [--include r1:3] [--exclude r2:1] [--model <모델>] <<'MEMO'   # Gemini 질문 초안을 tmp에 두고, 질문마다 id·묶음·질문·근거 원문을 낸다
 *   <메인 메모: 질문 후보로 정한 통찰. 없으면 빈 메모>   # --include: 저장이 아니어도 재료에 넣을 문장, --exclude: 저장이어도 재료에서 뺄 문장
 *   MEMO
 *   npm run --silent digest -- proposal <slug> <<'FIX'   # 초안에 거른 결과를 적용하고 카드 의역을 채운 제안 파일을 tmp에 써 경로를 낸다
 *   { "drop": [...], "edit": { "<id>": { "question": "…" } } }    # 또는 메인이 쓴 초안 { "questions": [...] }(앞 초안이 있으면 그 뒤 번호로 새로 매긴다)
 *   FIX
 *   npm run --silent digest -- check-oa <knowledge 파일>...   # 커밋 전 바뀐 Q&A의 OA를 Reference 원문과 대조하고, 어긋난 문장과 처리 방법을 낸다
 *   npm run --silent digest -- check-wording <explained 파일>   # 표현 검사기 둘을 돌려 explained에 해당하는 것만 처리 방법과 함께 낸다
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

// URL 마지막 경로 조각에서 문서 확장자를 떼고, camelCase를 끊고, 영소문자·숫자 밖은 하이픈으로.
// 남는 글자가 없으면(사이트 루트, 한글뿐인 조각) 호스트 이름을 쓴다.
// 뒤에 호스트+경로 해시를 붙인다 — `vitest.dev/guide/`와 `jestjs.io/docs/guide`처럼 끝 조각이 같은
// 페이지를 나란히 돌리면, 뒤 세션의 reset이 앞 세션의 로그를 비운다.
function toSlug(url: string): string {
  if (!URL.canParse(url)) fail(`URL이 아니다: ${url}`);
  const { hostname, pathname } = new URL(url);
  const trimmed = pathname.replace(/\/+$/, '');
  const raw = trimmed.split('/').pop() ?? '';
  let last = raw;
  try {
    last = decodeURIComponent(raw);
  } catch {
    // 깨진 % 인코딩은 그대로 둔다 — 아래에서 하이픈이 된다.
  }
  const kebab = (text: string) =>
    text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const id = createHash('sha1').update(hostname + trimmed).digest('hex').slice(0, 6);
  return `${kebab(last.replace(/\.(html?|md|php|aspx?)$/i, '')) || kebab(hostname)}-${id}`;
}

// 스킴·쿼리·`#` 뒤·`www.`·끝 `/`를 뗀 「호스트+경로」가 URL 단위로 같은 파일을 찾는다. 앞뒤 경계를 본다 —
// 그냥 부분 문자열로 찾으면 `react.dev/learn`이 `react.dev/learn/<하위 페이지>`나 `zh-hans.react.dev/learn`을
// 둔 파일까지 잡아, 묻지 않고 손대는 겹침 범위가 섹션 전체로 번진다.
function refs(url: string): string[] {
  if (!URL.canParse(url)) fail(`URL이 아니다: ${url}`);
  const { hostname, pathname } = new URL(url);
  // knowledge의 Reference는 %xx를 대문자로 적는다 — 소문자로 들어온 URL도 맞추려고 대문자로 맞춘다.
  const needle =
    hostname.replace(/^www\./, '') + pathname.replace(/\/+$/, '').replace(/%[0-9a-f]{2}/gi, (percentEscape) => percentEscape.toUpperCase());
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`//(?:www\\.)?${escaped}/?(?=[#?\\s)>"'\\]]|$)`, 'm');
  const root = path.resolve(import.meta.dirname, '..', 'knowledge');
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((rel) => rel.endsWith('.md') && re.test(fs.readFileSync(path.join(root, rel), 'utf8')))
    .map((rel) => path.posix.join('knowledge', rel.split(path.sep).join('/')));
}

const pageFile = (slug: string) => path.join(os.tmpdir(), `ka-digest-${slug}-page.txt`);

// 본문(<main>·<article>)에서 태그를 걷어 텍스트만 남긴다. 줄 경계는 블록 요소 끝에서 끊는다.
async function page(url: string): Promise<void> {
  if (!URL.canParse(url)) fail(`URL이 아니다: ${url}`);
  // 영어 원문을 달라고 밝힌다 — 헤더가 없으면 web.dev 등은 기계번역본을 돌려줘, 대조가 전부 X가 되고 요약도 번역본을 근거로 쓴다.
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  } catch (error) {
    console.error(`페이지를 받지 못했다: ${(error as Error).cause ?? (error as Error).message}`);
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    console.error(`페이지를 받지 못했다: HTTP ${res.status}`);
    process.exitCode = 1;
    return;
  }
  const html = await res.text();
  const body = (html.match(/<main[\s\S]*?<\/main>/i) ?? html.match(/<article[\s\S]*?<\/article>/i) ?? [html])[0];
  const text = body
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, '')
    // 소스 줄바꿈은 블록 경계가 아니다 — web.dev 등은 <p> 안에서도 줄을 바꿔 적어, 남기면 has가 보여 주는 원문이
    // 문장 조각이 된다. <pre> 안 줄바꿈만 지키고 접는다.
    .replace(/<pre[\s\S]*?<\/pre>/gi, (preBlock) => preBlock.replace(/\n/g, '\u0000'))
    .replace(/\s+/g, ' ')
    .replace(/\u0000/g, '\n')
    .replace(/<(br|\/p|\/li|\/h\d|\/pre|\/div|\/tr|\/dt|\/dd|\/blockquote|\/figcaption|\/summary|\/section)[^>]*>/gi, '\n')
    // 표 칸 사이는 띄운다 — 브라우저에서 복사하면 공백이 들어가는 자리라, 붙이면 같은 페이지 단락이 X가 된다.
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  // fetch 뒤에는 process.exit()를 부르지 않는다 — Windows에서 핸들이 닫히는 중에 끊으면 libuv assertion으로 죽는다.
  if (text.length < 1000) {
    console.error(`본문이 ${text.length}자뿐이다 — JS로 그리는 페이지일 수 있어 원문 대조를 할 수 없다`);
    process.exitCode = 1;
    return;
  }
  const file = pageFile(toSlug(url));
  fs.writeFileSync(file, text);
  console.log(`${file} (${text.length}자)`);
}

// 공식문서 다이어그램을 tmp에 받아 경로를 낸다 — WebFetch는 SVG를 작은 모델의 요약으로만 돌려줘, 그 요약으로
// 다이어그램을 지어도 티가 안 난다. 받은 PNG·JPG는 Read가 그림으로, SVG는 라벨 글자 그대로 연다.
async function image(url: string): Promise<void> {
  if (!URL.canParse(url)) fail(`URL이 아니다: ${url}`);
  let res: Response;
  try {
    res = await fetch(url);
  } catch (error) {
    console.error(`이미지를 받지 못했다: ${(error as Error).cause ?? (error as Error).message}`);
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    console.error(`이미지를 받지 못했다: HTTP ${res.status}`);
    process.exitCode = 1;
    return;
  }
  const ext = path.extname(new URL(url).pathname).toLowerCase() || `.${(res.headers.get('content-type') ?? '').split(/[/+;]/)[1] ?? 'bin'}`;
  const file = path.join(os.tmpdir(), `ka-digest-image-${toSlug(url)}${ext}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log(file);
}

// 복사할 때 바뀌는 따옴표·공백만 맞추고, 나머지는 글자 그대로 비교한다.
const normalize = (text: string) =>
  text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

// knowledge에 저장한 OA는 마크다운이고 page의 원문은 태그를 걷은 평문이다 — 백틱·굵게·목록 표지·링크 문법이
// 남으면 같은 문장도 X가 난다. `--md`일 때만 걷는다: 순회 중 대조하는 단락은 사용자가 브라우저에서 복사한 평문이라
// 거기서 백틱을 걷으면 원문의 코드(템플릿 리터럴 등)와 어긋난다. 한 글자 `*`·`_` 강조는 식별자와 갈리지 않아 두지 않는다.
const stripMarkdown = (line: string) =>
  line
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/`/g, '');

// slug가 아니라 URL을 받는다 — 순회 중 URL이 바뀌면 원문 파일은 새 URL 것을 봐야 하는데,
// 질문 로그 slug(ON의 URL)를 넘기면 옛 페이지와 대조한다.
function has(url: string, md: boolean): void {
  const file = pageFile(toSlug(url));
  if (!fs.existsSync(file)) fail(`원문이 없다: ${file} — 이 URL로 page를 먼저 부른다`);
  const raw = fs.readFileSync(file, 'utf8');
  const text = normalize(raw);
  const split = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z`"(])/).filter(Boolean);
  // 원문 페이지에는 코드 펜스 줄이 없다. 빈 줄(문단 경계)부터 나눈다 — OA는 떨어진 문장을 이어 붙이기도 해서,
  // 합친 뒤 나누면 소문자·API명으로 시작하는 다음 문장이 앞 문장에 붙어 원문에 있어도 X가 난다.
  let inFence = false;
  const sentences = fs
    .readFileSync(0, 'utf8')
    .split(/\r?\n/)
    .flatMap((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        // 빈 줄로 남긴다 — 펜스에 바로 붙은 산문이 코드와 한 블록으로 합쳐지지 않게.
        return [''];
      }
      // OA 안의 `####` 소제목은 구조 표시라(content-format) 원문 문장이 아니다 — 빈 줄로 남겨 앞뒤 문단을 가른다.
      if (md && !inFence && /^#{1,6}\s/.test(line)) return [''];
      return [md && !inFence ? stripMarkdown(line) : line];
    })
    .join('\n')
    .split(/\n\s*\n/)
    .flatMap((block) => split(normalize(block)));
  const missing = sentences.filter((sentence) => !text.includes(sentence));
  // 다른 문장마다 원문에서 낱말이 가장 많이 겹치는 문장을 보여 준다 — 한 단어만 바뀐 것인지, 아예 다른 페이지인지
  // 사용자가 바로 가릴 수 있게. 절반도 안 겹치면 같은 자리가 없는 것으로 본다.
  const wordSet = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9']+/g) ?? []);
  // 줄(블록 요소) 경계부터 나눈다 — 합친 뒤 나누면 앞 블록의 코드 조각이 문장 앞에 붙는다.
  const pageSentences = raw
    .split('\n')
    .flatMap((line) => split(normalize(line)))
    .map((sentence) => ({ sentence, wordSet: wordSet(sentence) }));
  const nearest = (target: string) => {
    const targetWords = wordSet(target);
    let best = { sentence: '', score: 0 };
    for (const candidate of pageSentences) {
      const common = [...targetWords].filter((word) => candidate.wordSet.has(word)).length;
      const score = common / Math.max(targetWords.size, candidate.wordSet.size, 1);
      if (score > best.score) best = { sentence: candidate.sentence, score };
    }
    return best.score >= 0.5 ? best.sentence : '';
  };
  for (const sentence of sentences) {
    if (!missing.includes(sentence)) {
      console.log(`O ${sentence}`);
      continue;
    }
    console.log(`X ${sentence}`);
    // 브라우저에서 복사하면 마침표 없는 alt text·캡션이 다음 문장 앞에 붙어 한 문장이 된다. 뒤가 원문 문장이면
    // 원문에 없는 앞부분만 따로 보여 준다. 그 부분만 빼면 되는지 판단할 재료다.
    const tail = pageSentences.find((candidate) => candidate.sentence.length > 0 && sentence.endsWith(` ${candidate.sentence}`));
    if (tail) {
      console.log(`  원문: ${tail.sentence}`);
      console.log(`  원문에 없는 앞부분: ${sentence.slice(0, sentence.length - tail.sentence.length).trim()}`);
      continue;
    }
    const near = nearest(sentence);
    console.log(near ? `  원문: ${near}` : '  원문: (이 페이지에 비슷한 문장 없음)');
  }
  if (missing.length) fail(`원문과 다른 문장 ${missing.length}/${sentences.length}`);
}


// ---------------------------------------------------------------- 회차: gloss·select·selections
//
// 회차 기록은 tmp의 JSON 한 파일에 둔다. 회차마다 그 단락의 출처 URL·문장과, 사용자가 고른 판정을 담는다.
// 세션 안에 기억해 두면 compact에서 뭉개지고, 선택 JSON을 늦게 붙여넣으면 앞 회차 선택이 조용히 빠졌다.
// OFF는 이 파일에서 저장 후보와 그 문장의 Reference URL을 읽는다.
type Verdict = 'save' | 'explain' | 'drop';
const VERDICTS: Verdict[] = ['save', 'explain', 'drop'];

interface RoundRecord {
  round: number;
  url: string;
  sentences: string[];
  verdicts?: Verdict[];
  // 페이지에 기본값으로 찍어 둔 AI 판정. OFF 회고가 사용자 판정과 엇갈린 문장을 찾을 때 읽는다.
  aiVerdicts?: Verdict[];
  // 카드의 괄호 근거(겹치는 knowledge 경로 등). OFF가 저장 문장을 기존 질문에 붙일 때 읽는다.
  notes?: (string | null)[];
  // 페이지를 못 띄웠거나 사용자가 건너뛴 회차. 선택이 없어도 OFF를 막지 않는다.
  skipped?: boolean;
  // Gemini가 만든 카드의 의역·영단어 해설(문장 순서). OFF explained 본문을 fill이 이것으로 채운다.
  // --by-main 회차는 메인이 대화에서 채워 스크립트에 없다.
  cards?: Omit<GlossCard, 'src'>[];
}

const roundsFile = (slug: string) => path.join(os.tmpdir(), `ka-digest-${slug}-rounds.json`);

function readRounds(slug: string): RoundRecord[] {
  const file = roundsFile(slug);
  if (!fs.existsSync(file)) fail(`회차 기록이 없다: ${file} — ON에서 reset한 slug와 같은지 본다`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readStdinJson(what: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    fail(`stdin은 ${what}여야 한다: ${(error as Error).message}`);
  }
}

// 해설 양식은 explanation-guide.md에서 그때그때 잘라 붙인다. 옮겨 적으면 가이드가 바뀔 때 조용히 어긋난다.
// 자를 자리의 헤딩이 바뀌면 여기서 실패한다.
const EXPLANATION_GUIDE_PATH = path.resolve(import.meta.dirname, '..', 'meta', 'conventions', 'explanation-guide.md');
const GLOSS_SCHEMA_PATH = path.resolve(import.meta.dirname, 'digest-gloss.schema.json');
const ASK_LLM_PATH = path.join(os.homedir(), 'WebstormProjects', 'main', 'ai-contexts', 'plugins', 'ac', 'contexts', 'ask-llm.mjs');

function guideSlice(guide: string, from: string, to: string): string {
  const start = guide.indexOf(from);
  const end = start === -1 ? -1 : guide.indexOf(to, start + from.length);
  if (start === -1 || end === -1) fail(`explanation-guide.md에서 「${from}」~「${to}」 구간을 못 찾았다. 헤딩이 바뀌었으면 digest.mts의 guideSlice 인자를 맞춘다`);
  return guide.slice(start, end).trim();
}

function glossPrompt(sentences: string[]): string {
  const guide = fs.readFileSync(EXPLANATION_GUIDE_PATH, 'utf8');
  // 「본문」은 의역·영단어 해설 양식과 「끊는 기준」까지만 넣는다. 「조각 순서」는 카드에 적용하지 않는다(카드는 원문 순서).
  const formatSection = guideSlice(guide, '### 본문', '**조각 순서**');
  const prohibitions = guideSlice(guide, '## 3. 금지', '### 세션 맥락 표현 목록');
  return `너는 영어 기술 문서를 한국인 프론트엔드 개발자에게 해설한다.
아래 문장들 각각에 카드 한 장씩, 받은 순서 그대로 만든다. 카드 수는 문장 수(${sentences.length})와 같아야 한다.

카드 칸:
- src: 받은 문장을 한 글자도 바꾸지 않고 그대로
- pieces: src를 아래 「끊는 기준」대로 끊은 원문 조각을 순서대로. 조각은 src의 글자를 그대로 옮기고, 이어 붙이면 src가 된다. 짧은 문장은 조각 하나
- ko: 한글 의역. pieces의 조각마다 <p>…</p> 하나씩, 같은 순서로 쓴다(<p> 수 = 조각 수). 굵게·코드는 <strong>·<code>로 쓴다
- words: 그 문장의 중요 영단어와 이 문장에서의 의미. 사전 뜻을 외우게 하지 말고 왜 그 단어가 쓰였는지 짚는다
- 원문에 없는 내용을 덧붙이지 않는다
- ko·words·summary는 평서체("~다")로 쓴다

깊이:
- 개념·정의·실무 함의가 있는 문장은 위를 모두 채운다
- 수사적 도입·전환·다음 절 예고 문장은 ko에 한 줄 의역만 쓰고 words는 빈 배열
- 코드블록·삽화 캡션은 ko에 한 줄 설명만 쓰고 words는 빈 배열

단락 요약(summary):
- 카드와 별도로, 받은 문장 전체(한 단락)의 핵심을 비유와 함께 3줄 이내로 정리한다. 줄은 <p>…</p>로 나누고, 굵게·코드는 <strong>·<code>로 쓴다

아래는 따라야 할 해설 양식이다. 「>」 블록쿼트 인용과 「- **단어**:」 표기는 카드에 쓰지 않는다(원문은 src, 단어는 words 칸에 넣는다).

${formatSection}

${prohibitions}

문장(JSON 배열):
${JSON.stringify(sentences, null, 2)}
`;
}

// 카드의 ko·words는 페이지에 HTML로 들어간다. 허용 태그 밖의 꺾쇠·&는 build-page의 sanitizeProse가 글자로 바꾼다.
// 메인이 --by-main으로 채운 카드도 같은 함수를 거치도록, 여기서는 바꾸지 않는다.

interface GlossCard {
  src: string;
  // src를 끊은 원문 조각. ko의 <p>와 하나씩 짝이 된다. fill이 조각마다 인용을 나눈다.
  pieces: string[];
  ko: string;
  words: { word: string; meaning: string }[];
}

// 단락 하나를 회차로 기록하고, 카드의 한글 의역·영단어 해설을 Gemini에 받아 온다.
// 회차 번호는 기록에서 센다. 0단계에서 멈춘 단락이나 선택 JSON은 회차를 먹지 않는다.
// byMain: Gemini 호출이 실패한 뒤 사용자가 메인이 대신 쓰는 것을 승인한 경우. Gemini를 부르지 않고
// 원문 검사·회차 기록만 한 뒤 ko·words가 빈 카드와 Gemini에 보냈을 작성 지시(prompt)를 낸다.
// 메인이 직접 쓰면 회차가 기록되지 않아 select가 깨지고, 작성 지시를 따로 적으면 glossPrompt와 갈라진다.
function gloss(slug: string, url: string, byMain: boolean): void {
  if (!URL.canParse(url)) fail(`URL이 아니다: ${url}`);
  const sentences = readStdinJson('비어 있지 않은 문장 문자열의 JSON 배열');
  if (!Array.isArray(sentences) || !sentences.length || !sentences.every((sentence) => typeof sentence === 'string' && sentence.trim())) {
    fail('stdin은 비어 있지 않은 문장 문자열의 JSON 배열이어야 한다');
  }
  const rounds = readRounds(slug);
  // 카드 원문은 Official Answer의 원본이 된다. 0단계 대조를 거치지 않은 문장이 들어오면 OFF 대조에서야 드러나므로 여기서 막는다.
  const file = pageFile(toSlug(url));
  if (!fs.existsSync(file)) fail(`원문이 없다: ${file}. 이 URL로 page를 먼저 실행하고 has로 대조한다.`);
  const text = normalize(fs.readFileSync(file, 'utf8'));
  const missing = sentences.filter((sentence) => !text.includes(normalize(sentence)));
  if (missing.length) fail(`원문에 없는 문장이 있다. has로 다시 대조해 원문 문장으로 고치거나 뺀 뒤 실행한다.\n${missing.map((sentence) => `X ${sentence}`).join('\n')}`);

  if (byMain) {
    const round = rounds.length + 1;
    rounds.push({ round, url, sentences });
    fs.writeFileSync(roundsFile(slug), JSON.stringify(rounds, null, 2));
    console.log(JSON.stringify({ round, cards: sentences.map((src) => ({ src, ko: '', words: [] })), summary: '', prompt: glossPrompt(sentences) }));
    return;
  }

  const askLlm = spawnSync(process.execPath, [ASK_LLM_PATH, '--vendor', 'gemini', '--schema', GLOSS_SCHEMA_PATH, '-'], {
    input: glossPrompt(sentences),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  // Gemini 쪽 실패에만 이 안내를 붙인다. 원문·회차 기록 실패와 갈라야, --by-main으로 다시 돌려도 같은 검사에 걸리는 일이 없다.
  const geminiFail = (reason: string): never =>
    fail(`${reason}\n[Gemini 실패] 위 사유 안의 "멈춘다" 지시 대신 이 줄을 따른다. 위 사유를 사용자에게 보이고, 이번 회차만 메인이 의역·영단어 해설·단락 요약을 작성할지 묻는다(묻지 않고 작성하면 사용자는 Gemini가 사용되지 않은 것도, Claude 한도가 사용된 것도 모른다). 승인하면 같은 명령에 --by-main을 붙여 다시 실행하고, 출력된 prompt대로 빈 ko·words·summary를 채운다. 거절하면 Gemini를 다시 호출하지 않고, 이 단락은 회차가 기록되지 않아 OFF 후보에서 빠진다고 알린 뒤 사용자의 다음 지시를 기다린다.`);
  // ask-llm의 실패 사유는 그대로 넘긴다.
  if (askLlm.status !== 0) geminiFail(askLlm.stderr.trim() || `ask-llm이 종료코드 ${askLlm.status}로 끝났다`);

  let cards: GlossCard[] = [];
  let summary = '';
  try {
    ({ cards, summary } = JSON.parse(askLlm.stdout));
  } catch {
    geminiFail(`Gemini 답이 JSON이 아니다: ${askLlm.stdout.slice(0, 500)}`);
  }
  if (!Array.isArray(cards) || cards.length !== sentences.length) {
    geminiFail(`Gemini가 문장 ${sentences.length}개에 카드 ${Array.isArray(cards) ? cards.length : 0}장을 보냈다.`);
  }
  if (typeof summary !== 'string' || !summary.trim()) geminiFail('Gemini가 단락 요약(summary)을 비워 보냈다.');

  const round = rounds.length + 1;
  rounds.push({ round, url, sentences, cards: cards.map(({ pieces, ko, words }) => ({ pieces, ko, words })) });
  fs.writeFileSync(roundsFile(slug), JSON.stringify(rounds, null, 2));

  const result = cards.map((card, index) => ({
    // 원문은 넘긴 문장으로 덮는다. 모델이 옮기다 바꾼 글자가 Official Answer로 흘러가지 않게.
    src: sentences[index],
    ko: card.ko,
    words: card.words,
  }));
  console.log(JSON.stringify({ round, cards: result, summary }));
}

// ---------------------------------------------------------------- ON 겹침 탐색: concepts

const conceptsFile = (slug: string) => path.join(os.tmpdir(), `ka-digest-${slug}-concepts.txt`);

// 26차 벤치(backlog archives/research/gemini-bench/benches/ka-digest/insight.md)에서 Gemini가 Opus만큼 뽑은 지시다.
// 앞 두 줄이 없던 회차에는 CDN 같은 일반 개념을 빠뜨려 겹치는 파일을 놓쳤다. 고치면 그 벤치로 다시 잰다.
// Gemini가 실패해 메인이 대신 뽑을 때도 [Gemini 실패] 안내가 이 기준을 그대로 싣는다.
const CONCEPT_CRITERIA = `- 헤더·지시어 같은 세부 용어뿐 아니라, 페이지에 나오는 일반 개념(예: CDN, 리버스 프록시, 서비스 워커)도 뽑는다
- 검색 대상 문서가 한글이므로, 한글로 흔히 쓰는 말이 있는 개념은 영어 용어와 한글 용어를 함께 적는다(예: \`- Response header / 응답 헤더\`)`;

// ON 3단계 「주제」 찾기에 넘길 개념·태그를 Gemini에 받아 tmp 파일에 둔다. 메인은 경로만 Explore에 넘겨, 목록을 직접 쓰지 않는다.
function concepts(url: string, timeout: string | undefined): void {
  const slug = toSlug(url);
  const file = pageFile(slug);
  if (!fs.existsSync(file)) fail(`원문이 없다: ${file}. 이 URL로 page를 먼저 실행한다.`);
  const prompt = `아래는 개발 문서 페이지 한 장의 원문이다. 이 주제로 이미 정리해 둔 지식 문서(한글로 쓴 knowledge 폴더의 마크다운)를 찾을 때 검색어로 쓸, 페이지에 나오는 개념·태그를 빠짐없이 뽑는다.

${CONCEPT_CRITERIA}

도구를 쓰지 말고 바로 답한다. 한 줄에 하나씩 \`- \`로 시작해 적고, 그 밖의 말은 붙이지 않는다.

--- 원문 ---
${fs.readFileSync(file, 'utf8')}
`;
  const askLlm = spawnSync(process.execPath, [ASK_LLM_PATH, '--vendor', 'gemini', ...(timeout ? ['--timeout', timeout] : []), '-'], {
    input: prompt,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const geminiFail = (reason: string): never =>
    fail(`${reason}\n[Gemini 실패] 위 사유 안의 "멈춘다" 지시 대신 이 줄을 따른다. 위 사유를 사용자에게 보이고, 이번 페이지만 메인이 원문에서 개념·태그를 뽑아 Explore에 넘길지 묻는다(묻지 않고 뽑으면 사용자는 Gemini가 사용되지 않은 것도, Claude 한도가 사용된 것도 모른다). 승인하면 아래 기준대로 뽑는다. 거절하면 Gemini를 다시 호출하지 않고, 이 페이지는 주제 찾기 없이 URL·백로그 찾기만으로 겹침 목록을 낸다고 알린다.\n${CONCEPT_CRITERIA}`);
  if (askLlm.status !== 0) geminiFail(askLlm.stderr.trim() || `ask-llm이 종료코드 ${askLlm.status}로 끝났다`);
  const lines = askLlm.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('- ') && line.length > 2);
  if (!lines.length) geminiFail(`Gemini 답에 \`- \`로 시작하는 개념·태그 줄이 없다: ${askLlm.stdout.slice(0, 500)}`);
  fs.writeFileSync(conceptsFile(slug), `${lines.join('\n')}\n`);
  // stdout에는 경로만 낸다 — 메인이 그대로 Explore에 넘긴다. 개수는 사람이 보라고 stderr로.
  console.log(conceptsFile(slug));
  console.error(`개념·태그 ${lines.length}개`);
}

// 페이지에서 복사한 선택 JSON을 그 회차 기록에 붙인다. 어느 회차든 받으므로 늦게 붙여넣어도 빠지지 않는다.
function select(slug: string): void {
  const payload = readStdinJson('digest 페이지에서 복사한 선택 JSON') as {
    __skill?: string; slug?: string; round?: number; items?: { head: string; ai?: string; note?: string | null; verdict: string | null }[];
  };
  const retry = '이 세션에서 연 digest 페이지의 클립보드 복사를 다시 눌러 붙여넣어 달라고 사용자에게 안내한다.';
  if (payload.__skill !== 'ka-digest' || payload.slug !== slug) fail(`다른 페이지의 값이다 (__skill: ${payload.__skill}, slug: ${payload.slug}). ${retry}`);
  const rounds = readRounds(slug);
  const record = rounds.find((candidate) => candidate.round === payload.round);
  if (!record) fail(`${payload.round}회차는 이 세션에서 연 적이 없다. ${retry}`);
  const items = payload.items ?? [];
  if (items.length !== record.sentences.length) fail(`${record.round}회차 문장은 ${record.sentences.length}개인데 선택은 ${items.length}개다. ${retry}`);
  items.forEach((item, index) => {
    if (!record.sentences[index].startsWith(item.head)) fail(`${record.round}회차 ${index + 1}번째 선택의 앞머리가 원문과 다르다. ${retry}`);
    if (!VERDICTS.includes(item.verdict as Verdict)) fail(`${record.round}회차 ${index + 1}번째 문장에 판정이 없다. 사용자에게 그 문장을 선택하고 다시 제출해 달라고 안내한다.`);
  });
  record.verdicts = items.map((item) => item.verdict as Verdict);
  if (items.every((item) => VERDICTS.includes(item.ai as Verdict))) record.aiVerdicts = items.map((item) => item.ai as Verdict);
  record.notes = items.map((item) => (typeof item.note === 'string' && item.note.trim() ? item.note : null));
  record.skipped = false;
  fs.writeFileSync(roundsFile(slug), JSON.stringify(rounds, null, 2));
  const counts = VERDICTS.map((verdict) => `${verdict} ${record.verdicts!.filter((picked) => picked === verdict).length}`).join(' · ');
  const pending = rounds.filter((candidate) => !candidate.verdicts && !candidate.skipped).map((candidate) => candidate.round);
  console.log(`${record.round}회차 선택 저장: ${counts}${pending.length ? ` (선택을 아직 안 받은 회차: ${pending.join(', ')})` : ''}`);
}

// 선택을 받지 못하는 회차(페이지를 못 띄웠거나 사용자가 그 단락을 건너뜀)를 표시한다. selections가 이 회차를 뺀다.
function skip(slug: string, round: number): void {
  const rounds = readRounds(slug);
  const record = rounds.find((candidate) => candidate.round === round);
  if (!record) fail(`${round}회차는 이 세션에서 연 적이 없다.`);
  record.skipped = true;
  fs.writeFileSync(roundsFile(slug), JSON.stringify(rounds, null, 2));
  console.log(`${round}회차를 건너뛴다. 이 회차 문장은 OFF 후보에 들어가지 않는다.`);
}

// OFF가 읽는다. 회차마다 URL과 문장별 판정(사용자 verdict, AI 기본값 ai)과 괄호 근거(note)를 낸다. 선택을 안 받은 회차가 있으면 실패한다.
function selections(slug: string): void {
  const rounds = readRounds(slug).filter((record) => !record.skipped);
  const pending = rounds.filter((record) => !record.verdicts).map((record) => record.round);
  if (pending.length) {
    fail(`선택을 아직 안 받은 회차가 있다: ${pending.join(', ')}. 그 회차 페이지의 선택 JSON을 붙여넣어 달라고 사용자에게 안내한다. ` +
      `그 회차 페이지가 없거나 사용자가 건너뛰겠다고 하면 \`npm run --silent digest -- skip ${slug} <회차>\`로 표시하고 다시 실행한다.`);
  }
  console.log(JSON.stringify(rounds.map(({ round, url, sentences, verdicts, aiVerdicts, notes }) => ({
    // card: OFF explained 본문에 그대로 옮겨 적을 fill 자리 표시. 메인이 번호를 세다 틀리지 않게 여기서 낸다.
    round, url, sentences: sentences.map((src, index) => ({ src, verdict: verdicts![index], ai: aiVerdicts?.[index] ?? null, note: notes?.[index] ?? null, card: `<!-- card r${round}:${index + 1} -->` })),
  })), null, 2));
}

// ---------------------------------------------------------------- OFF explained 본문: fill
//
// 메인이 explained 본문 자리에 `<!-- card r<회차>:<문장 번호> -->`만 적으면, 그 회차 카드로 [인용 → 의역 → 영단어 해설]
// 블록을 파일 안에서 바꿔 넣는다. 블록을 stdout으로 내 메인이 옮겨 적게 하면 메인 출력이 줄지 않는다.
const CARD_MARK = /^<!-- card r(\d+):(\d+) -->[ \t]*$/gm;

// 카드는 페이지용 HTML(<p>·<strong>·<code>)이다. explained는 마크다운이라 바꾸고, 다른 태그는 걷는다.
const cardHtmlToMarkdown = (html: string) =>
  html
    .replace(/<strong>([\s\S]*?)<\/strong>/g, '**$1**')
    .replace(/<code>([\s\S]*?)<\/code>/g, '`$1`')
    .replace(/<\/p>\s*<p>/g, '\n\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .trim();

const paragraphsOf = (html: string) => {
  const found = [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => match[1]);
  return found.length ? found : [html];
};

// 조각마다 [`>` 조각 → 그 조각의 의역 → 그 조각에 든 영단어] 블록을 만든다.
// 조각이 원문을 그대로 나눈 것이 아니거나 의역 <p> 수와 어긋나면 문장 하나를 한 블록으로 낸다.
function cardBlocks(src: string, card: NonNullable<RoundRecord['cards']>[number]): string[] {
  // 빈 단어·뜻은 `- ****:` 줄이 되고, 빈 단어는 모든 조각에 걸리므로 거른다.
  const words = card.words
    .map(({ word, meaning }) => ({ word: cardHtmlToMarkdown(word), meaning: cardHtmlToMarkdown(meaning) }))
    .filter(({ word, meaning }) => word && meaning);
  // 코드블록 문장처럼 여러 줄인 원문은 줄마다 `>`를 붙여야 인용 밖으로 새지 않는다.
  const block = (quote: string, ko: string, own: typeof words) =>
    [quote.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n'), '', ko, ...(own.length ? ['', own.map(({ word, meaning }) => `- **${word}**: ${meaning}`).join('\n')] : [])].join('\n');
  const pieces = card.pieces ?? [];
  const paragraphs = paragraphsOf(card.ko);
  const squash = (value: string) => normalize(value).replace(/\s+/g, '');
  if (pieces.length < 2 || pieces.length !== paragraphs.length || squash(pieces.join('')) !== squash(src)) {
    return [block(src, cardHtmlToMarkdown(card.ko), words)];
  }
  // 영단어는 그 단어가 낱말로 든 첫 조각에 붙인다(with 안의 it처럼 낱말 일부에 걸리지 않게).
  // 낱말로 든 조각이 없으면 글자로 든 첫 조각(cached ↔ cache), 그것도 없으면 마지막 조각에 붙인다.
  const owner = words.map(({ word }) => {
    const needle = normalize(word).toLowerCase();
    const bounded = new RegExp(`(?<![a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`);
    const lowered = pieces.map((piece) => normalize(piece).toLowerCase());
    const index = [lowered.findIndex((piece) => bounded.test(piece)), lowered.findIndex((piece) => piece.includes(needle))].find((found) => found !== -1);
    return index ?? pieces.length - 1;
  });
  return pieces.map((piece, index) =>
    block(piece.trim(), cardHtmlToMarkdown(paragraphs[index]), words.filter((_, wordIndex) => owner[wordIndex] === index)),
  );
}

function fill(slug: string, file: string): void {
  if (!fs.existsSync(file)) fail(`explained 파일이 없다: ${file}`);
  const rounds = readRounds(slug);
  const left: string[] = [];
  let filled = 0;
  const original = fs.readFileSync(file, 'utf8');
  const crlf = original.includes('\r\n');
  // 줄 첫 칸에 단독으로 있지 않은 자리 표시(불릿·`>` 안, 문장 끝)는 블록으로 바꾸면 목록·인용이 깨지므로 채우지 않고 알린다.
  for (const line of original.split(/\r?\n/)) {
    if (/<!--\s*card\b/.test(line) && !new RegExp(CARD_MARK.source).test(line)) {
      left.push(`${line.trim()} — 자리 표시가 줄 첫 칸에 단독으로 있지 않다. 앞뒤를 빈 줄로 띄운 한 줄로 옮긴 뒤 fill을 다시 실행한다`);
    }
  }
  const text = original.replace(CARD_MARK, (mark, roundText: string, indexText: string) => {
    const record = rounds.find((candidate) => candidate.round === Number(roundText));
    const index = Number(indexText) - 1;
    const src = record?.sentences[index];
    const card = record?.cards?.[index];
    if (!src) {
      left.push(`${mark.trim()} — ${roundText}회차 ${indexText}번째 문장이 회차 기록에 없다. selections로 번호를 다시 세어 자리 표시를 고친 뒤 fill을 다시 실행한다`);
      return mark;
    }
    if (!card) {
      left.push(`${mark.trim()} — 카드 없음(--by-main 회차). 이 자리를 이 문장의 인용·의역·영단어 해설로 직접 바꾼다(양식: meta/conventions/explanation-guide.md "본문"): ${src}`);
      return mark;
    }
    filled += 1;
    const block = cardBlocks(src, card).join('\n\n');
    // 파일이 CRLF면 넣는 블록도 CRLF로 맞춘다. 한 파일에 줄바꿈이 섞이지 않게.
    return crlf ? block.replace(/\n/g, '\r\n') : block;
  });
  fs.writeFileSync(file, text);
  console.log(`카드로 채운 자리 ${filled}개`);
  if (left.length) {
    fail(`남은 자리 표시 ${left.length}개. 채운 자리는 파일에 들어갔다. 남은 자리마다 붙은 안내대로 처리한다.\n${left.join('\n')}`);
  }
}

// ---------------------------------------------------------------- OFF 질문 제안: draft·proposal
//
// draft: 질문 초안(질문 문장·요지·제안 이유·핵심/선택 나눔)을 Gemini에 받아 tmp에 둔다.
// proposal: 초안에 메인이 거른 결과를 적용하고, 한글 해설의 원문 번역 자리를 그 문장의 루프 카드 의역으로 채운 제안 파일을 tmp에 쓴다.
// 제안을 채팅에 옮겨 적으면 메인 출력이 줄지 않으므로, 사용자는 이 파일을 열어 보고 메인은 채팅에 경로와 승인 질문만 낸다.
interface DraftQuestion {
  id: string;
  parent: string;
  question: string;
  gist: string;
  reason: string;
  group: 'CORE' | 'OPTIONAL';
  sources: string[];
}

const proposalFile = (slug: string) => path.join(os.tmpdir(), `ka-digest-${slug}-proposal.md`);
const draftFile = (slug: string) => path.join(os.tmpdir(), `ka-digest-${slug}-draft.json`);
const SOURCE_REF = /^r(\d+):(\d+)$/;
const DRAFT_SCHEMA_PATH = path.resolve(import.meta.dirname, 'digest-draft.schema.json');
const QUESTION_PROPOSAL_PATH = path.resolve(import.meta.dirname, '..', '.claude', 'skills', 'digest', 'question-proposal.md');
const CONTENT_FORMAT_PATH = path.resolve(import.meta.dirname, '..', 'meta', 'conventions', 'content-format.md');

// 28차 벤치(backlog archives/research/gemini-bench/benches/ka-digest/insight.md)에서 Gemini가 Opus와 블라인드로 비긴 프롬프트다.
// 그 벤치에 없던 것은 메인 메모(OFF 1단계 4 판정·통찰 원문 번호)와 질문 로그뿐이다. 지시를 고치면 그 벤치로 다시 잰다.
function draftPrompt(slug: string, memo: string, include: Set<string>, exclude: Set<string>): string {
  const rounds = readRounds(slug);
  // --include로 받은 문장은 저장이 아니어도 재료에 넣는다(해설 과정의 통찰을 질문으로 쓰는 경우).
  // --exclude로 받은 문장은 저장이어도 뺀다(기존 질문을 채우기로 해 새 질문을 만들면 안 되는 경우).
  const material = rounds
    .filter((record) => !record.skipped)
    .map((record) => {
      const lines = record.sentences
        .map((src, index) => ({ ref: `r${record.round}:${index + 1}`, src, verdict: record.verdicts?.[index] }))
        .filter(({ ref, verdict }) => !exclude.has(ref) && (verdict === 'save' || include.has(ref)))
        .map(({ ref, src, verdict }) => `[${ref}]${verdict === 'save' ? '' : ` (순회 중 ${verdict === 'explain' ? '해설' : '버림'})`}\n${src}`);
      return lines.length ? `### ${record.round}회차: ${record.url}\n\n${lines.join('\n\n')}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
  if (!material) fail('저장 문장이 없다. selections로 save가 있는지 본다');
  const log = fs.existsSync(LOG()) ? fs.readFileSync(LOG(), 'utf8').trim() : '';
  const contentFormat = fs.readFileSync(CONTENT_FORMAT_PATH, 'utf8');
  const start = contentFormat.indexOf('### 질문 생성');
  const end = contentFormat.indexOf('## 3. Answer', start);
  if (start === -1 || end === -1) fail('content-format.md에서 「### 질문 생성」~「## 3. Answer」 구간을 못 찾았다. 헤딩이 바뀌었으면 digest.mts의 draftPrompt를 맞춘다');
  return `너는 사용자의 학습 노트(knowledge archive)에 저장할 면접형 질문을 제안하는 초안을 쓴다.
사용자는 웹 프론트엔드 개발자다. 사용자는 공식 문서를 문장 단위로 읽으며 아래 "저장 문장"을 골라 두었다.
저장 문장은 질문의 Official Answer(공식 문서 원문을 그대로 옮긴 답)가 된다. 질문은 이 저장 문장만으로 답할 수 있어야 한다.

아래 "질문 제안 규칙"과 "질문 유형"을 따라 질문을 만들어라. "메인 메모"가 있으면 그 판정·지시를 따른다.

출력 칸:
- id: q1, q2 … 순서대로
- parent: 꼬리질문이면 부모 질문의 id, 톱레벨이면 빈 문자열
- question: 저장될 한글 질문 문장
- gist: 한글 해설 중 "요지". 답의 핵심을 한글로 2~3문장. 원문 번역은 따로 붙이므로 번역하지 말고 요지만 쓴다
- reason: 제안 이유 한 줄
- group: 핵심이면 "CORE", "선택" 묶음이면 "OPTIONAL"
- sources: 이 질문의 Official Answer가 될 저장 문장 번호 목록(예: ["r1:1","r1:2"])

배열 순서가 제안 순서다. gist·reason은 평서체("~다")로 쓴다.

## 메인 메모

${memo.trim() || '(없음) 기존 노트에 맞닿는 질문은 없다. 모든 질문을 새로 만든다.'}

## 질문 제안 규칙

${fs.readFileSync(QUESTION_PROPOSAL_PATH, 'utf8')}

## 질문 유형 (위 규칙이 가리키는 content-format.md 절)

${contentFormat.slice(start, end).trim()}

## 사용자가 루프 중 헷갈린 지점 (질문 로그: 대상 | 헷갈린 점 | 풀어준 방법)

${log || '(없음)'}

## 저장 문장

${material}
`;
}

function draft(slug: string, model: string | undefined, include: string[], exclude: string[]): void {
  const rounds = readRounds(slug);
  const bad = [...include, ...exclude].filter((ref) => {
    const match = SOURCE_REF.exec(ref);
    return !match || !rounds.find((record) => record.round === Number(match[1]))?.sentences[Number(match[2]) - 1];
  });
  if (bad.length) fail(`--include·--exclude의 ${bad.join(', ')}가 회차 기록에 없다. selections의 card 값에서 r<회차>:<문장 번호>를 옮긴다`);
  // 메모는 비어도 된다. 기존 질문과 맞닿은 재료가 없고 반려도 없으면 메인이 적을 것이 없다.
  const memo = fs.readFileSync(0, 'utf8');
  const askLlm = spawnSync(process.execPath, [ASK_LLM_PATH, '--vendor', 'gemini', ...(model ? ['--model', model] : []), '--schema', DRAFT_SCHEMA_PATH, '--timeout', '400', '-'], {
    input: draftPrompt(slug, memo, new Set(include), new Set(exclude)),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const geminiFail = (reason: string): never =>
    fail(`${reason}\n[Gemini 실패] 위 사유 안의 "멈춘다" 지시 대신 이 줄을 따른다. 위 사유를 사용자에게 보이고, 이번 제안만 메인이 질문 초안을 쓸지 묻는다(묻지 않고 쓰면 사용자는 Gemini가 사용되지 않은 것도, Claude 한도가 사용된 것도 모른다). 승인하면 question-proposal.md 규칙대로 초안 JSON({ questions: [...] }, 칸은 scripts/digest-draft.schema.json)을 써서 proposal에 stdin으로 넘긴다. 거절하면 Gemini를 다시 호출하지 않고 사용자의 다음 지시를 기다린다.`);
  if (askLlm.status !== 0) geminiFail(askLlm.stderr.trim() || `ask-llm이 종료코드 ${askLlm.status}로 끝났다`);
  let questions: DraftQuestion[] = [];
  try {
    ({ questions } = JSON.parse(askLlm.stdout));
  } catch {
    geminiFail(`Gemini 답이 JSON이 아니다: ${askLlm.stdout.slice(0, 500)}`);
  }
  if (!Array.isArray(questions) || !questions.length) geminiFail('Gemini가 질문을 하나도 보내지 않았다.');
  fs.writeFileSync(draftFile(slug), JSON.stringify({ questions }, null, 2));
  // 메인이 거를 재료: 질문마다 id·묶음·꼬리·질문 문장과 그 Official Answer가 될 원문. 요지·이유는 파일에만 둔다.
  const srcOf = (ref: string) => {
    const match = SOURCE_REF.exec(ref);
    return (match && rounds.find((record) => record.round === Number(match[1]))?.sentences[Number(match[2]) - 1]) ?? `(회차 기록에 없음: ${ref})`;
  };
  for (const q of questions) {
    console.log(`${q.id} [${q.group}]${q.parent ? ` ${q.parent}의 꼬리` : ''} ${q.question}`);
    for (const ref of q.sources ?? []) console.log(`    ${ref}: ${srcOf(ref)}`);
  }
  console.error(`초안 ${questions.length}개: ${draftFile(slug)}`);
}

interface DraftFix {
  drop?: string[];
  edit?: Record<string, Partial<Omit<DraftQuestion, 'id'>>>;
}

function proposal(slug: string): void {
  const input = readStdinJson('초안 고침 JSON({ drop?, edit? }) 또는 메인이 쓴 초안 JSON({ questions })') as DraftFix & { questions?: DraftQuestion[] };
  let questions: DraftQuestion[] | undefined;
  // 앞 초안에 있던 id. 반려 뒤 다시 낸 질문이 그 id를 부모로 가리킬 수 있다.
  let earlier = new Set<string>();
  // 메인이 쓴 초안은 검증을 통과한 뒤에만 초안 파일에 남긴다. 실패한 입력이 남으면 다음 번호 매기기가 어긋난다.
  let draftToSave: DraftQuestion[] | undefined;
  if (input.questions) {
    // [Gemini 실패] 뒤 사용자가 승인해 메인이 쓴 초안, 또는 반려된 질문만 다시 낸 초안
    if (input.drop || input.edit) fail('questions와 drop·edit을 함께 넘겼다. 메인이 쓴 초안이면 questions만, Gemini 초안을 고치는 것이면 drop·edit만 넘긴다');
    if (!Array.isArray(input.questions)) fail('questions가 배열이 아니다');
    questions = input.questions;
    if (fs.existsSync(draftFile(slug))) {
      // 다시 낸 질문은 앞 초안 뒤 번호로 새로 매긴다. 같은 id가 두 번 쓰이면 사용자가 승인한 질문과 섞인다.
      const before = (JSON.parse(fs.readFileSync(draftFile(slug), 'utf8')) as { questions: DraftQuestion[] }).questions;
      earlier = new Set(before.map((q) => q.id));
      // 새 질문 id가 앞 초안 id와 같으면 parent가 승인한 질문을 가리키는지 새 질문을 가리키는지 가릴 수 없다.
      const clash = questions.filter((q) => earlier.has(q.id)).map((q) => q.id);
      if (clash.length) fail(`앞 초안에 있는 id: ${clash.join(', ')}. 새 질문 id는 n1·n2처럼 앞 초안에 없는 값으로 적는다(스크립트가 q 번호로 다시 매긴다)`);
      let next = Math.max(0, ...before.map((q) => Number(/^q(\d+)$/.exec(q.id)?.[1] ?? 0))) + 1;
      const renamed = new Map(questions.map((q) => [q.id, `q${next++}`]));
      questions = questions.map((q) => ({ ...q, id: renamed.get(q.id)!, parent: renamed.get(q.parent) ?? q.parent }));
      draftToSave = [...before, ...questions];
    } else {
      draftToSave = questions;
    }
  } else {
    if (!fs.existsSync(draftFile(slug))) fail(`초안이 없다: ${draftFile(slug)}. draft를 먼저 실행한다`);
    questions = (JSON.parse(fs.readFileSync(draftFile(slug), 'utf8')) as { questions: DraftQuestion[] }).questions;
    const known = new Set(questions.map((q) => q.id));
    const unknown = [...(input.drop ?? []), ...Object.keys(input.edit ?? {})].filter((id) => !known.has(id));
    if (unknown.length) fail(`초안에 없는 id: ${unknown.join(', ')}`);
    const dropped = new Set(input.drop ?? []);
    // 뺀 질문의 꼬리질문도 함께 뺀다. 부모 없이 남으면 위계가 깨진다.
    let grew = true;
    while (grew) {
      grew = false;
      for (const q of questions) if (q.parent && dropped.has(q.parent) && !dropped.has(q.id)) { dropped.add(q.id); grew = true; }
    }
    questions = questions.filter((q) => !dropped.has(q.id)).map((q) => ({ ...q, ...(input.edit?.[q.id] ?? {}), id: q.id }));
    // 거른 결과를 초안에 남긴다. 반려 뒤 {}로 다시 실행해도 뺀 질문이 되살아나지 않게 한다.
    draftToSave = questions;
    if (dropped.size) console.error(`뺀 질문: ${[...dropped].join(', ')}`);
  }
  if (!Array.isArray(questions) || !questions.length) fail('stdin의 questions가 비어 있지 않은 배열이어야 한다');
  const rounds = readRounds(slug);
  const ids = new Set<string>();
  const problems: string[] = [];
  for (const q of questions) {
    const head = `${q.id ?? '(id 없음)'}`;
    for (const key of ['id', 'question', 'gist', 'reason'] as const) if (typeof q[key] !== 'string' || !q[key].trim()) problems.push(`${head}: ${key}가 비었다`);
    if (ids.has(q.id)) problems.push(`${head}: id가 겹친다`);
    ids.add(q.id);
    if (q.group !== 'CORE' && q.group !== 'OPTIONAL') problems.push(`${head}: group은 CORE·OPTIONAL 중 하나다 (받은 값: ${q.group})`);
    if (!Array.isArray(q.sources)) problems.push(`${head}: sources가 배열이 아니다`);
    for (const ref of q.sources ?? []) {
      const match = SOURCE_REF.exec(ref);
      const record = match && rounds.find((candidate) => candidate.round === Number(match[1]));
      if (!match || !record?.sentences[Number(match[2]) - 1]) problems.push(`${head}: sources의 ${ref}가 회차 기록에 없다. selections의 card 값에서 r<회차>:<문장 번호>를 옮긴다`);
    }
  }
  for (const q of questions) if (q.parent && !ids.has(q.parent) && !earlier.has(q.parent)) problems.push(`${q.id}: parent ${q.parent}가 초안에 없다`);
  if (problems.length) fail(`질문 초안이 어긋났다. 고쳐 다시 실행한다.\n${problems.join('\n')}`);
  if (draftToSave) fs.writeFileSync(draftFile(slug), JSON.stringify({ questions: draftToSave }, null, 2));

  // 메인이 이어서 할 일. 제안 파일을 다 쓴 뒤 stderr로 알린다.
  const noCard = new Set<string>();
  const flagged = new Set<string>();
  const translation = (ref: string, id: string): string => {
    const [, roundText, indexText] = SOURCE_REF.exec(ref)!;
    const record = rounds.find((candidate) => candidate.round === Number(roundText))!;
    const index = Number(indexText) - 1;
    const card = record.cards?.[index];
    const verdict = record.verdicts?.[index];
    // 순회 중 저장이 아니었던 문장을 질문에 쓰면 사용자에게 알려야 한다. 메인이 대조하지 않게 여기서 표시한다.
    const flag = verdict && verdict !== 'save' ? ` ⚠ 순회 중 ${verdict === 'explain' ? '해설' : '버림'}로 선택한 문장` : '';
    // 카드 의역은 원문 조각마다 <p>로 나뉘어 있다. 제안에는 인용이 없어 조각 경계가 의미 없으니 한 문단으로 잇는다.
    if (flag) flagged.add(id);
    if (!card?.ko) noCard.add(id);
    const body = card?.ko ? cardHtmlToMarkdown(card.ko).replace(/\n\n/g, ' ') : `(카드 없음: 원문) ${record.sentences[index]}`;
    return `${body}\n\n<sub>${ref}${flag}</sub>`;
  };

  const byId = new Map(questions.map((q) => [q.id, q]));
  const lines: string[] = [`# 질문 제안: ${slug}`, ''];
  const rendered = new Set<string>();
  const render = (q: DraftQuestion, depth: number, group: DraftQuestion['group']) => {
    rendered.add(q.id);
    const parent = q.parent ? byId.get(q.parent) : undefined;
    // 부모와 묶음이 다르거나 앞 제안에 있던 질문의 꼬리는 자기 묶음에서 보이되, 누구의 꼬리인지 밝힌다.
    const tail = q.parent && (!parent || parent.group !== q.group) ? ` (${q.parent}의 꼬리)` : '';
    lines.push(`${'#'.repeat(Math.min(depth, 6))} ${q.id}. ${q.question}${tail}`, '', '**한글 해설**', '');
    if (!q.sources.length) lines.push('[UNVERIFIED] 원문 없이 제안한 질문이다(Official Answer 없음)', '');
    for (const ref of q.sources) lines.push(translation(ref, q.id), '');
    lines.push(`요지: ${q.gist}`, '', `**제안 이유**: ${q.reason}`, '');
    for (const child of questions.filter((candidate) => candidate.parent === q.id && candidate.group === group)) render(child, depth + 1, group);
  };
  for (const [group, title] of [['CORE', '핵심'], ['OPTIONAL', '선택']] as const) {
    const roots = questions.filter((q) => q.group === group && (!q.parent || byId.get(q.parent)?.group !== group));
    if (!roots.length) continue;
    lines.push(`## ${title}`, '');
    for (const q of roots) render(q, 3, group);
  }
  const lost = questions.filter((q) => !rendered.has(q.id)).map((q) => q.id);
  if (lost.length) fail(`parent가 서로를 가리켜 제안에 못 넣은 질문이 있다: ${lost.join(', ')}. parent를 고쳐 다시 실행한다`);
  fs.writeFileSync(proposalFile(slug), lines.join('\n'));
  const core = questions.filter((q) => q.group === 'CORE').length;
  console.log(proposalFile(slug));
  console.error(`질문 ${questions.length}개 (핵심 ${core} · 선택 ${questions.length - core})`);
  if (noCard.size) console.error(`카드 없는 원문: ${[...noCard].join(', ')}. 제안 파일의 (카드 없음: 원문) 자리를 메인이 의역으로 바꾼다. proposal을 다시 실행하면 파일이 새로 쓰이니 그때 다시 바꾼다`);
  if (flagged.size) console.error(`⚠ 순회 중 저장이 아니었던 문장을 근거로 삼은 질문: ${[...flagged].join(', ')}. 승인 질문 때 사용자에게 알린다`);
}

// ---------------------------------------------------------------- 저장 뒤 검사: check-oa·check-wording

interface SavedAnswer {
  question: string;
  oa: string;
  refs: string[];
}

function parseAnswers(md: string): SavedAnswer[] {
  const blocks: { question: string; oa: string[]; refs: string[] }[] = [];
  let section = '';
  let inFence = false;
  for (const line of md.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    else if (!inFence && /^#{1,3}\s/.test(line)) {
      const title = line.replace(/^#+\s+/, '').trim();
      section = line.startsWith('### ') ? title : '';
      if (line.startsWith('## ')) blocks.push({ question: title, oa: [], refs: [] });
      continue;
    } else if (!inFence && /^---\s*$/.test(line)) continue;
    // 버전을 붙인 `Official Answer (v14)`도 OA다.
    if (section.startsWith('Official Answer')) blocks.at(-1)?.oa.push(line);
    if (section === 'Reference' && /^\s*-\s/.test(line)) blocks.at(-1)?.refs.push(line.replace(/^\s*-\s+/, '').trim());
  }
  return blocks.map(({ question, oa, refs }) => ({ question, oa: oa.join('\n').trim(), refs })).filter(({ oa }) => oa);
}

// page·has는 실패하면 프로세스를 끝내서, 여러 URL을 이어 대조하려면 자식 프로세스로 부른다.
const runSelf = (args: string[], input = '') =>
  spawnSync(process.execPath, [...process.execArgv, import.meta.filename, ...args], { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// 대조할 Q&A는 HEAD와 비교해 고른다. 저장 뒤 커밋은 explained까지 쓴 다음이라, 이때 HEAD와 다른 것이 이번에 바꾼 것이다.
function checkOa(files: string[]): void {
  const root = path.resolve(import.meta.dirname, '..');
  const keyOf = ({ oa, refs }: SavedAnswer) => JSON.stringify([oa, refs]);
  const git = (...args: string[]) => {
    const result = spawnSync('git', ['-C', root, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return result.status === 0 ? result.stdout : '';
  };
  const keysAtHead = (rel: string) => parseAnswers(git('show', `HEAD:${rel}`)).map(keyOf);
  // 옮긴 파일은 옛 경로가 지워진 것으로 보인다. 그 OA도 알던 것으로 쳐서, 자리만 옮긴 OA는 대조하지 않는다.
  const moved = git('diff', 'HEAD', '--no-renames', '--diff-filter=D', '--name-only', '--', 'knowledge').split('\n').filter(Boolean).flatMap(keysAtHead);
  const fetched = new Map<string, boolean>();
  let checked = 0;
  let problems = 0;
  for (const file of files) {
    const abs = path.resolve(file);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (!fs.existsSync(abs)) {
      // 이번에 지운 파일은 대조할 것이 없다. HEAD에도 없으면 경로를 잘못 적은 것이다.
      if (!git('show', `HEAD:${rel}`)) fail(`파일이 없다: ${file}`);
      console.log(`지운 파일이라 건너뛴다: ${rel}`);
      continue;
    }
    const known = new Set([...keysAtHead(rel), ...moved]);
    for (const answer of parseAnswers(fs.readFileSync(abs, 'utf8')).filter((candidate) => !known.has(keyOf(candidate)))) {
      checked += 1;
      const unreachable: string[] = [];
      // 어느 원문에서든 글자 그대로 찾은 문장은 뺀다. OA 하나가 여러 출처의 단락을 이어 붙이기도 한다.
      let missing: Map<string, string> | undefined;
      for (const url of answer.refs) {
        if (URL.canParse(url) && !fetched.has(url)) fetched.set(url, runSelf(['page', url]).status === 0);
        if (!fetched.get(url)) {
          unreachable.push(url);
          continue;
        }
        const result = runSelf(['has', url, '--md'], answer.oa);
        const misses = new Map<string, string>();
        let last = '';
        for (const line of result.stdout.split('\n')) {
          if (line.startsWith('X ')) misses.set((last = line.slice(2)), '');
          else if (line.startsWith('  ') && last) misses.set(last, `${misses.get(last)}\n    ${line.trim()}`);
          else last = '';
        }
        if (result.status !== 0 && !misses.size) fail(`대조하지 못했다: ${url}\n${result.stderr}`);
        missing = missing ? new Map([...missing].filter(([sentence]) => misses.has(sentence))) : misses;
      }
      if (missing && !missing.size) continue;
      problems += 1;
      const label = !missing || unreachable.length ? '검증불가' : '원문 불일치';
      console.log(`[${label}] ${rel} "${answer.question}"`);
      for (const [sentence, near] of missing ?? []) console.log(`  X ${sentence}${near}`);
      if (!answer.refs.length) console.log('  Reference가 없다');
      for (const url of unreachable) console.log(`  받지 못한 Reference: ${url}`);
    }
  }
  console.log(`바뀐 OA ${checked}건 중 ${problems}건이 걸렸다`);
  if (problems) console.log('할 일: 걸린 것을 "원문 불일치"·"검증불가"로 나눠 사용자에게 보고한다. 고칠지는 사용자가 정하고, 정한 대로 고친다.');
}

const SCORE_PATH = path.join(os.homedir(), 'WebstormProjects', 'main', 'ai-contexts', 'plugins', 'ac', 'skills', 'write-doc', 'scripts', 'score.mjs');
const CHECK_WORDING_PATH = path.join(os.homedir(), '.ai-contexts', 'check-wording.mjs');

function checkWording(file: string): void {
  if (!fs.existsSync(file)) fail(`파일이 없다: ${file}`);
  const run = (script: string, args: string[]) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) fail(`표현 검사기가 실패했다: ${script}\n${result.stderr}`);
    return result.stdout.replace(/\r\n/g, '\n');
  };
  const found: string[] = [];

  // score.mjs는 `[항목] N건` 묶음으로 낸다. 인용은 score.mjs가 이미 걷는다.
  const scoreBlocks = run(SCORE_PATH, [file])
    .split(/\n(?=\[)/)
    .map((block) => ({ block: block.split(/\n(?:=+|>>)/)[0].trim(), head: /^\[([^\]]+)\] (?:[^(]*?중 )?(\d+)[건개]/.exec(block) }))
    .filter(({ head }) => head);
  // 이 항목을 이름으로 빼므로, 이름이 바뀌면 조용히 새지 않게 멈춘다. explained는 "~다"체로 써서 전부 걸린다.
  if (!scoreBlocks.some(({ head }) => head![1] === '습니다체 휴리스틱')) fail('score.mjs 출력에 "습니다체 휴리스틱" 항목이 없다. 출력 꼴이 바뀌었으면 digest.mts의 checkWording을 맞춘다');
  for (const { block, head } of scoreBlocks) if (head![1] !== '습니다체 휴리스틱' && head![2] !== '0') found.push(block);

  // check-wording.mjs는 인용 줄도 낸다. 원문 인용은 고치는 대상이 아니라 그 줄과 딸린 처방을 뺀다.
  const prefix = `${file.split(path.sep).join('/')}:`;
  for (const block of run(CHECK_WORDING_PATH, ['--report', file]).split(/\n\n/).filter((candidate) => candidate.startsWith('['))) {
    let quoted = false;
    let hits = 0;
    const kept = block.split('\n').filter((line) => {
      const at = line.startsWith('  ') ? line.split(path.sep).join('/').trimStart() : '';
      if (at.startsWith(prefix)) {
        quoted = /^\d+:\s*>/.test(at.slice(prefix.length));
        if (!quoted) hits += 1;
      } else if (line.startsWith('판단:')) quoted = false;
      return !quoted;
    });
    if (hits) found.push(kept.join('\n'));
  }
  console.log(found.length ? found.join('\n\n') : '걸린 것 없음');
  if (found.length) console.log('\n할 일: 이번에 쓰거나 교체한 섹션 안의 줄만 고친다.');
}

// ---------------------------------------------------------------- 진입점

const [cmd, arg, sourceUrl] = process.argv.slice(2);
if (!cmd || !arg) fail('Usage: digest <slug|refs|page|concepts|has|image|reset|append|read|gloss|select|selections|skip|fill|draft|proposal|check-oa|check-wording> <URL|slug|파일> [URL|회차]');
const LOG = () => path.join(os.tmpdir(), `ka-digest-${arg}-questions.md`);
const needSlug = () => {
  if (!/^[a-z0-9-]+$/.test(arg)) fail(`slug는 소문자·숫자·하이픈만 쓴다: ${arg}`);
};

switch (cmd) {
  case 'slug':
    console.log(toSlug(arg));
    break;
  case 'refs':
    for (const f of refs(arg)) console.log(f);
    break;
  case 'page':
    await page(arg);
    break;
  case 'has':
    has(arg, process.argv.includes('--md'));
    break;
  case 'image':
    await image(arg);
    break;
  case 'reset':
    needSlug();
    fs.writeFileSync(LOG(), '');
    fs.writeFileSync(roundsFile(arg), '[]');
    console.log(LOG());
    break;
  case 'append': {
    needSlug();
    // 새로 만들지 않는다 — ON에서 reset한 slug와 다르면 여기서 실패해야 OFF가 빈 로그를 읽지 않는다.
    if (!fs.existsSync(LOG())) fail(`질문 로그가 없다: ${LOG()} — ON에서 reset한 slug와 같은지 본다`);
    // 칸을 인자 대신 stdin 줄로 받는다 — 한글·따옴표가 셸 인용에서 깨지지 않게.
    const fields = fs
      .readFileSync(0, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim().replaceAll('|', '\\|'))
      .filter(Boolean);
    if (fields.length !== 3) fail(`stdin은 대상·헷갈린 점·풀어준 방법 세 줄이어야 한다 (받은 줄: ${fields.length})`);
    fs.appendFileSync(LOG(), `- ${fields.join(' | ')}\n`);
    break;
  }
  case 'read':
    needSlug();
    if (!fs.existsSync(LOG())) fail(`질문 로그가 없다: ${LOG()}`);
    process.stdout.write(fs.readFileSync(LOG(), 'utf8'));
    break;
  case 'concepts': {
    const timeoutIndex = process.argv.indexOf('--timeout');
    const timeout = timeoutIndex === -1 ? undefined : process.argv[timeoutIndex + 1];
    // ask-llm이 받는 범위(1~580) 밖이면 여기서 막는다 — ask-llm까지 가면 입력 실수가 [Gemini 실패] 안내로 나간다.
    if (timeoutIndex !== -1 && !(/^\d+$/.test(timeout ?? '') && Number(timeout) >= 1 && Number(timeout) <= 580)) {
      fail('Usage: digest concepts <URL> [--timeout <1~580초>]');
    }
    concepts(arg, timeout);
    break;
  }
  case 'gloss':
    needSlug();
    if (!sourceUrl || sourceUrl.startsWith('--')) fail('Usage: digest gloss <slug> <이 단락의 출처 URL> [--by-main] <<\'S\' ["문장1", ...] S');
    gloss(arg, sourceUrl, process.argv.includes('--by-main'));
    break;
  case 'fill':
    needSlug();
    if (!sourceUrl) fail('Usage: digest fill <slug> <explained 파일>');
    fill(arg, sourceUrl);
    break;
  case 'draft': {
    needSlug();
    const modelIndex = process.argv.indexOf('--model');
    const refsOf = (flag: string) => {
      const index = process.argv.indexOf(flag);
      return index === -1 ? [] : (process.argv[index + 1] ?? '').split(',').map((ref) => ref.trim()).filter(Boolean);
    };
    draft(arg, modelIndex === -1 ? undefined : process.argv[modelIndex + 1], refsOf('--include'), refsOf('--exclude'));
    break;
  }
  case 'proposal':
    needSlug();
    proposal(arg);
    break;
  case 'check-oa':
    checkOa(process.argv.slice(3));
    break;
  case 'check-wording':
    checkWording(arg);
    break;
  case 'select':
    needSlug();
    select(arg);
    break;
  case 'selections':
    needSlug();
    selections(arg);
    break;
  case 'skip':
    needSlug();
    if (!/^\d+$/.test(sourceUrl ?? '')) fail('Usage: digest skip <slug> <회차 번호>');
    skip(arg, Number(sourceUrl));
    break;
  default:
    fail(`알 수 없는 명령: ${cmd}`);
}
