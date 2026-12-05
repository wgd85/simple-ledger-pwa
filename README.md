# 💸 돈톡

**라이브:** https://dontok.vercel.app

돈톡은 한 줄만 말하면 끝나는 AI 가계부입니다. 총 잔고·이번 달 지출·오늘 쓸 수 있는 돈, 세 가지만 한 화면에 보여줍니다.
키도 서버도 없이 무료로 100% 동작하고, 나중에 Gemini / Supabase / Firebase 를 붙일 수 있는 어댑터를 갖췄습니다.

- **PWA**: 홈 화면에 설치하면 앱처럼 실행 (오프라인 셸 캐시 포함)
- **하이브리드 앱**: Capacitor 설정 포함 (`capacitor.config.ts`)
- **2개 뷰**: ① 대시보드 + AI 대화창 ② 상세 내역 · 내보내기 모달
- **여러 건 한 번에**: "점심 9,000원, 마트 32,000원 썼고 월급 100만 원 들어왔어"나 카드·은행 알림 여러 줄을 붙여넣으면 건별로 나눠 기록
- **말로 고치기·묻기**: "방금 치과 21,700원이 아니라 27,100원이야" 수정, "마지막 내역 취소해 줘" 삭제, "이번 달 커피에 얼마 썼어?" 질의
- **HUD 모드**: 헤더의 `HUD` 버튼으로 스마트 글래스용 고대비 화면(총 잔고·오늘 쓸 수 있는 돈·큰 마이크)으로 즉시 전환

![대시보드](docs/screenshots/dashboard-1280.png)

<p align="center">
  <img src="docs/screenshots/dashboard-375.png" width="44%" alt="모바일 대시보드" />
  <img src="docs/screenshots/export-1280.png" width="52%" alt="내보내기 모달" />
</p>

---

## 무엇을 하나요

### 뷰 1 — 대시보드 & 대화창 (한 화면)

| 지표 | 내용 |
| --- | --- |
| ① 총 잔고 | 은행·현금 계좌 잔고 합계 + 통장별 요약 |
| ② 이번 달 카드·현금 지출 | 이번 달 지출 누적 + 지난달 같은 기간 대비 |
| ③ 오늘 쓸 수 있는 돈 | 잔고 − 이번 달 카드 사용 − 남은 고정지출 − 안전 버퍼 |

가운데에는 AI가 1~2줄로 브리핑하고, 데이터 패턴에 맞춰 **질문 하나만** 합니다.
(예: "오늘 관리비 120,000원 나가는 날인데 아직 기록이 없어요. 결제됐나요?")

아래 입력 바에서 한 줄로 말하면 됩니다.

```
치과에서 21,700원 썼어
오늘 월급 100만 원 들어왔어
국민은행에서 카카오뱅크로 30만 원 이체했어
오늘 점심 9,000원, 마트 32,000원 썼고 월급 100만 원 들어왔어   ← 3건으로 나눠 기록
방금 치과 21,700원이 아니라 27,100원이야                        ← 직전 기록 수정
마지막 내역 취소해 줘                                            ← 직전 기록 삭제
이번 달 커피에 얼마 썼어?                                        ← 지출 질의
```

카드·은행 알림 문자를 여러 줄 그대로 붙여넣어도 됩니다. 날짜·승인·입금 표기를 읽고, 알림 속 `잔액`은 거래로 세지 않습니다.

```
[국민카드] 12/05 09:12 스타벅스 5,600원 승인
[카카오뱅크] 12/05 09:00 급여 3,200,000원 입금
```

- 큰 마이크 버튼: Web Speech API(SpeechRecognition) 음성 입력 — 미지원 브라우저(iOS 사파리 등)는 자동 안내 후 텍스트 입력으로 폴백
- 스피커 버튼 / 우측 상단 토글: TTS 음성 브리핑 (ko-KR)
- 헤더 `HUD` 버튼: 스마트 글래스용 고대비 미니멀 모드로 전환 (다시 누르면 복귀)
- 375px 모바일, 초소형(스마트 글래스) 뷰포트까지 고대비·저밀도로 반응

### 뷰 2 — 상세 내역 · 내보내기

- 기간 필터: 이번 달 / 지난 달 / 전체 / 직접 지정(날짜 입력)
- 원클릭 **CSV(UTF-8 BOM)** · **Excel(.xlsx)** 다운로드 (서버·라이브러리 불필요)
- 상세 테이블(스크롤, 헤더 고정)과 초기화(샘플 복원 / 전체 비우기)

---

## AI 분류 (어댑터 구조)

`lib/ai-parser.ts` 하나가 인터페이스입니다.

```ts
interface AiParser {
  name: string;
  parse(text: string, ctx: { now: Date; state: LedgerState }): Promise<ParseResult>;
}
```

| 엔진 | 조건 | 동작 |
| --- | --- | --- |
| `local-ko-rules` (기본) | 항상 | 무료·무키·오프라인. 한국어 금액/날짜/수입·지출·이체/상점·카테고리·계좌를 규칙으로 파싱 |
| `gemini` | `VITE_GEMINI_API_KEY` 설정 시 | Gemini가 JSON으로 분류, 실패하면 규칙 파서로 자동 폴백 |

지원하는 금액 표기: `21,700원`, `100만 원`, `3만5천원`, `2.5만`, `1억 2천만원`, `만오천원`, `삼만원`, `15,000`

지원하는 날짜: `오늘`, `어제`, `그저께`, `3일 전`, `12월 3일`, `지난달 5일`, `12/3`

여러 건·수정·삭제·질의는 `lib/ledger-commands.ts`가 규칙 기반으로 먼저 해석합니다.
Gemini를 붙여도 이 명령 계층과 다중 파싱은 무료·오프라인 규칙으로 동작합니다.

## 데이터 저장 (어댑터 구조)

`lib/storage-adapter.ts` — 모든 어댑터가 같은 `LedgerState`를 주고받습니다.

| 어댑터 | 설정 | 비고 |
| --- | --- | --- |
| LocalStorage (기본) | 없음 | 키·계정·서버 불필요, 사파리 프라이빗 모드에서도 안전하게 폴백 |
| 오프라인 큐 | 항상 | 원격 저장 실패 시 최신 상태를 붙잡아 두고, 연결이 돌아오면 자동 재시도 |
| Supabase | `VITE_STORAGE_BACKEND=supabase` + URL/anon key | REST만 사용(SDK 불필요). `supabase/schema.sql` 적용 |
| Firebase | `VITE_STORAGE_BACKEND=firebase` + 키 3종, `npm i firebase` | 골격 제공. `firebase/firestore.rules` 적용 |

---

## 시작하기

```bash
npm install
npm run dev      # http://127.0.0.1:5173
npm test         # 단위 테스트 74개 (파서·다중 파싱·명령·계산·저장 큐·내보내기)
npm run build    # 타입체크 + 프로덕션 빌드 (dist/)
```

## 배포

Vercel에 그대로 올리면 됩니다 (`vercel.json`에 Vite 프리셋·헤더 설정 포함).

```bash
vercel --prod
```

## 하이브리드 앱 (선택)

```bash
npm run build
npm run cap:android   # android/ 생성 → Android Studio
npm run cap:ios       # ios/ 생성 → Xcode (macOS)
```

## 구조

```
lib/
  ai-parser.ts        한국어 한 줄·여러 건 파서 + Gemini 어댑터
  ledger-commands.ts  수정·삭제·질의 해석 (명령 계층)
  insights.ts         브리핑·패턴 질문 생성
  finance.ts          잔고/지출/가용 금액 계산, 기간 필터
  hud.ts              HUD 모드 표시값
  storage-adapter.ts  LocalStorage / Supabase / Firebase + 오프라인 저장 큐
  seed.ts             최근 45일 샘플 데이터(결정적 생성)
  model.ts            데이터 모델·기본 계좌·고정지출
  csv.ts, xlsx.ts     내보내기 (XLSX는 fflate로 직접 조립)
src/
  App.tsx, components/ (HudView 포함), hooks/useSpeech.ts, styles.css
public/
  manifest.json, sw.js, icons/
firebase/firestore.rules, supabase/schema.sql
```

## 제약

- 무료 플랜만 사용합니다. 유료 API·DB·플랜 의존 없음.
- 금액은 원(KRW) 단위 정수로 다룹니다.
- 카드 지출은 잔고에서 바로 빠지지 않고 "이번 달 카드 사용액"으로 잡혀 '쓸 수 있는 돈'에서 차감됩니다.
