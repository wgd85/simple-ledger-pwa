# 💸 돈톡

**라이브:** https://dontok.vercel.app

돈톡은 한 줄만 말하면 끝나는 AI 가계부입니다. 총 잔고·이번 달 지출·오늘 쓸 수 있는 돈, 세 가지만 한 화면에 보여줍니다.
계정 없이도 이 기기에 바로 저장되고, 로그인하면 시놀로지 Supabase에 장부가 보관됩니다. AI·광고·저장은 모두 무료 범위의 어댑터로 붙습니다.

- **PWA**: 홈 화면에 설치하면 앱처럼 실행 (오프라인 셸 캐시 포함)
- **하이브리드 앱**: Capacitor 설정 포함 (`capacitor.config.ts`)
- **2개 뷰**: ① 대시보드 + AI 대화창 ② 상세 내역 · 내보내기 모달
- **여러 건 한 번에**: "점심 9,000원, 마트 32,000원 썼고 월급 100만 원 들어왔어"나 카드·은행 알림 여러 줄을 붙여넣으면 건별로 나눠 기록
- **말로 고치기·묻기**: "방금 치과 21,700원이 아니라 27,100원이야" 수정, "마지막 내역 취소해 줘" 삭제, "이번 달 커피에 얼마 썼어?" 질의
- **14개 계정·통계청·세무 분류**: 모든 기록에 `flow_type`·`account_code`·`kosis_code`·`payment_method`·`owner_type`·`tax_tag`·`confidence`를 저장. `INVEST`(저축·투자)와 `TRANSFER`(내부이체)는 지출 합계에서 제외
- **계정 · 서버 저장**: 이메일/비밀번호로 가입·로그인(서버 세션 쿠키)하면 장부가 서버에 자동 저장. 로그인 전 기록도 그대로 살아 있음
- **운영자 초기 설정**: `meta@brgr.app`의 첫 비밀번호를 앱 첫 화면에서 직접 설정(설정 전에는 일반 가입 잠금)
- **광고 슬롯**: AdSense/AdFit 실제 단위가 설정된 경우에만 표시 — 없으면 빈 자리도 남기지 않음
- **약관**: 개인정보처리방침·이용약관·문의 안내 모달
- **HUD 모드**: 헤더의 `HUD` 버튼으로 스마트 글래스용 고대비 화면(총 잔고·오늘 쓸 수 있는 돈·큰 마이크)으로 즉시 전환

![대시보드](docs/screenshots/dashboard-1280.png)

<p align="center">
  <img src="docs/screenshots/dashboard-375.png" width="30%" alt="모바일 대시보드" />
  <img src="docs/screenshots/multi-parse-375.png" width="30%" alt="모바일 복합 문장 3건 분류" />
  <img src="docs/screenshots/export-375.png" width="30%" alt="모바일 이메일 백업·분류 태그·약관" />
</p>

<p align="center">
  <img src="docs/screenshots/multi-parse-1280.png" width="48%" alt="PC 복합 문장 3건 분류" />
  <img src="docs/screenshots/export-1280.png" width="48%" alt="PC 상세·내보내기 모달" />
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

- 상단 **계정 · 서버 저장** — 로그인 / 회원가입 / 비밀번호 변경 / 로그아웃, 로그인 뒤 자동 저장
- **장부 관리** — 계좌 초기 잔액 수정, 고정지출 추가·삭제
- 기간 필터: 이번 달 / 지난 달 / 전체 / 직접 지정(날짜 입력)
- 원클릭 **CSV(UTF-8 BOM)** · **Excel(.xlsx)** 다운로드 (서버·라이브러리 불필요)
- 분류 컬럼: 분류(14계정) · 통계(통계청) · 세무 태그, 확신도 0.75 미만은 `확인` 배지
- 하단 **개인정보처리방침 · 이용약관 · 문의** 링크
- 상세 테이블(스크롤, 헤더 고정)과 초기화(샘플 복원 / 전체 비우기)

### 저장 위치 — 정체성별 분리

게스트 체험과 사용자 계정은 저장 칸부터 다릅니다. 로그아웃한 화면이나 다른 계정에 앞사람의 장부가 보이지 않습니다.

| 화면 | 이 기기 저장 키 | 서버 |
| --- | --- | --- |
| 비로그인(게스트 체험) | `simple-ledger-v1:guest` | 쓰지 않음 |
| 로그인 사용자 | `simple-ledger-v1:user:{userId}` | `__dontok_ledger_{userId}__` (기준) |

- 로그인하면 그 계정의 서버 장부를 먼저 받아 화면에 올립니다. 서버에 장부가 없으면 빈 장부로 시작하고, 게스트·다른 사용자 기록은 가져오지 않습니다.
- 이 기기 사본에 직접 넣은 기록이 있고 서버보다 최신이면(오프라인에서 남긴 기록) 그 사본을 서버에 올립니다. 빈 사본은 서버 장부를 덮지 않습니다.
- 로그아웃하면 대기 중인 마지막 변경을 그 계정으로 보낸 뒤 메모리·화면을 비우고 게스트 칸으로 돌아갑니다.
- 2026-12-09 이전의 단일 키 `simple-ledger-v1`은 읽지도 쓰지도 않습니다(기존 값은 지우지 않고 그대로 보존).

---

## 14계정 · 통계청 · 세무 분류

`lib/taxonomy.ts`가 단일 기준입니다. 화면 라벨·내보내기 컬럼·LLM 프롬프트가 모두 이 표를 따른다.

| 흐름 | 계정 코드 |
| --- | --- |
| INCOME | `INC_WORK_BIZ` `INC_DIVIDEND_INT` `INC_OTHER` |
| EXPENSE | `EXP_GROCERY` `EXP_DINING_CAFE` `EXP_HOUSING_COMM` `EXP_LIVING_SHOP` `EXP_TRANSPORT` `EXP_HEALTH_INS` `EXP_CULTURE_EDU_TRIP` `EXP_TAX_GIFT_INT` |
| INVEST | `INV_SAVING` `INV_STOCK_ETF` |
| TRANSFER | `TRF_INTERNAL` |

`kosis_code`는 통계청 가계동향조사 12대 소비지출(`C01`~`C12`)과 비소비·소득 코드(`NC_TAX`, `NC_PENSION_INS`, `NC_INTEREST`, `NC_TRANSFER`, `INC_CURRENT`, `INC_NON_CURRENT`, `NON_CONSUMPTION`)로 매핑합니다.
세무 태그는 전통시장·대중교통·의료비·보장성보험·교육비·도서공연·기부금·가족증여·연금저축·해외주식·사업경비 등 14종입니다.

예시:

```
오늘 삼성시장에서 장보고 4만2천원 체크카드로 긁었고, 엄마 계좌로 용돈 20만원 이체했어. 그리고 어제 ETF 배당 8만5천원 들어왔어.
→ 3건
  ① EXP_GROCERY / C01 / DEBIT_CARD / TAX_DEDUCT_TRADITIONAL_MARKET
  ② EXP_TAX_GIFT_INT / NC_TRANSFER / BANK_TRANSFER / TAX_GIFT_FAMILY
  ③ INC_DIVIDEND_INT / INC_CURRENT / BANK_TRANSFER / TAX_DIVIDEND_INTEREST
```

기존 localStorage 기록은 불러올 때 `lib/storage-adapter.ts`의 `normalizeTx`가 분류 필드를 채워 무중단으로 옮깁니다(버전 2).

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
| `gemini` | `VITE_GEMINI_API_KEY` 설정 시 | 마스터가 준 **DonTok 시스템 프롬프트**(`lib/dontok-prompt.ts`, `기준일` 주입)로 JSON 분류, 실패하면 규칙 파서로 자동 폴백 |

지원하는 금액 표기: `21,700원`, `100만 원`, `3만5천원`, `2.5만`, `1억 2천만원`, `만오천원`, `삼만원`, `15,000`

지원하는 날짜: `오늘`, `어제`, `그저께`, `3일 전`, `12월 3일`, `지난달 5일`, `12/3`,
`지난달`·`지난달 초`·`지난달 말`, `이번 달 5일`, `월초`, `지난주 금요일`·`저번 주 수요일`·`지난 금요일`·`이번 주 수요일`·`지난주에`

오늘 날짜가 아닌 기록은 답변에 `11월 5일에`처럼 날짜를 함께 말해, 잘못 잡힌 날짜를 바로 알아챌 수 있게 합니다.
`지난달 말`은 지난달 마지막 날, `지난달`처럼 날을 말하지 않으면 지난달 같은 날(그 달에 없으면 마지막 날)로 기록합니다.

여러 건·수정·삭제·질의는 `lib/ledger-commands.ts`가 규칙 기반으로 먼저 해석합니다.
Gemini를 붙여도 이 명령 계층과 다중 파싱은 무료·오프라인 규칙으로 동작합니다.

`POST /api/ai-parse`(Vercel Edge → OmniRoute `combo/laya-auto`)는 게이트웨이 응답이 8.5초를 넘으면 스스로 끊고
`{ok:false, error:'AI_TIMEOUT'}`을 HTTP 200으로 돌려줍니다. 화면 쪽 타임아웃(9초)보다 짧게 끊어 서버가 헛일하지 않게 하고,
콘솔·네트워크 탭에 502를 남기지 않으면서 규칙 엔진 결과로 깔끔하게 폴백합니다. 실측 지연은 1.7~9.3초 사이에 몰려 있습니다.

답변 문장의 조사는 `lib/josa.ts`가 받침을 보고 고릅니다("생활·쇼핑**으로**", "외식·카페**로**").
`용돈 5만원 받았어`처럼 받은 돈은 수입으로, `카드값 52만원`은 통장 → 카드 방향 이체로 기록합니다.

계좌 표기는 `lib/account-aliases.ts` 한 곳에서 관리합니다(잔고 명령과 거래 파서가 같은 표를 씀).
'국민카드'가 '국민'으로 잘리지 않게 긴 표기를 먼저 고르고, 잔고로 만들어 둔 `토스뱅크`·`농협` 같은 계좌도 거래 기록에서 그대로 알아봅니다.
이체·결제 문장에서 장부에 없는 은행·카드 이름을 콕 집으면 그 계좌를 새로 만들어 쓴 뒤 "농협은행 계좌도 새로 추가했어요"라고 알려 줍니다(`카드값`은 기존 통장 → 카드 이체 규칙을 지킴).

기간별 내역은 목록으로 바로 답합니다: `오늘 뭐 썼어?`·`이번 주 뭐 샀어`·`지난달 뭐 썼어?`·`오늘 쓴 거 보여줘` → 그 기간의 건별 내역과 합계(규칙 엔진, AI 왕복 없음),
`이번 달 뭐에 제일 많이 썼어?` → 가장 큰 분류 하나. `오늘 내역 뭐야`처럼 기간을 붙인 목록 요청도 그 기간만 보여 줍니다.

## 계정 · 서버 저장 (돈톡 API)

Vercel 서버리스 함수 두 개가 계정과 장부를 맡습니다.

- `GET/POST /api/auth` — 세션 확인, 운영자 초기 설정(`setup`), `login`, `register`, `change_password`, `logout`. `meta@brgr.app`의 비밀번호가 없으면 응답의 `setupRequired: true`.
- `GET/PUT /api/ledger` — 로그인 사용자의 장부 JSON 한 벌 읽기/저장(1.5MB 한도).

구현 원칙

- 비밀번호는 `crypto.scryptSync` + 랜덤 salt 해시로만 저장하고, 응답·로그에 원문을 남기지 않습니다.
- 세션은 HMAC-SHA256 서명 토큰을 `HttpOnly; Secure; SameSite=Lax; Path=/` 쿠키(30일)로 씁니다. 브라우저 저장소에 토큰을 두지 않습니다.
- 저장소는 시놀로지 Supabase `vroker_status`의 특수 행 두 종류뿐입니다 — `__dontok_users__`, `__dontok_ledger_{userId}__`. vroker 허브의 다른 행·테이블은 읽지도 쓰지도 않습니다.
- 운영자 설정 전에는 일반 회원가입을 403으로 막습니다.
- 로그인하면 서버 장부를 먼저 읽고, 없으면 45일 샘플 대신 **빈 실사용 장부**로 시작합니다(로그인 전 직접 입력한 비샘플 기록은 보존). 이후 기록은 1.2초 디바운스로 자동 저장합니다.
- 서버에 닿지 않아도 이 기기 저장은 계속되고, 연결이 돌아오면 다시 맞춥니다.

Vercel 환경변수(Production·Preview): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DONTOK_AUTH_SECRET`(임의의 긴 문자열), 선택 `DONTOK_MASTER_EMAIL`(기본 `meta@brgr.app`).

> `lib/supabase-auth.ts`의 GoTrue 매직링크 어댑터는 초기 실험용으로 남겨 둔 레거시입니다. 현재 화면은 위 `/api/auth` 경로만 씁니다.

## 광고 슬롯

- `VITE_ADSENSE_CLIENT`(+ 선택 `VITE_ADSENSE_SLOT`) 또는 `VITE_ADFIT_UNIT` 중 하나만 설정합니다.
- 둘 다 없으면 광고 영역을 아예 렌더링하지 않습니다(가짜 '스폰서' 박스 없음).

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
npm test         # 단위 테스트 182개 (파서·별칭·분류·다중 파싱·명령·계산·저장 큐·내보내기·인증·약관)
npm run build    # 타입체크 + 프로덕션 빌드 (dist/)
```

## 배포

Vercel에 그대로 올리면 됩니다 (`vercel.json`에 Vite 프리셋·캐시 헤더 포함). `/api/auth`·`/api/ledger`는 파일시스템 라우트인 서버리스 함수라 SPA 폴백에 삼켜지지 않습니다. 앱은 화면이 하나뿐이라 SPA catch-all rewrite를 두지 않았습니다(심층 경로는 404).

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
  account-aliases.ts  은행·카드·현금 별칭 → 계좌 이름(거래·잔고 명령 공용)
  ledger-commands.ts  수정·삭제·질의·기간별 내역 해석 (명령 계층)
  insights.ts         브리핑·패턴 질문 생성
  finance.ts          잔고/지출/가용 금액 계산, 기간 필터
  hud.ts              HUD 모드 표시값
  storage-adapter.ts  LocalStorage / Supabase / Firebase + 오프라인 저장 큐
  seed.ts             최근 45일 샘플 데이터(결정적 생성)
  model.ts            데이터 모델·기본 계좌·고정지출·구버전 분류 마이그레이션
  taxonomy.ts         14계정·통계청(kosis)·세무 태그 기준표와 규칙 분류기
  dontok-prompt.ts    마스터가 준 DonTok 시스템 프롬프트 + 기준일 주입
  account-api.ts      /api/auth · /api/ledger 클라이언트 (세션은 서버 쿠키)
  supabase-auth.ts    (레거시) GoTrue 매직링크/비밀번호 어댑터 — 화면에서 쓰지 않음
  ads.ts, legal.ts    광고 설정·약관/개인정보처리방침 문안
api/
  auth.ts             /api/auth 진입점 (Vercel 함수)
  ledger.ts           /api/ledger 진입점 (Vercel 함수)
  _lib/               scrypt·HMAC 세션·Supabase 특수 행 저장·핸들러 본체 (테스트 대상)
  csv.ts, xlsx.ts     내보내기 (분류 6컬럼 포함, XLSX는 fflate로 직접 조립)
src/
  App.tsx, components/ (HudView·AuthPanel·SetupCard·ManagePanel·AdSlot·LegalModal 포함),
  hooks/useSpeech.ts, hooks/useAccount.ts, styles.css
public/
  manifest.json, sw.js, icons/
firebase/firestore.rules, supabase/schema.sql, supabase/auth-schema.sql
```

## 제약

- 무료 플랜만 사용합니다. 유료 API·DB·플랜 의존 없음.
- 금액은 원(KRW) 단위 정수로 다룹니다.
- 카드 지출은 잔고에서 바로 빠지지 않고 "이번 달 카드 사용액"으로 잡혀 '쓸 수 있는 돈'에서 차감됩니다.
