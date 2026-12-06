# Digest: OFF

`OFF` 입력부터 OFF 2단계 끝까지 따른다. 시작할 때 [production-guide.md](../../../meta/conventions/production-guide.md)를 읽는다.

## OFF 1단계: 질문 확정·저장

### 1. 후보 취합

`npm run --silent digest -- selections <slug>`가 출력하는 회차별 선택에서 `save`로 표시된 문장을 모두 모은다.
실패하면(선택을 안 받은 회차) stderr의 안내대로 사용자에게 그 회차 선택을 받은 뒤 다시 실행한다.
문장마다 함께 나오는 회차 `url`이 그 문장으로 만든 Official Answer의 Reference다.

**해설** 문장은 어느 질문의 해설에 녹일지 정해 묶어두고, OFF 2단계 explained 생성 때 그 질문의 해설에 녹인다.

해설 과정에서 도출된 통찰(왜 이런 설계인가, 기존 방식과의 차이, 실무적 의미 등)도 질문 후보로 함께 검토한다.
통찰에 대응하는 영어 원문을 Official Answer로, 통찰 자체는 OFF 2단계에서 생성하는 explained/ 섹션에 보충으로 기록한다.

### 2. 파일마다 어떻게 할지 정하기

ON에서 겹침 목록에 오른 파일마다 아래 셋 중 하나로 정해 확인받는다.

| 어떻게 | 언제 | 무엇을 하는가 |
|---|---|---|
| 통째로 다시 쓰기 | 문서가 개정돼서 기존 내용 대부분이 지금과 다름 | 파일을 지우고 이번 재료로 새로 쓴다 |
| 일부만 교체하기 | 일부 질문만 낡음 | 낡은 Q&A만 지우고 나머지는 둔다 |
| 그대로 두기 | 이번 문서가 그 부분을 다루지 않음 | 손대지 않는다 |

- **파일 나눔을 이번 문서에 맞춘다.** 기존 파일명·폴더가 이번 문서의 짜임새와 안 맞으면 쪼개거나 합치거나 옮긴다. 옮기거나 이름을 바꿀 때는 [원본 이동 시 미러 동반 이동](../../../meta/conventions/directory-roles.md#원본-이동-시-미러-동반-이동)대로 짝 파일도 옮긴다.
- **짝 파일도 같이 지운다**: knowledge 질문·파일을 지우면 `explained/`·`assets/`의 같은 자리도 지운다.
- 범위 밖 파일을 건드릴 일이 생기면 사용자에게 알리고 범위에 넣을지 확인받는다.

### 3. 정본 판단

**겹침을 찾으면 정본 하나로 몰고 나머지는 참조한다.** 같은 개념이 여러 파일(형제 레포 docs 포함)에 흩어져 있으면 한 곳으로 통합하고 다른 쪽은 그 질문을 참조하게 바꾼다.

- **개념 vs 그 구현(API)**이 겹치면 항상 **개념 쪽에 통합**하고 API 쪽은 참조한다.
- 통합할 때 다른 파일에만 있던 측면(정본에 없던 각도·예시)도 함께 흡수한다.
- **참조 형식**: 답변 본문에서는 대상 파일의 해당 질문을 `[상대경로](상대경로)의 「질문 제목」`으로 가리킨다. Questions 목차에서는 [꼬리 질문이 다른 md에 있을 때](../../../meta/conventions/document-structure.md#꼬리-질문이-다른-md에-있을-때)를 따른다.
- 참조할 건덕지조차 부족하면 **한쪽으로 완전히 통일**한다.

### 4. 재료를 기존 Q&A에 붙일지 판정

새 질문을 만들기 전에, 재료가 기존 Q&A를 채우거나 보강할 수 있는지 본다. 맞닿는 기존 질문은 두 곳에서 찾는다.

- **저장** 중 `selections`의 `note`에 기존 `knowledge/<경로>.md`가 적힌 재료가 가리키는 질문
- knowledge/ 전체에서 이번 내용과 맞닿는 미완성 질문. `[UNVERIFIED]` 질문, 그리고 Official Answer 없이 User/Additional Answer만 있는 질문. 마커 정의는 [document-structure.md](../../../meta/conventions/document-structure.md)의 "미완성 질문 처리" 참고

| 맞닿은 질문 | 재료 | 처리 |
|---|---|---|
| OA 없음(미완성) | 공식 출처 원문 | OA를 채우고 마커를 제거한다. 기존 Additional Answer는 삭제한다. 기존 User Answer는 새 OA가 덮는 만큼 지운다 |
| OA 없음(미완성) | AI 추정 답변뿐 | Additional Answer로 보강하고 마커는 유지한다 |
| OA 있음 | 같은 개념을 다른 표현·각도로 설명한 다른 출처의 공식 원문 | 기존 OA에 단락으로 이어 붙인다 |
| OA 있음 | 구체적 예시·안티패턴 등 비공식 보충 | OFF 2단계 explained 생성 때 그 질문의 explained 섹션에 반영한다 |
| 없음 | (없음) | 5에서 새 Q&A로 제안한다. Official Answer가 비어 있으면 `[UNVERIFIED]`를 붙인다 |

어떻게 채울지는 5의 질문 제안 때 함께 확인받는다.

### 5. 질문 제안

취합한 재료로 질문을 제안한다. 사용자가 제공한 내용의 범위 내에서만 Q&A를 작성한다.

질문 초안(질문 문장·요지·제안 이유·핵심/**선택** 나눔)은 Claude 토큰을 줄이려고 Gemini가 [question-proposal.md](question-proposal.md) 규칙대로 작성한다. 메인은 Gemini가 모르는 맥락을 넘기고, 결과를 거른 뒤 제안한다.

1. **초안 받기**: Gemini 답을 최대 400초 기다리니 셸 도구 timeout을 600000으로 준다.

   ```bash
   npm run --silent digest -- draft <slug> [--include r<회차>:<번호>,...] [--exclude r<회차>:<번호>,...] <<'MEMO'
   위 1절에서 질문 후보로 정한 통찰(없으면 비운다)
   MEMO
   ```

   - `--exclude`: 위 4절에서 기존 질문에 채우기로 한 문장. 새 질문이 되지 않게 재료에서 뺀다
   - `--include`: 통찰의 원문인데 순회 중 저장이 아니었던 문장
   - 실패하면 stderr의 `[Gemini 실패]` 줄대로 한다
2. **거르기**: 질문과 원문을 맞대면 바로 보이는 위반(question-proposal.md "작성 원칙"의 답 키워드 노출, 리스트 암기, 코드 인라인)만 보고, 걸린 질문은 빼거나 질문 문장을 고친다.
3. **제안 파일 만들기**: 거른 결과를 `proposal`에 넘기고, stderr가 알리는 후속 처리를 한다.

   ```bash
   npm run --silent digest -- proposal <slug> <<'FIX'
   { "drop": ["q3"], "edit": { "q5": { "question": "고친 질문 문장" } } }
   FIX
   ```

4. **채팅**: 제안 내용은 파일에 두고, 채팅에는 경로와 사용자가 판단할 것(거르며 바꾼 질문, ⚠ 질문, 4절에서 기존 질문에 채울 문장)과 승인 질문만 남긴다.

반려된 질문만 다시 낼 때는 승인한 질문이 바뀌지 않게 Gemini를 다시 호출하지 않는다. 메인이 그 질문만 담은 초안(`{ "questions": [...] }`, 칸은 `scripts/digest-draft.schema.json`)을 `proposal`에 넘긴다.

승인을 받을 때 이번에 만들거나 질문을 보충할 파일마다(`.sub.md` 제외) frontmatter `priority`도 묻는다. 값이 이미 있으면 유지할지 함께 묻는다. 값의 뜻은 [content-format.md](../../../meta/conventions/content-format.md)의 `priority`. 답한 값은 저장할 때 그대로 적는다.

사용자가 승인하면 6을 실행한다. 거부하면 버린다.

**승인받지 못한 질문의 꼬리질문은 함께 뺀다.** 사용자가 톱레벨 질문을 승인하지 않으면 그 아래 꼬리질문도 같은 처분으로 묶는다. 사용자가 꼬리질문을 따로 언급하지 않았다는 이유로, 또는 "나머지는 전부 승인" 같은 포괄 승인에 묶인다는 이유로 승인으로 취급하지 않는다. 어느 꼬리가 함께 빠졌는지 보고만 하고 끝낸다.

### 6. 승인 시 저장

**Official Answer는 순회 페이지에 verbatim으로 실어둔 원문을 그대로 옮긴다.** 인용해둔 것과 다른 문장이 필요하면 OA가 아니라 해설이므로 explained로 보낸다.

**저장한 OA를 Reference 원문과 대조한다.** 대상은 이번 세션에 OA를 추가·수정한 Q&A 전부다(파일의 `source` 값과 상관없다).
- Reference URL마다 `npm run --silent digest -- page <URL>`로 원문을 받고, OA를 `npm run --silent digest -- has <URL> --md`에 heredoc stdin으로 넘긴다.
- 받은 어느 원문에서도 X인 문장은 "원문 불일치"로 경고 보고한다. 그 Q&A에 `page`가 실패한 Reference가 있으면 "원문 불일치" 대신 "검증불가"로 보고한다. 고칠지는 사용자가 정하고, 정한 대로 고친다.

저장이 끝나면 커밋하지 않고 사용자 개입 없이 아래 2단계로 이어간다. 커밋은 explained까지 작성한 뒤 2단계 "커밋"에서 한다. 린터가 knowledge와 대응 explained를 짝으로 보기 때문이다.

---

## OFF 2단계: 산출물 생성

1. 이번 세션에서 변경한 knowledge 파일 목록과 요약(새 질문 N건, 보충 N건)을 보고한다
2. **explained 생성**: 메인이 `explained/<rel>.md`를 쓴다.

   **재료:**
   - 확정된 질문 목록 (OA 원문 포함)
   - 질문별 사용자 오해·막힌 지점·재설명: `npm run --silent digest -- read <slug>`로 질문 로그를 읽어, 세션 맥락 표현 없이 **사실만** 반영
   - 질문 로그 중 확정 질문과 짝이 안 되는 줄은 이 순서로 처리한다: 이번에 손대지 않은 기존 질문을 가리키면 그 explained 섹션에 **덧붙이기만** 하고, 그것도 아니면 가장 가까운 확정 질문의 해설에 붙인다. 어디에도 붙일 곳이 없으면 쓰기 전에 사용자에게 목록으로 알려, 사용자가 선택한 질문에 붙이거나 버린다
   - 통째로 교체할 섹션: OFF 1단계에서 OA를 채우거나 보충한 질문, 다시 쓰거나 교체한 질문
   - 1단계 "1. 후보 취합"에서 묶어둔 **해설** 문장(원문 인용·한글 의역)과 통찰
   - 1단계 "4. 재료를 기존 Q&A에 붙일지 판정"에서 explained로 보낸 비공식 보충
   - 데모·이미지 자산 경로 (있으면): `assets/<rel>/`에서 explained 본문으로 상대 경로 링크
   - 사용자가 준 공식문서 다이어그램 이미지 URL (있으면): `npm run --silent digest -- image <URL>`이 tmp에 받은 파일을 Read로 열어 텍스트 다이어그램(코드블록)으로 옮기고, 섹션 하단에 `원본 다이어그램: [URL]`을 남긴다
   - 적용 규칙: [explanation-guide.md](../../../meta/conventions/explanation-guide.md), 섹션 골격은 [explained/ 파일 구조](../../../meta/conventions/document-structure.md#explained-파일-구조)

   **작성법:** 교체할 섹션만 교체하고, 덧붙이기로 한 내용은 기존 섹션 본문에 녹여 붙이며(`## 오해 교정` 같은 별도 섹션을 만들지 않는다), 나머지 섹션은 보존한다. 출처·작성 시점은 경로·H1·git 이력으로 알 수 있으니 frontmatter 등 메타데이터를 박지 않는다.

   **본문의 원문 인용·의역·영단어 해설은 루프 카드로 채운다.**
   - 블록이 놓일 자리에 그 문장의 `selections` 출력 `card` 값 한 줄만 적는다
   - 다 적은 뒤 `npm run --silent digest -- fill <slug> <explained 파일>`을 돌려 자리를 채운다
   - 직접 작성하는 것은 도입·종합, 순서를 바꾼 블록 사이의 연결 한 줄, 질문에 맞춘 보충(코드 예시·다이어그램·카드가 짚지 못한 점)이다
3. **explained 표현 검사**: 2에서 쓴 파일에 아래 둘을 돌려, 걸린 줄 중 2에서 쓰거나 교체한 섹션 안의 줄만 고친다.
   - `node ~/WebstormProjects/main/ai-contexts/plugins/ac/skills/write-doc/scripts/score.mjs <파일>`
   - `node ~/.ai-contexts/check-wording.mjs --report <파일>`
   - score.mjs의 "습니다체 휴리스틱" 항목은 고치지 않는다. explained는 "~다"체로 작성한다.
   - `>` 블록쿼트로 인용된 영어 원문은 손대지 않는다 ([본문](../../../meta/conventions/explanation-guide.md#본문)의 원문 인용).
4. **커밋**: knowledge와 explained를 함께 커밋한다. 지운 게 있으면 knowledge 삭제와 짝 파일(`explained/`·`assets/`) 삭제만 담은 커밋을 먼저 쌓고, 그 위에 새로 쓴 커밋을 올린다.
5. **백로그 정리**: ON에서 알린 겹침 목록에 백로그 항목이 있었으면, 이번에 다 소화된 항목을 지울지 사용자에게 묻는다(백로그는 별도 레포).
6. **학습가치 판단 회고**: `selections`에서 `ai`가 `drop`·`explain`인데 `verdict`가 `save`인 문장, 또는 `ai`가 `save`인데 `verdict`가 `drop`인 문장이 있으면 `/pre-exit`를 제안한다(메뉴의 digest 보강).
