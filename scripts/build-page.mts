/**
 * Renders the local HTML pages that KA skills open in the browser.
 *
 * `local-html-roundtrip.mjs` already owns writing the file and opening it. It deliberately left
 * "what the page contains" to the skills, and that remainder turned out to be 230 lines of HTML
 * copied out of SKILL.md by hand every round. The copy carries the payload contract
 * (`__skill`/`ts`, the `v{i}` radio names, the `HEADS` array) that the skill reads back out of
 * what the user pastes, so a slip while transcribing breaks the round-trip with nothing to catch it.
 * Everything below is a pure function of the spec, so it lives here instead.
 *
 * Usage (spec JSON on stdin, HTML on stdout):
 *   npx tsx scripts/build-page.mts digest-cards < spec.json
 *   npx tsx scripts/build-page.mts exam-sheet --knowledge knowledge/cs/system/process.md [--only < titles.json]
 *   npx tsx scripts/build-page.mts exam-questions knowledge/cs/system/process.md [--only < titles.json]   # 채점 재료 JSON
 *   npx tsx scripts/build-page.mts exam-result --answers payload.json --knowledge knowledge/cs/system/process.md < spec.json
 *   npx tsx scripts/build-page.mts exam-slug knowledge/cs/system/process.md   # → cs-system-process
 *
 * Pipes straight into the opener:
 *   npx tsx scripts/build-page.mts exam-sheet --knowledge <knowledge 파일> \
 *     | node <contexts>/local-html-roundtrip.mjs open ka-exam - --slug <slug>
 *
 * Spec shapes — each field's meaning is the skill's, not this file's:
 *   digest-cards  { slug, round, summary, cards: [{ src, ko, words: [{ word, meaning }], note?, verdict }] }
 *                 verdict = save | explain | drop  (the radio pre-selected as the AI's call)
 *   exam-sheet    스펙 없음. 출제 문항·다이어그램 안내를 knowledge·explained 파일에서 뽑는다.
 *                 --only면 stdin의 문항 제목 배열(JSON)만 그 순서로 낸다(다음 라운드).
 *   exam-questions 출력 [{ title, unverified, answer }]. 순서는 같은 인자로 낸 시험지와 같다(--only도 같다).
 *                 answer = OA, [UNVERIFIED]면 Additional·User Answer(없으면 '').
 *   exam-result   { questions: [{ title, verdict, reason? }] }
 *                 verdict = pass | partial | fail | skip
 *                 해설(explained 섹션의 `## 본문`), 그 본문이 없는 문항의 Official Answer, 다이어그램,
 *                 미확보 표기는 --knowledge 파일에서 채운다. title이 knowledge에 없으면 그리지 않고 죽는다.
 *                 답변 원문은 스펙에 없다. `--answers`로 받은 회수 payload의 `answers[i]`가 i번째
 *                 문항의 답변이다 — AI가 문항마다 옮겨 적던 값이라, 판정이 좋은 문항에서 조용히
 *                 빠지는 사고가 났다. 개수가 어긋나거나 payload의 `sum`(시험지가 찍은 답변 지문)이
 *                 안 맞으면 그리지 않고 죽는다.
 *
 * Escaping rule: text that must survive verbatim is escaped, prose the AI wrote is not.
 * `src`·`answer`·`diagram`·`explanation`·`official`·question titles are escaped — the digest quote becomes an Official
 * Answer downstream, so a stray tag would follow it into knowledge/. `reason` passes through raw.
 * digest `ko`·`words`·`note`·`summary` keep only `<p>`/`<strong>`/`<code>` (sanitizeProse) — Gemini and the main
 * session both write them, so enforcement lives here once. The writers are told the same tags in loop.md and in
 * digest.mts glossPrompt; change all three together.
 */
import fs from 'node:fs';
import path from 'node:path';

type DigestVerdict = 'save' | 'explain' | 'drop';
type ExamVerdict = 'pass' | 'partial' | 'fail' | 'skip';

interface DigestCard {
  src: string;
  ko: string;
  words?: { word: string; meaning: string }[];
  // 의역만으로는 알 수 없는 근거(겹치는 knowledge 경로 등). 회수 payload에 실려 회차 기록까지 간다.
  note?: string;
  verdict: DigestVerdict;
}
interface DigestSpec {
  slug: string;
  round: number;
  summary: string;
  cards: DigestCard[];
}
// 메인이 적는 결과 스펙은 판정뿐이다. 해설·OA·다이어그램·미확보 표기는 --knowledge 파일에서 채운다.
interface ExamResultQuestion {
  title: string;
  verdict: ExamVerdict;
  reason?: string;
}
interface ExamResultSpec {
  questions: ExamResultQuestion[];
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// digest 카드의 ko·words·summary는 AI가 쓴 HTML이다. 허용한 태그만 살리고 나머지 꺾쇠·&는 글자로 바꾼다.
// 이게 없으면 `Array<T>`·`<Suspense>` 같은 낱말이 태그로 먹혀 화면에서 사라진다.
// 이미 엔티티로 적은 글자는 한 번 되돌린 뒤 다시 바꿔, 두 번 바뀌지 않게 한다.
const ALLOWED_TAG = /(<\/?(?:p|strong|code)>)/;
function sanitizeProse(text: string): string {
  return text
    .split(ALLOWED_TAG)
    .map((part) =>
      ALLOWED_TAG.test(part)
        ? part
        : part
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    )
    .join('');
}

// Data handed to the page's own <script>. `</script>` inside a string would close the block early,
// so the `<` is escaped — JSON.parse and the JS parser both read `<` as `<`.
function toScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

// 답변 배열의 지문. 시험지가 제출 시점에 찍어 payload에 넣고, 결과 렌더러가 다시 찍어 대조한다.
// 사이에 있는 것은 AI가 붙여넣은 JSON을 파일로 옮기는 전사뿐이라, 답변 글자가 하나라도 달라지면
// 값이 어긋난다 — 「한 글자도 바꾸지 않는다」는 부탁을 기계가 잡는 자리로 내린 것이다.
//
// 이 함수는 브라우저에도 `answersHash.toString()`으로 그대로 실려 간다. 양쪽이 같은 원본이라야
// 같은 값이 나오므로, 여기서만 고치고 HTML 쪽에 따로 옮겨 적지 않는다. 그래서 본문은 어느 쪽에도
// 없는 것(Node API·최신 문법)에 기대지 않는다.
function answersHash(answers: string[]): string {
  const text = JSON.stringify(answers);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function readStdin(): string {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch (error) {
    return fail(`표준입력을 읽지 못했다: ${(error as Error).message}`);
  }
}

function readSpec<T>(): T {
  const raw = readStdin().replace(/^﻿/, '');
  if (raw.trim() === '') fail('표준입력이 비어 있다 — 스펙 JSON을 파이프로 넘긴다.');
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    return fail(`스펙이 JSON이 아니다: ${(error as Error).message}`);
  }
}

// 시험지가 돌려준 회수 payload에서 답변 배열만 꺼낸다. 스펙과 달리 이 파일은 사용자가 붙여넣은
// 값을 그대로 담은 것이라, 모양이 어긋나면 고쳐 쓰지 않고 죽는다.
function readAnswers(file: string): string[] {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  } catch (error) {
    return fail(`--answers 파일을 읽지 못했다 (${file}): ${(error as Error).message}`);
  }
  let payload: { answers?: unknown; sum?: unknown };
  try {
    payload = JSON.parse(raw) as { answers?: unknown; sum?: unknown };
  } catch (error) {
    return fail(`--answers 파일이 JSON이 아니다 (${file}): ${(error as Error).message}`);
  }
  const { answers, sum } = payload;
  if (!Array.isArray(answers) || answers.some((answer) => typeof answer !== 'string')) {
    fail(`--answers 파일에 문자열 배열 answers가 없다 (${file}).`);
  }
  if (typeof sum !== 'string') {
    fail(`--answers 파일에 sum이 없다 (${file}) — 시험지가 찍어준 payload를 통째로 옮겼는지 본다.`);
  }
  const actual = answersHash(answers as string[]);
  if (actual !== sum) {
    fail(
      `답변 지문이 안 맞는다 (${file}): 시험지 ${sum} vs 지금 ${actual}.\n` +
        '옮겨 적는 사이에 답변이 바뀌었다. 사용자가 붙여넣은 JSON을 손대지 말고 그대로 다시 쓴다.',
    );
  }
  return answers as string[];
}

const PAGE_HEAD = (title: string, style: string) => `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
  <style>
${style}
  </style>
</head>`;

// The submit/copy pair is identical on every page that reports back: fill the textarea with the
// payload, reveal it, and copy on demand. Only the payload differs, so it is the one parameter.
const COLLECT_SCRIPT = (payloadExpression: string) => `    function collect() {
      const payload = ${payloadExpression};
      document.getElementById('result').value = JSON.stringify(payload);
      document.getElementById('output').style.display = 'block';
      document.getElementById('result').select();
    }
    function copyAll() {
      const ta = document.getElementById('result');
      ta.select();
      document.execCommand('copy');
      document.getElementById('copy-btn').textContent = '복사됨 ✓';
      setTimeout(() => document.getElementById('copy-btn').textContent = '클립보드 복사', 1500);
    }`;

const OUTPUT_BLOCK = `  <div id="output">
    <p>클립보드 복사를 누른 뒤 Claude와의 대화창에 <strong>그대로 붙여넣으세요</strong>:</p>
    <textarea id="result" readonly></textarea>
    <br><button id="copy-btn" onclick="copyAll()">클립보드 복사</button>
  </div>`;

// ---------------------------------------------------------------- digest cards

const DIGEST_STYLE = `    body { font-family: -apple-system, sans-serif; max-width: 860px; margin: 40px auto; padding: 0 24px; color: #111; }
    h1 { font-size: 1.2rem; margin-bottom: 4px; }
    .meta { color: #666; font-size: 0.9rem; margin-bottom: 32px; }
    .card { border-top: 1px solid #e3e3e3; padding: 18px 0 18px 44px; position: relative; border-left: 4px solid transparent; }
    .card .badge { position: absolute; left: 10px; top: 20px; font-size: 1.1rem; }
    .card.save { border-left-color: #2a7a2a; background: #f4fbf4; }
    .card.explain { border-left-color: #c47c00; background: #fffaf0; }
    .card.drop { border-left-color: #ddd; background: #fafafa; opacity: 0.72; }
    .src { background: #f7f7f7; padding: 8px 12px 8px 0; font-size: 0.95rem; white-space: pre-wrap; border-radius: 3px; }
    .ko { margin: 10px 0 6px; padding-right: 12px; font-size: 1rem; }
    .words { font-size: 0.88rem; color: #555; margin: 0 0 10px; padding-left: 18px; }
    .words li { margin: 2px 0; }
    .pick label { margin-right: 16px; font-size: 0.92rem; cursor: pointer; }
    .summary { margin-top: 36px; padding: 16px 18px; background: #f9f9f9; border-radius: 6px; font-size: 0.95rem; }
    button { margin-top: 24px; padding: 10px 26px; font-size: 1rem; background: #111; color: #fff; border: none; border-radius: 4px; cursor: pointer; }
    #output { display: none; margin-top: 24px; }
    #result { width: 100%; min-height: 90px; background: #f4f4f4; box-sizing: border-box; }
    #copy-btn { background: #4a6cf7; }`;

const DIGEST_VERDICTS: DigestVerdict[] = ['save', 'explain', 'drop'];
const DIGEST_LABEL: Record<DigestVerdict, string> = { save: '저장', explain: '해설', drop: '버림' };
const HEAD_LENGTH = 60; // 회수 시 원문과 짝을 맞추는 앞머리. 스킬 산문이 쓰던 길이 그대로다.

function buildDigestCards(spec: DigestSpec): string {
  if (!Array.isArray(spec.cards) || spec.cards.length === 0) fail('cards가 비어 있다.');
  // 빠지면 요약 칸에 글자 그대로 "undefined"가 찍힌 채 exit 0으로 넘어갔다.
  if (typeof spec.summary !== 'string' || !spec.summary.trim()) fail('summary가 비어 있다. 단락 요약을 넣는다.');

  const cards = spec.cards
    .map((card, index) => {
      if (!DIGEST_VERDICTS.includes(card.verdict)) {
        fail(`카드 ${index + 1}의 verdict "${card.verdict}" — save/explain/drop 중 하나여야 한다.`);
      }
      const words = (card.words ?? [])
        .map(({ word, meaning }) => `<li><b>${sanitizeProse(word)}</b>: ${sanitizeProse(meaning)}</li>`)
        .join('');
      const radios = DIGEST_VERDICTS.map(
        (verdict) =>
          `      <label><input type="radio" name="v${index}" value="${verdict}"${verdict === card.verdict ? ' checked' : ''}> ${DIGEST_LABEL[verdict]}</label>`,
      ).join('\n');
      return `  <div class="card">
    <div class="src">${escapeHtml(card.src)}</div>
    <div class="ko">${sanitizeProse(card.ko)}${card.note?.trim() ? `<div class="note">(${sanitizeProse(card.note)})</div>` : ''}</div>
${words ? `    <ul class="words">${words}</ul>\n` : ''}    <div class="pick">
${radios}
    </div>
  </div>`;
    })
    .join('\n\n');

  const counts = DIGEST_VERDICTS.map((verdict) => `${DIGEST_LABEL[verdict]} ${spec.cards.filter((card) => card.verdict === verdict).length}건`).join(' · ');
  const heads = spec.cards.map((card) => card.src.slice(0, HEAD_LENGTH));

  return `${PAGE_HEAD(`digest: ${spec.slug} — ${spec.round}회차`, DIGEST_STYLE)}
<body>
  <h1>digest: ${escapeHtml(spec.slug)}</h1>
  <p class="meta">${spec.round}회차 · ${spec.cards.length}문장 — 문장마다 하나씩 고른 뒤 제출을 누르세요. 기본값은 AI 판정입니다.</p>

${cards}

  <div class="summary">${sanitizeProse(spec.summary)}<br><br>AI 판정: ${counts}</div>

  <button onclick="collect()">제출</button>

${OUTPUT_BLOCK}

  <script>
    const HEADS = ${toScriptJson(heads)};
    // AI가 찍은 기본값. 사용자 판정과 나란히 회수해야 OFF가 둘이 엇갈린 문장을 compact 뒤에도 안다.
    const AI_VERDICTS = ${toScriptJson(spec.cards.map((card) => card.verdict))};
    // 괄호 근거. 채팅·HTML에만 두면 compact 뒤 OFF가 어느 문장이 어느 knowledge 파일을 가리켰는지 잃는다.
    const NOTES = ${toScriptJson(spec.cards.map((card) => card.note?.trim() || null))};
    const EMOJI = { save: "✅", explain: "📝", drop: "❌" };
    const LABEL = { save: "저장", explain: "해설", drop: "버림" };

    // 판정을 눈으로 구분되게: 카드마다 이모지 뱃지·배경색을 입히고 라디오 글자에도 이모지를 붙인다.
    document.querySelectorAll('.card').forEach((card) => {
      const radios = card.querySelectorAll('input[type=radio]');
      if (!radios.length) return;
      radios.forEach((radio) => {
        const span = radio.parentElement.childNodes[1];
        if (span) span.textContent = ' ' + EMOJI[radio.value] + ' ' + LABEL[radio.value];
      });
      const badge = document.createElement('span');
      badge.className = 'badge';
      card.prepend(badge);
      const paint = () => {
        const picked = card.querySelector('input[type=radio]:checked');
        const v = picked ? picked.value : null;
        card.classList.remove('save', 'explain', 'drop');
        if (v) card.classList.add(v);
        badge.textContent = v ? EMOJI[v] : '';
      };
      radios.forEach((radio) => radio.addEventListener('change', paint));
      paint();
    });

${COLLECT_SCRIPT(`{
        __skill: "ka-digest",
        ts: Date.now(),
        slug: ${toScriptJson(spec.slug)},
        round: ${JSON.stringify(spec.round)},
        items: HEADS.map((head, index) => ({
          i: index, head,
          ai: AI_VERDICTS[index],
          note: NOTES[index],
          verdict: (document.querySelector('input[name="v' + index + '"]:checked') || {}).value || null
        }))
      }`)}
  </script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- exam: knowledge·explained 읽기
//
// 출제 문항과 결과지의 해설 칸은 파일에서 기계적으로 뽑힌다. 메인이 파일을 읽어 스펙에 옮겨 적으면
// 해설을 영어 인용까지 그대로 옮기느라 문항 수만큼 출력이 길어져서, 읽기를 여기로 모았다.
// 규칙의 출처: 출제 여부는 review SKILL 「미완성 질문 처리」, 부모·자식 별개 출제는 exam SKILL 「출제 대상」,
// 섹션 모양은 meta/conventions/document-structure.md, 다이어그램 판별은 explanation-guide 「코드블록 fence 규칙」.

interface ExamSource {
  title: string; // `[UNVERIFIED] `를 뗀 질문 제목. 시험지·결과 스펙·explained H1을 이 값으로 맞댄다.
  unverified: boolean;
  official: string; // `### Official Answer…` 본문. 없으면 ''
  fallback: string; // `[UNVERIFIED]` 문항의 Additional·User Answer. 없으면 ''
  explanation: string; // explained 그 섹션의 `## 본문` 아래. 없으면 ''
  diagram: string; // explained 그 섹션의 fence 언어 없는 코드블록들. 없으면 ''
}

const UNVERIFIED = '[UNVERIFIED] ';
const stripMarker = (title: string) => (title.startsWith(UNVERIFIED) ? title.slice(UNVERIFIED.length) : title).trim();

// 섹션 앞뒤의 빈 줄과 `---` 구분선 줄을 걷는다. 본문 안쪽의 `---`는 그대로 둔다.
function trimSection(text: string): string {
  const lines = text.split('\n');
  const edge = (line: string) => line.trim() === '' || /^-{3,}\s*$/.test(line);
  while (lines.length && edge(lines[0])) lines.shift();
  while (lines.length && edge(lines[lines.length - 1])) lines.pop();
  return lines.join('\n');
}

// 줄마다 코드블록 안인지 알려 준다. 여는 fence는 info가 붙어도 되고, 닫는 fence는 여는 것 이상의 backtick만 있는 줄이다
// (CommonMark). 그래서 블록 안의 ```js 줄은 내용이고, 한 줄짜리 ```x``` 는 fence가 아니다.
function fenceTracker() {
  let open: { ticks: number; info: string } | null = null;
  return (line: string): { fence: boolean; inside: boolean; info?: string; closed?: boolean } => {
    const match = /^ {0,3}(`{3,})([^`]*)$/.exec(line.trimEnd());
    if (!open) {
      if (!match) return { fence: false, inside: false };
      open = { ticks: match[1].length, info: match[2].trim() };
      return { fence: true, inside: true, info: open.info };
    }
    if (match && match[1].length >= open.ticks && match[2].trim() === '') {
      const info = open.info;
      open = null;
      return { fence: true, inside: false, info, closed: true };
    }
    return { fence: false, inside: true };
  };
}

// 코드블록 안의 `#` 줄을 헤딩으로 읽지 않도록 fence를 따라가며 헤딩 단위로 나눈다.
function splitHeadings(text: string, level: number): { heading: string; body: string }[] {
  const marker = `${'#'.repeat(level)} `;
  const sections: { heading: string; body: string[] }[] = [];
  const track = fenceTracker();
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const { fence, inside } = track(line);
    if (!fence && !inside && line.startsWith(marker)) {
      sections.push({ heading: line.slice(marker.length).trim(), body: [] });
    } else if (sections.length) {
      sections[sections.length - 1].body.push(line);
    }
  }
  return sections.map(({ heading, body }) => ({ heading, body: body.join('\n') }));
}

// 다른 레벨 헤딩이 나오기 전까지만 본문으로 친다. splitHeadings는 같은 레벨만 끊으므로 상위 헤딩이 섞인다.
function untilHeading(body: string, level: number): string {
  const lines: string[] = [];
  const track = fenceTracker();
  for (const line of body.split('\n')) {
    const { fence, inside } = track(line);
    if (!fence && !inside && new RegExp(`^#{1,${level}} `).test(line)) break;
    lines.push(line);
  }
  return lines.join('\n');
}

// fence 언어 없는 코드블록(다이어그램)의 내용들.
function bareFenceBlocks(text: string): string[] {
  const blocks: string[] = [];
  const track = fenceTracker();
  let current: string[] | null = null;
  for (const line of text.split('\n')) {
    const { fence, closed, info } = track(line);
    if (fence && !closed) current = info === '' ? [] : null;
    else if (fence && closed) {
      if (current) blocks.push(current.join('\n'));
      current = null;
    } else if (current) current.push(line);
  }
  return blocks;
}

function readText(file: string, label: string): string {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  } catch (error) {
    fail(`${label}을 읽지 못했다: ${file} (${(error as Error).message})`);
  }
}

function explainedPathOf(knowledgeFile: string): string {
  const parts = path.resolve(knowledgeFile).split(path.sep);
  const at = parts.lastIndexOf('knowledge');
  if (at === -1) fail(`knowledge/ 아래 파일이 아니다: ${knowledgeFile}`);
  parts[at] = 'explained';
  return parts.join(path.sep);
}

// 출제할 문항을 knowledge 파일 순서대로 낸다. 마커 없이 OA가 없는 질문은 건너뛴다.
function readExamSources(knowledgeFile: string): ExamSource[] {
  const knowledge = readText(knowledgeFile, 'knowledge 파일').replace(/\r\n/g, '\n');
  const answers = splitHeadings(knowledge, 1).find(({ heading }) => heading === 'Answers');
  if (!answers) fail(`${knowledgeFile}에 \`# Answers\`가 없다.`);

  const explainedFile = explainedPathOf(knowledgeFile);
  const explained = new Map<string, string>();
  if (fs.existsSync(explainedFile)) {
    for (const { heading, body } of splitHeadings(readText(explainedFile, 'explained 파일'), 1)) {
      explained.set(stripMarker(heading), body);
    }
  }

  const sources: ExamSource[] = [];
  for (const { heading, body } of splitHeadings(answers.body, 2)) {
    const parts = splitHeadings(untilHeading(body, 2), 3);
    const pick = (prefix: string) =>
      parts.filter((part) => part.heading.startsWith(prefix)).map((part) => trimSection(part.body)).filter(Boolean).join('\n\n');
    const unverified = heading.startsWith(UNVERIFIED);
    const official = pick('Official Answer');
    if (!unverified && !official) continue;

    const title = stripMarker(heading);
    if (sources.some((source) => source.title === title)) fail(`${knowledgeFile}에 같은 질문 제목이 둘 있다: ${title}`);
    const section = explained.get(title) ?? '';
    const main = splitHeadings(section, 2).find((part) => part.heading === '본문');
    sources.push({
      title,
      unverified,
      official,
      fallback: unverified
        ? [['Additional Answer', pick('Additional Answer')], ['User Answer', pick('User Answer')]]
            .filter(([, text]) => text)
            .map(([name, text]) => `[${name}]\n${text}`)
            .join('\n\n')
        : '',
      explanation: main ? trimSection(untilHeading(main.body, 2)) : '',
      diagram: bareFenceBlocks(section).map((block) => block.trim()).filter(Boolean).join('\n\n'),
    });
  }
  if (sources.length === 0) fail(`${knowledgeFile}에 출제할 질문이 없다.`);
  return sources;
}

const examTitleOf = (knowledgeFile: string) => path.basename(knowledgeFile).replace(/\.md$/, '');

// ---------------------------------------------------------------- exam sheet

const DIAGRAM_HINT = '이 질문은 그림으로도 표현할 수 있어요. 종이/태블릿/Excalidraw 등 편한 도구로 옆에 그려보세요.';

const EXAM_SHEET_STYLE = `    body { font-family: -apple-system, sans-serif; max-width: 780px; margin: 48px auto; padding: 0 24px; color: #111; }
    h1 { font-size: 1.3rem; margin-bottom: 4px; }
    .meta { color: #666; font-size: 0.9rem; margin-bottom: 40px; }
    .q { margin: 28px 0; }
    .q-label { font-weight: 600; margin-bottom: 6px; }
    .diagram-hint { font-size: 0.85rem; color: #555; background: #fff8e1; padding: 6px 10px; margin-bottom: 8px; border-left: 3px solid #ffb300; border-radius: 3px; }
    textarea { width: 100%; min-height: 216px; padding: 8px; font-size: 0.95rem; box-sizing: border-box; border: 1px solid #ccc; border-radius: 4px; resize: vertical; }
    button { margin-top: 28px; padding: 10px 28px; font-size: 1rem; background: #111; color: #fff; border: none; border-radius: 4px; cursor: pointer; }
    button:hover { background: #333; }
    #output { display: none; margin-top: 28px; }
    #output p { font-weight: 600; margin-bottom: 8px; }
    #result { background: #f4f4f4; min-height: 100px; }
    #copy-btn { margin-top: 8px; background: #4a6cf7; }`;

function buildExamSheet(title: string, sources: ExamSource[]): string {
  const spec = { title, questions: sources };
  const questions = spec.questions
    .map((question, index) => {
      const n = index + 1;
      const hint = question.diagram ? `    <div class="diagram-hint">${DIAGRAM_HINT}</div>\n` : '';
      return `  <div class="q">
    <div class="q-label">Q${n}. ${escapeHtml(question.title)}</div>
${hint}    <textarea id="q${n}" placeholder="답변을 입력하세요..."></textarea>
  </div>`;
    })
    .join('\n\n');

  const qIds = spec.questions.map((_, index) => `q${index + 1}`);

  return `${PAGE_HEAD(`시험: ${spec.title}`, EXAM_SHEET_STYLE)}
<body>
  <h1>시험: ${escapeHtml(spec.title)}</h1>
  <p class="meta">총 ${spec.questions.length}문항 — 모든 답변을 작성한 뒤 제출 버튼을 누르세요.</p>

${questions}

  <button onclick="collect()">제출</button>

${OUTPUT_BLOCK}

  <script>
    const qIds = ${toScriptJson(qIds)};
    ${answersHash.toString()}
${COLLECT_SCRIPT(`(function () {
        const answers = qIds.map(id => document.getElementById(id).value.trim());
        return { __skill: "ka-exam", ts: Date.now(), sum: answersHash(answers), answers: answers };
      })()`)}
  </script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- exam result

const EXAM_RESULT_STYLE = `    body { font-family: -apple-system, sans-serif; max-width: 780px; margin: 48px auto; padding: 0 24px; color: #111; }
    h1 { font-size: 1.3rem; }
    .score { font-size: 1.1rem; margin: 8px 0 40px; }
    .q { margin: 32px 0; border-top: 1px solid #e0e0e0; padding-top: 20px; }
    .verdict { font-size: 1rem; font-weight: 700; margin-bottom: 8px; }
    .verdict.pass   { color: #2a7a2a; }
    .verdict.partial { color: #c47c00; }
    .verdict.fail   { color: #c0392b; }
    .verdict.skip   { color: #888; }
    .user-ans { background: #f9f9f9; border-left: 3px solid #ccc; padding: 8px 12px; margin: 8px 0; font-size: 0.9rem; white-space: pre-wrap; }
    .reason { font-size: 0.9rem; color: #555; }
    .official { margin-top: 12px; }
    .official p { font-size: 0.85rem; color: #444; margin: 0 0 4px; font-weight: 600; }
    .official pre { background: #f4f8f4; border-left: 3px solid #7aa87a; padding: 10px 12px; margin: 0; font-size: 0.88rem; white-space: pre-wrap; font-family: inherit; }
    .unverified-note { font-size: 0.8rem; color: #888; margin-bottom: 4px; }
    .diagram-compare { margin-top: 12px; }
    .diagram-compare p { font-size: 0.9rem; color: #444; margin-bottom: 6px; font-weight: 600; }
    .diagram-compare pre { background: #f4f4f4; padding: 12px; font-size: 0.85rem; overflow-x: auto; border-radius: 4px; }`;

const EXAM_MARK: Record<ExamVerdict, string> = { pass: '✓', partial: '△', fail: '✗', skip: '스킵' };

// 해설로 옮긴 본문에 이미 들어 있는 다이어그램(fence 언어 없는 코드블록)을 `diagram`에서 뺀다.
// `diagram`은 explained 섹션 전체의 다이어그램을 담으므로, 본문 쪽 그림이 결과지에 두 번 그려진다.
function withoutDiagramsIn(diagram: string | undefined, explanation: string): string | undefined {
  if (!diagram) return diagram;
  const blocks = bareFenceBlocks(explanation.replace(/\r\n/g, '\n')).map((block) => block.trim());
  return blocks.reduce((rest, block) => (block ? rest.split(block).join('') : rest), diagram.replace(/\r\n/g, '\n'));
}

function buildExamResult(title: string, judged: ExamResultQuestion[], sources: ExamSource[], answers: string[]): string {
  if (!Array.isArray(judged) || judged.length === 0) fail('questions가 비어 있다.');
  const byTitle = new Map(sources.map((source) => [source.title, source]));
  const missing = judged.map((question) => question.title).filter((name) => !byTitle.has(stripMarker(name ?? '')));
  if (missing.length) fail(`knowledge 파일에서 찾지 못한 문항 제목:\n${missing.map((name) => `- ${name}`).join('\n')}\n\nexam-questions가 낸 title을 그대로 적는다.`);
  for (const [index, question] of judged.entries()) {
    if (!(question.verdict in EXAM_MARK)) fail(`문항 ${index + 1}의 verdict "${question.verdict}" — pass/partial/fail/skip 중 하나여야 한다.`);
  }
  const spec = {
    title,
    questions: judged.map((question) => {
      const source = byTitle.get(stripMarker(question.title))!;
      return {
        ...question,
        title: source.title,
        unverified: source.unverified,
        explanation: source.explanation,
        // explained 본문이 없는 문항만 OA를 보인다. 헤딩이 내용 출처를 따라가야 해서 둘 중 하나만 그린다.
        official: source.explanation ? '' : source.official,
        diagram: source.diagram,
      };
    }),
  };
  // 스킵 문항도 payload에는 `(스킵)` 원소로 들어 있으므로 개수는 언제나 같아야 한다. 어긋나면
  // 답변이 한 칸 밀려 엉뚱한 문항에 붙을 수 있으니, 틀린 짝을 그리느니 안 그린다.
  if (answers.length !== spec.questions.length) {
    fail(`문항 ${spec.questions.length}개인데 답변은 ${answers.length}개다 — 짝이 맞는 payload를 --answers로 넘긴다.`);
  }

  const count = (verdict: ExamVerdict) => spec.questions.filter((question) => question.verdict === verdict).length;
  const passed = count('pass');
  const partial = count('partial');
  const failed = count('fail');
  // 스킵은 채점하지 않으므로 분모에서 뺀다 (exam SKILL 「답변 자리에 답이 아닌 것이 들어온 경우」).
  const total = spec.questions.length - count('skip');

  const questions = spec.questions
    .map((question, index) => {
      const parts = [
        `    <div class="verdict ${question.verdict}">Q${index + 1}. ${escapeHtml(question.title)} &nbsp;${EXAM_MARK[question.verdict]}</div>`,
      ];
      if (question.unverified) parts.push(`    <div class="unverified-note">공식 출처 미확보 — 자체 지식 기반 채점</div>`);
      // 여기서의 "미응답"은 사용자가 정말 비워 낸 문항만 뜻한다. 스펙에서 빠뜨려 비는 경로는
      // 위 개수 검사가 막으므로, 이 자리에 그 둘이 섞이지 않는다.
      parts.push(`    <div class="user-ans">${escapeHtml(answers[index].trim() || '미응답')}</div>`);
      // 통과한 문항에는 이유를 달지 않는다. 스킵은 애초에 판정이 없다.
      if (question.verdict !== 'pass' && question.verdict !== 'skip' && question.reason) parts.push(`    <div class="reason">${question.reason}</div>`);
      // 해설은 판정과 무관하게 붙인다 — 통과한 답도 나란히 놓고 봐야 무엇을 다르게 말했는지 보인다.
      const explanation = question.explanation;
      if (explanation) {
        parts.push(`    <div class="official">
      <p>해설</p>
      <pre>${escapeHtml(explanation)}</pre>
    </div>`);
      } else if (question.official) {
        parts.push(`    <div class="official">
      <p>Official Answer</p>
      <pre>${escapeHtml(question.official.trim())}</pre>
    </div>`);
      }
      const diagram = explanation ? withoutDiagramsIn(question.diagram, explanation) : question.diagram;
      if (diagram?.trim()) {
        parts.push(`    <div class="diagram-compare">
      <p>본인이 그린 그림과 비교해보세요:</p>
      <pre>${escapeHtml(diagram.trim())}</pre>
    </div>`);
      }
      return `  <div class="q">\n${parts.join('\n')}\n  </div>`;
    })
    .join('\n\n');

  // 하단 안내는 완전히 통과하지 못한 문항(✗ 오답 + △ 부분) 수로 갈린다 — 부분 통과도 재출제 대상이다.
  const remaining = failed + partial;
  const nextRound =
    remaining === 0
      ? '<strong>모든 문항 통과. 시험 종료.</strong>'
      : remaining === 1
        ? '<strong>1문항 남았습니다.</strong>\n    Claude에게 <code>다음 라운드</code>라고 입력하면 채팅으로 진행합니다.'
        : `<strong>${remaining}문항이 남았습니다.</strong>\n    Claude에게 <code>다음 라운드</code>라고 입력하면 해당 문항만 다시 시험지로 출제합니다.`;

  return `${PAGE_HEAD(`결과: ${spec.title}`, EXAM_RESULT_STYLE)}
<body>
  <h1>결과: ${escapeHtml(spec.title)}</h1>
  <div class="score">
    점수: ${passed}/${total} &nbsp;|&nbsp; ✓ ${passed} &nbsp; △ ${partial} &nbsp; ✗ ${failed}
  </div>

${questions}

  <div style="margin-top:48px; padding:20px; background:#f9f9f9; border-radius:6px;">
    ${nextRound}
  </div>
</body>
</html>
`;
}

// ---------------------------------------------------------------- 진입점

// 시험지 파일명에 쓰는 슬러그. knowledge 상대 경로에서 확장자를 떼고 구분자를 하이픈으로 바꾼다.
function examSlug(target: string): string {
  const rel = target.split(path.sep).join('/').replace(/^.*?knowledge\//, '');
  return rel.replace(/\.md$/, '').replace(/\//g, '-');
}

const [subcommand, ...rest] = process.argv.slice(2);

function optionValue(name: string): string | undefined {
  const at = rest.indexOf(name);
  return at === -1 ? undefined : rest[at + 1];
}

// 이번 라운드 문항. --only면 stdin의 문항 제목 배열(JSON)만 그 순서로 낸다(다음 라운드).
// 시험지와 채점 재료가 같은 함수로 순서를 정해야 answers[i]와 짝이 어긋나지 않는다.
function examRound(knowledge: string): ExamSource[] {
  const sources = readExamSources(knowledge);
  if (!rest.includes('--only')) return sources;
  const titles = readSpec<string[]>();
  if (!Array.isArray(titles) || titles.length === 0) fail('--only에는 문항 제목 배열(JSON)을 stdin으로 넘긴다.');
  const byTitle = new Map(sources.map((source) => [source.title, source]));
  const missing = titles.filter((name) => !byTitle.has(stripMarker(name)));
  if (missing.length) fail(`knowledge 파일에서 찾지 못한 문항 제목:\n${missing.map((name) => `- ${name}`).join('\n')}`);
  const picked = titles.map((name) => byTitle.get(stripMarker(name))!);
  if (new Set(picked).size !== picked.length) fail('--only에 같은 문항 제목이 두 번 있다.');
  return picked;
}

switch (subcommand) {
  case 'digest-cards':
    process.stdout.write(buildDigestCards(readSpec<DigestSpec>()));
    break;
  case 'exam-sheet': {
    const knowledge = optionValue('--knowledge') ?? fail('usage: build-page.mts exam-sheet --knowledge <knowledge 파일> [--only < titles.json]');
    process.stdout.write(buildExamSheet(examTitleOf(knowledge), examRound(knowledge)));
    break;
  }
  case 'exam-questions': {
    if (!rest[0] || rest[0].startsWith('--')) fail('usage: build-page.mts exam-questions <knowledge 파일> [--only < titles.json]');
    // 채점 재료. 순서는 시험지와 같아 answers[i]와 짝이 맞는다.
    // answer는 OA, [UNVERIFIED]면 Additional·User Answer이고 둘 다 없으면 '' — 자체 지식으로 채점한다.
    const graded = examRound(rest[0]).map(({ title, unverified, official, fallback }) => ({
      title,
      unverified,
      answer: unverified ? fallback : official,
    }));
    console.log(JSON.stringify(graded, null, 2));
    break;
  }
  case 'exam-result': {
    const answersFile = optionValue('--answers');
    const knowledge = optionValue('--knowledge');
    if (!answersFile || !knowledge) fail('usage: build-page.mts exam-result --answers <회수 payload 경로> --knowledge <knowledge 파일> < spec.json');
    // 스펙(stdin)보다 payload·knowledge를 먼저 읽는다 — 경로가 틀렸으면 스펙을 기다리며 멈추기 전에 죽는다.
    const answers = readAnswers(answersFile);
    const sources = readExamSources(knowledge);
    process.stdout.write(buildExamResult(examTitleOf(knowledge), readSpec<ExamResultSpec>().questions, sources, answers));
    break;
  }
  case 'exam-slug':
    if (!rest[0]) fail('usage: build-page.mts exam-slug <knowledge 파일 경로>');
    console.log(examSlug(rest[0]));
    break;
  default:
    fail(`모르는 서브커맨드: ${subcommand ?? '(없음)'}\n\n사용법은 이 파일 상단 주석에 있다.`);
}
