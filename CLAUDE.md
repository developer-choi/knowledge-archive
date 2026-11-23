# Knowledge Archive

## 디렉터리 구조

```
knowledge/
explained/
reference/
tips/
archives/
assets/
```

`explained/`·`assets/`는 `knowledge/` 경로를 미러링하는 파생물이다.

어느 스킬이 어떤 파일을 read/write하는지는 [`meta/conventions/lifecycle.md`](meta/conventions/lifecycle.md) 참고.

## 폴더 규칙

### 대주제 (이 콘텐츠가 KA에 속하는가)

콘텐츠 추가 전 AC `plugins/ac/contexts/placement.md`(글로벌 분업 정책)를 본다. KA로 갈지, MP(예제 코드)·AC(공통 원칙)로 갈지 먼저 판단한다.

### 소주제 (KA 안에서 어디로)

- **역할 디렉토리** (knowledge/ vs reference/ vs explained/) — [`meta/conventions/directory-roles.md`](meta/conventions/directory-roles.md)
- **도메인 폴더·파일명·검색** — [`meta/conventions/file-placement.md`](meta/conventions/file-placement.md)

## explained 문서 보충

사용자가 세션 중 explained 문서에 있는 내용을 이해 못 해 질문하면, 답한 뒤 이해했다는 신호(ㅇㅇ·다음·아하·고마워 등)가 오면 다음 주제로 넘어가기 전에 그 자리에서 explained 보충 여부를 묻는다. 승인하면 관련 섹션에 [explained/ 파일 구조](meta/conventions/document-structure.md#explained-파일-구조)대로 보충한다.

## 약어
- OA = Official Answer
