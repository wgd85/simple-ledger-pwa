/**
 * 돈톡 분류 체계 — 14개 가계부 계정 + 통계청 가계동향조사 코드 + 세무 보조 태그.
 *
 * 이 파일 하나가 '무료 로컬 규칙 파서'와 'LLM 시스템 프롬프트', 내보내기 라벨의
 * 공통 기준이다. 모델 필드명은 마스터가 정한 스키마 그대로 snake_case를 쓴다.
 */

export type FlowType = 'INCOME' | 'EXPENSE' | 'INVEST' | 'TRANSFER';

export type AccountCode =
  | 'INC_WORK_BIZ'
  | 'INC_DIVIDEND_INT'
  | 'INC_OTHER'
  | 'EXP_GROCERY'
  | 'EXP_DINING_CAFE'
  | 'EXP_HOUSING_COMM'
  | 'EXP_LIVING_SHOP'
  | 'EXP_TRANSPORT'
  | 'EXP_HEALTH_INS'
  | 'EXP_CULTURE_EDU_TRIP'
  | 'EXP_TAX_GIFT_INT'
  | 'INV_SAVING'
  | 'INV_STOCK_ETF'
  | 'TRF_INTERNAL';

export type KosisCode =
  | 'C01'
  | 'C02'
  | 'C03'
  | 'C04'
  | 'C05'
  | 'C06'
  | 'C07'
  | 'C08'
  | 'C09'
  | 'C10'
  | 'C11'
  | 'C12'
  | 'NC_TAX'
  | 'NC_PENSION_INS'
  | 'NC_INTEREST'
  | 'NC_TRANSFER'
  | 'INC_CURRENT'
  | 'INC_NON_CURRENT'
  | 'NON_CONSUMPTION';

export type PaymentMethod =
  | 'CREDIT_CARD'
  | 'DEBIT_CARD'
  | 'CASH_RECEIPT'
  | 'BANK_TRANSFER'
  | 'LOCAL_PAY'
  | 'UNKNOWN';

export type OwnerType = 'PERSONAL' | 'BUSINESS';

export type TaxTag =
  | 'TAX_INCOME_WORK'
  | 'TAX_INCOME_BIZ'
  | 'TAX_DIVIDEND_INTEREST'
  | 'TAX_DEDUCT_TRADITIONAL_MARKET'
  | 'TAX_DEDUCT_TRANSIT'
  | 'TAX_DEDUCT_MEDICAL'
  | 'TAX_DEDUCT_INSURANCE'
  | 'TAX_DEDUCT_EDU'
  | 'TAX_DEDUCT_CULTURE'
  | 'TAX_DEDUCT_DONATION'
  | 'TAX_GIFT_FAMILY'
  | 'TAX_PENSION_ISA'
  | 'TAX_OVERSEAS_GAIN'
  | 'TAX_BIZ_EXPENSE';

export interface AccountCodeMeta {
  code: AccountCode;
  flow: FlowType;
  /** 화면에 보이는 짧은 이름 */
  label: string;
  kosis: KosisCode;
  /** 규칙 파서가 헷갈리지 않게 남겨 두는 대표 카테고리 */
  category: string;
  tax?: TaxTag | null;
}

export const ACCOUNT_CODE_META: Record<AccountCode, AccountCodeMeta> = {
  INC_WORK_BIZ: { code: 'INC_WORK_BIZ', flow: 'INCOME', label: '근로·사업수입', kosis: 'INC_CURRENT', category: '급여' },
  INC_DIVIDEND_INT: {
    code: 'INC_DIVIDEND_INT',
    flow: 'INCOME',
    label: '금융·배당수입',
    kosis: 'INC_CURRENT',
    category: '이자',
    tax: 'TAX_DIVIDEND_INTEREST',
  },
  INC_OTHER: { code: 'INC_OTHER', flow: 'INCOME', label: '부수입·기타', kosis: 'INC_NON_CURRENT', category: '부수입' },
  EXP_GROCERY: { code: 'EXP_GROCERY', flow: 'EXPENSE', label: '식비(장보기)', kosis: 'C01', category: '식비' },
  EXP_DINING_CAFE: { code: 'EXP_DINING_CAFE', flow: 'EXPENSE', label: '외식·카페', kosis: 'C11', category: '식비' },
  EXP_HOUSING_COMM: {
    code: 'EXP_HOUSING_COMM',
    flow: 'EXPENSE',
    label: '주거·통신',
    kosis: 'C04',
    category: '주거',
  },
  EXP_LIVING_SHOP: {
    code: 'EXP_LIVING_SHOP',
    flow: 'EXPENSE',
    label: '생활·쇼핑',
    kosis: 'C12',
    category: '쇼핑',
  },
  EXP_TRANSPORT: { code: 'EXP_TRANSPORT', flow: 'EXPENSE', label: '교통·차량', kosis: 'C07', category: '교통' },
  EXP_HEALTH_INS: {
    code: 'EXP_HEALTH_INS',
    flow: 'EXPENSE',
    label: '의료·보험',
    kosis: 'C06',
    category: '의료',
    tax: 'TAX_DEDUCT_MEDICAL',
  },
  EXP_CULTURE_EDU_TRIP: {
    code: 'EXP_CULTURE_EDU_TRIP',
    flow: 'EXPENSE',
    label: '문화·교육·여행',
    kosis: 'C09',
    category: '문화',
  },
  EXP_TAX_GIFT_INT: {
    code: 'EXP_TAX_GIFT_INT',
    flow: 'EXPENSE',
    label: '경조사·세금·이자',
    kosis: 'NC_TRANSFER',
    category: '경조사',
  },
  INV_SAVING: { code: 'INV_SAVING', flow: 'INVEST', label: '예·적금', kosis: 'NON_CONSUMPTION', category: '저축' },
  INV_STOCK_ETF: {
    code: 'INV_STOCK_ETF',
    flow: 'INVEST',
    label: '주식·ETF',
    kosis: 'NON_CONSUMPTION',
    category: '투자',
  },
  TRF_INTERNAL: { code: 'TRF_INTERNAL', flow: 'TRANSFER', label: '내부이체·카드결제', kosis: 'NON_CONSUMPTION', category: '이체' },
};

export const ACCOUNT_CODES = Object.keys(ACCOUNT_CODE_META) as AccountCode[];

export const FLOW_LABEL: Record<FlowType, string> = {
  INCOME: '수입',
  EXPENSE: '지출',
  INVEST: '저축·투자',
  TRANSFER: '이체',
};

export const KOSIS_LABEL: Record<KosisCode, string> = {
  C01: '식료품·비주류음료',
  C02: '주류·담배',
  C03: '의류·신발',
  C04: '주거·수도·광열',
  C05: '가정용품·가사서비스',
  C06: '보건',
  C07: '교통',
  C08: '통신',
  C09: '오락·문화',
  C10: '교육',
  C11: '음식·숙박',
  C12: '기타상품·서비스',
  NC_TAX: '조세',
  NC_PENSION_INS: '공적연금·사회보험',
  NC_INTEREST: '이자비용',
  NC_TRANSFER: '가구간 이전지출',
  INC_CURRENT: '경상소득',
  INC_NON_CURRENT: '비경상소득',
  NON_CONSUMPTION: '비소비·자산이동',
};

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  CREDIT_CARD: '신용카드',
  DEBIT_CARD: '체크카드',
  CASH_RECEIPT: '현금(영수증)',
  BANK_TRANSFER: '계좌이체',
  LOCAL_PAY: '간편결제',
  UNKNOWN: '미확인',
};

export const OWNER_LABEL: Record<OwnerType, string> = {
  PERSONAL: '개인',
  BUSINESS: '사업',
};

export const TAX_TAG_LABEL: Record<TaxTag, string> = {
  TAX_INCOME_WORK: '근로소득',
  TAX_INCOME_BIZ: '사업소득',
  TAX_DIVIDEND_INTEREST: '배당·이자소득',
  TAX_DEDUCT_TRADITIONAL_MARKET: '전통시장',
  TAX_DEDUCT_TRANSIT: '대중교통',
  TAX_DEDUCT_MEDICAL: '의료비',
  TAX_DEDUCT_INSURANCE: '보장성보험',
  TAX_DEDUCT_EDU: '교육비',
  TAX_DEDUCT_CULTURE: '도서·공연',
  TAX_DEDUCT_DONATION: '기부금',
  TAX_GIFT_FAMILY: '가족 증여',
  TAX_PENSION_ISA: '연금저축·ISA',
  TAX_OVERSEAS_GAIN: '해외주식 양도',
  TAX_BIZ_EXPENSE: '사업경비',
};

export const TAX_TAGS = Object.keys(TAX_TAG_LABEL) as TaxTag[];

export function isAccountCode(value: unknown): value is AccountCode {
  return typeof value === 'string' && value in ACCOUNT_CODE_META;
}

export function isKosisCode(value: unknown): value is KosisCode {
  return typeof value === 'string' && value in KOSIS_LABEL;
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && value in PAYMENT_LABEL;
}

export function isTaxTag(value: unknown): value is TaxTag {
  return typeof value === 'string' && value in TAX_TAG_LABEL;
}

export function taxTagLabel(tag: TaxTag | null | undefined): string {
  return tag ? TAX_TAG_LABEL[tag] ?? tag : '—';
}

export interface Classification {
  flow_type: FlowType;
  account_code: AccountCode;
  kosis_code: KosisCode;
  payment_method: PaymentMethod;
  owner_type: OwnerType;
  tax_tag: TaxTag | null;
  /** 0~1. 0.75 미만이면 화면에서 가볍게 확인 배지를 띄운다. */
  confidence: number;
  /** 기존 화면·질의 기능과 호환되는 카테고리 */
  category: string;
}

interface ClassifyOptions {
  hasDate?: boolean;
  hasExplicitAmount?: boolean;
  /** 금액 뒤 '원' 표기가 있었는지 */
  hasWon?: boolean;
}

const RE = {
  family:
    /(엄마|아빠|어머니|아버지|부모님|부모|장모|장인|시어머니|시아버지|할머니|할아버지|가족|형|오빠|누나|언니|동생|조카|아들|딸|남편|아내|와이프|남친|여친)/,
  familyMoney: /(용돈|이체|송금|보냈|보내|드렸|드림|줬|줌|받았|받음|준)/,
  donation: /(기부|후원|성금|모금)/,
  investBuy: /(적금|예금|청약|연금저축|IRP|irp|ISA|isa|주식|ETF|etf|펀드|매수|매입|납입|투자|불입)/,
  investSell: /(매도|팔았|팔아|처분|환매)/,
  dividend: /(배당|분배금|이자|이자수익|예금이자)/,
  salary: /(월급|급여|봉급|상여|보너스|연봉|성과급|퇴직금)/,
  businessIncome: /(사업소득|매출|프리랜서|외주|용역|정산금|인세|강의료|원고료)/,
  otherIncome: /(중고|당근|판매|부수입|지원금|수당|환급|환불|돌려받|캐시백|리워드|적립|받았|받아|입금|들어왔|벌었)/,
  transfer: /(이체|송금|옮겼|옮김|옮겨|이동|카드대금|카드값|결제대금|자동이체|내부이체|내\s*계좌|내\s*통장)/,
  grocery: /(장보|장\s*봤|식재료|전통시장|[가-힣A-Za-z0-9]{2,}시장|마트|슈퍼|반찬|정육|청과|야채|채소|코스트코|이마트|홈플러스|마켓컬리|쿠팡프레시|농수산|생필품)/,
  cafe: /(카페|커피|스타벅스|메가커피|투썸|빽다방|커피빈|아메리카노|아아|아샷추|콜드브루|라떼|베이커리|빵집|디저트)/,
  dining: /(식당|맛집|김밥|백반|국밥|분식|샐러드|샐러디|맥도날드|버거|서브웨이|쌀국수|배달|배민|쿠팡이츠|요기요|피자|치킨|떡볶이|파스타|점심|저녁|외식|간식|술|맥주|소주|와인|담배)/,
  alcohol: /(술|맥주|소주|와인|주류|담배)/,
  housing: /(월세|관리비|전기|가스|수도|공과금|주택|임대료|재건축|수리비)/,
  telecom: /(통신|휴대폰|핸드폰|인터넷|요금제|알뜰폰|SKT|skt|KT|kt|LGU|유플러스|와이파이)/,
  living: /(편의점|GS25|지에스25|CU|씨유|세븐일레븐|이마트24|다이소|올리브영|무신사|유니클로|옷|신발|가방|화장품|미용실|헤어|가전|가구|쿠팡|11번가|네이버쇼핑|쇼핑|생활용품|세제|휴지)/,
  clothing: /(옷|신발|가방|의류|유니클로|무신사)/,
  transport: /(지하철|버스|택시|카카오T|카카오t|티머니|주유|기름|주차|하이패스|정비|KTX|기차|고속버스|교통|대중교통)/,
  transit: /(지하철|버스|티머니|대중교통|KTX|기차|고속버스)/,
  medical: /(병원|의원|치과|한의원|약국|접종|검진|진료|의료|수술|치료)/,
  publicInsurance: /(국민연금|건강보험|고용보험|산재보험|장기요양|공적연금|연금보험료)/,
  household: /(다이소|가전|가구|생필품|세제|휴지|주방|욕실|이불|커튼)/,
  insurance: /(보험|실손|종신|자동차보험|암보험|건강보험)/,
  culture: /(영화|CGV|cgv|메가박스|공연|전시|박물관|미술관|도서|책|교보문고|예스24|독서)/,
  education: /(학원|강의|인강|수강|교재|교육|과외|등록금|유치원|어린이집)/,
  trip: /(여행|숙박|호텔|펜션|항공|비행기|제주|리조트)/,
  subscription: /(넷플릭스|유튜브|스포티파이|쿠팡플레이|왓챠|멜론|지니뮤직|애플뮤직|구독|챗GPT|chatgpt|클로드|claude|노션)/,
  tax: /(세금|부가세|소득세|재산세|자동차세|등록세|취득세|주민세|국세|지방세)/,
  interest: /(대출이자|이자비용|이자\s*납부|이자\s*결제)/,
  gift: /(축의|부의|경조사|선물|조의금|축하금)/,
  business: /(사업|업무|법인|접대|거래처|매출|사업용|비품|원재료|직원|출장|광고비|임차료)/,
  overseas: /(해외주식|해외\s*ETF|해외\s*etf|미국주식|해외\s*펀드)/,
} as const;

function detectPayment(text: string): PaymentMethod | null {
  if (/(체크카드|체크\s*카드|직불카드|직불)/.test(text)) return 'DEBIT_CARD';
  if (/(현금영수증)/.test(text)) return 'CASH_RECEIPT';
  if (/(카카오페이|네이버페이|토스페이|삼성페이|페이코|간편결제|지역화폐|온누리|제로페이|지역사랑상품권)/.test(text))
    return 'LOCAL_PAY';
  if (/(현금|현찰|지갑)/.test(text)) return 'CASH_RECEIPT';
  if (/(계좌이체|계좌\s*이체|이체|송금|자동이체|입금|은행)/.test(text)) return 'BANK_TRANSFER';
  if (/(신용카드|크레딧|카드로|카드\s*긁|카드\s*결제|카드값|국민카드|신한카드|삼성카드|현대카드|하나카드|롯데카드|카드)/.test(text))
    return 'CREDIT_CARD';
  return null;
}

function detectOwner(text: string): OwnerType {
  return RE.business.test(text) ? 'BUSINESS' : 'PERSONAL';
}

/**
 * 문장 하나를 14개 계정·통계청 코드·세무 태그로 분류한다.
 * 순서가 중요하다: 가족 용돈/증여 → 투자 → 수입 → 내부이체 → 소비 항목.
 */
export function classifyText(text: string, opts: ClassifyOptions = {}): Classification {
  const owner = detectOwner(text);
  const payment = detectPayment(text);
  let explicitPayment = payment !== null;

  const build = (
    account_code: AccountCode,
    overrides: Partial<Classification> = {},
  ): Classification => {
    const clean = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    ) as Partial<Classification>;
    const meta = ACCOUNT_CODE_META[account_code];
    let confidence = 0.92;
    if (!explicitPayment) confidence -= 0.08;
    if (!opts.hasDate) confidence -= 0.03;
    if (!opts.hasExplicitAmount) confidence -= 0.15;
    if (!opts.hasWon) confidence -= 0.03;
    if (clean.confidence !== undefined) confidence = clean.confidence;
    const metaTax = meta.tax ?? null;
    return {
      flow_type: meta.flow,
      account_code,
      kosis_code: meta.kosis,
      payment_method: payment ?? defaultPayment(meta.flow),
      owner_type: owner,
      tax_tag: 'tax_tag' in clean ? (clean.tax_tag as TaxTag | null) : metaTax,
      confidence: Math.max(0.35, Math.min(0.99, confidence)),
      category: meta.category,
      ...clean,
    };
  };

  /* 1. 가족 간 용돈·증여 — 받은 쪽이면 수입, 보낸 쪽이면 지출 */
  if (RE.family.test(text) && RE.familyMoney.test(text)) {
    const receiving = /(받았|받음|받아|입금|들어왔)/.test(text);
    const giving = /(줬|줌|줘|드렸|드림|보냈|보내|이체|송금|준)/.test(text);
    if (receiving && !giving) {
      return build('INC_OTHER', {
        kosis_code: 'INC_NON_CURRENT',
        payment_method: 'BANK_TRANSFER',
        tax_tag: 'TAX_GIFT_FAMILY',
        category: '부수입',
        confidence: 0.94,
      });
    }
    return build('EXP_TAX_GIFT_INT', {
      kosis_code: 'NC_TRANSFER',
      payment_method: 'BANK_TRANSFER',
      tax_tag: 'TAX_GIFT_FAMILY',
      category: '경조사',
      confidence: 0.96,
    });
  }

  /* 2. 기부·후원 */
  if (RE.donation.test(text)) {
    return build('EXP_TAX_GIFT_INT', {
      kosis_code: 'NC_TRANSFER',
      tax_tag: 'TAX_DEDUCT_DONATION',
      category: '경조사',
    });
  }

  /* 3. 투자 — 매수/납입은 지출이 아니라 자산 이동 */
  if (RE.investBuy.test(text) && !RE.dividend.test(text) && !RE.investSell.test(text)) {
    const saving = /(적금|예금|청약|연금저축|IRP|irp|ISA|isa|불입|납입)/.test(text);
    const tax: TaxTag | null = /(연금저축|IRP|irp|ISA|isa)/.test(text) ? 'TAX_PENSION_ISA' : null;
    return build(saving ? 'INV_SAVING' : 'INV_STOCK_ETF', {
      kosis_code: 'NON_CONSUMPTION',
      tax_tag: tax,
      confidence: 0.82,
      category: saving ? '저축' : '투자',
    });
  }

  /* 4. 수입 */
  if (RE.dividend.test(text)) {
    return build('INC_DIVIDEND_INT', {
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: 'TAX_DIVIDEND_INTEREST',
      confidence: 0.95,
      category: '이자',
    });
  }
  if (RE.investSell.test(text) && RE.overseas.test(text)) {
    return build('INC_OTHER', {
      kosis_code: 'INC_NON_CURRENT',
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: 'TAX_OVERSEAS_GAIN',
      category: '부수입',
    });
  }
  if (RE.salary.test(text)) {
    return build('INC_WORK_BIZ', {
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: 'TAX_INCOME_WORK',
      category: '급여',
      confidence: 0.95,
    });
  }
  if (RE.businessIncome.test(text)) {
    return build('INC_WORK_BIZ', {
      owner_type: 'BUSINESS',
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: 'TAX_INCOME_BIZ',
      category: '급여',
    });
  }
  // '엄마한테 용돈 받았어' 같은 수입도 가족 증여로 표시
  if (RE.family.test(text) && /(받았|받음|들어왔|입금)/.test(text)) {
    return build('INC_OTHER', {
      kosis_code: 'INC_NON_CURRENT',
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: 'TAX_GIFT_FAMILY',
      category: '부수입',
    });
  }
  if (RE.otherIncome.test(text)) {
    return build('INC_OTHER', {
      payment_method: payment ?? 'BANK_TRANSFER',
      category: '부수입',
    });
  }

  /* 5. 내부 이체·카드대금 — 월세·보험료 같은 '자동이체 고지서'는 지출로 남긴다 */
  const billPayment =
    /(월세|관리비|전기요금|전기세|가스비|가스요금|수도요금|수도세|통신비|휴대폰\s*요금|인터넷\s*요금|보험료|학원비|등록금|대출이자|이자\s*납부|국민연금|건강보험|고용보험|산재보험|장기요양)/.test(
      text,
    );
  if (RE.transfer.test(text) && !billPayment && !/(썼|샀|긁었|먹었)/.test(text)) {
    return build('TRF_INTERNAL', {
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: null,
      category: '이체',
      confidence: 0.9,
    });
  }

  /* 6. 소비 — 구체 항목부터 */
  if (RE.grocery.test(text) && !RE.dining.test(text) && !RE.cafe.test(text)) {
    const market = /(전통시장|시장)/.test(text) && !/(주식시장|증시)/.test(text);
    return build('EXP_GROCERY', {
      kosis_code: 'C01',
      tax_tag: market ? 'TAX_DEDUCT_TRADITIONAL_MARKET' : null,
      category: '식비',
      confidence: market ? 0.96 : undefined,
    });
  }
  if (RE.alcohol.test(text)) {
    return build('EXP_DINING_CAFE', { kosis_code: 'C02', category: '식비' });
  }
  if (RE.cafe.test(text)) {
    return build('EXP_DINING_CAFE', { kosis_code: 'C11', category: '카페' });
  }
  if (RE.dining.test(text)) {
    return build('EXP_DINING_CAFE', { kosis_code: 'C11', category: '식비' });
  }
  if (RE.publicInsurance.test(text) && !RE.insurance.test(text.replace(RE.publicInsurance, ''))) {
    return build('EXP_TAX_GIFT_INT', {
      kosis_code: 'NC_PENSION_INS',
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: null,
      category: '보험',
    });
  }
  if (RE.insurance.test(text)) {
    return build('EXP_HEALTH_INS', {
      kosis_code: 'C12',
      tax_tag: 'TAX_DEDUCT_INSURANCE',
      category: '보험',
    });
  }
  if (RE.medical.test(text)) {
    return build('EXP_HEALTH_INS', { kosis_code: 'C06', tax_tag: 'TAX_DEDUCT_MEDICAL', category: '의료' });
  }
  if (RE.housing.test(text)) {
    return build('EXP_HOUSING_COMM', { kosis_code: 'C04', category: '주거' });
  }
  if (RE.telecom.test(text)) {
    return build('EXP_HOUSING_COMM', { kosis_code: 'C08', category: '통신' });
  }
  if (RE.transport.test(text)) {
    const transit = RE.transit.test(text);
    return build('EXP_TRANSPORT', {
      kosis_code: 'C07',
      tax_tag: transit ? 'TAX_DEDUCT_TRANSIT' : null,
      category: '교통',
    });
  }
  if (RE.education.test(text)) {
    return build('EXP_CULTURE_EDU_TRIP', { kosis_code: 'C10', tax_tag: 'TAX_DEDUCT_EDU', category: '교육' });
  }
  if (RE.culture.test(text)) {
    return build('EXP_CULTURE_EDU_TRIP', {
      kosis_code: 'C09',
      tax_tag: 'TAX_DEDUCT_CULTURE',
      category: '문화',
    });
  }
  if (RE.trip.test(text)) {
    return build('EXP_CULTURE_EDU_TRIP', { kosis_code: 'C11', category: '문화' });
  }
  if (RE.subscription.test(text)) {
    return build('EXP_CULTURE_EDU_TRIP', { kosis_code: 'C09', category: '구독' });
  }
  if (RE.clothing.test(text)) {
    return build('EXP_LIVING_SHOP', { kosis_code: 'C03', category: '쇼핑' });
  }
  if (RE.household.test(text)) {
    return build('EXP_LIVING_SHOP', { kosis_code: 'C05', category: '생활' });
  }
  if (RE.living.test(text)) {
    return build('EXP_LIVING_SHOP', { kosis_code: 'C12', category: '쇼핑' });
  }
  if (RE.tax.test(text)) {
    return build('EXP_TAX_GIFT_INT', {
      kosis_code: 'NC_TAX',
      tax_tag: null,
      category: '경조사',
      confidence: 0.88,
    });
  }
  if (RE.interest.test(text)) {
    return build('EXP_TAX_GIFT_INT', {
      kosis_code: 'NC_INTEREST',
      payment_method: payment ?? 'BANK_TRANSFER',
      tax_tag: null,
      category: '이자',
    });
  }
  if (RE.gift.test(text)) {
    return build('EXP_TAX_GIFT_INT', { kosis_code: 'NC_TRANSFER', tax_tag: 'TAX_GIFT_FAMILY', category: '경조사' });
  }

  /* 7. 기본값 — 사업 경비면 세무 태그를 붙인다 */
  return build('EXP_LIVING_SHOP', {
    kosis_code: 'C12',
    category: '생활',
    tax_tag: owner === 'BUSINESS' ? 'TAX_BIZ_EXPENSE' : null,
    confidence: 0.62,
  });
}

function defaultPayment(flow: FlowType): PaymentMethod {
  if (flow === 'INCOME') return 'BANK_TRANSFER';
  if (flow === 'INVEST' || flow === 'TRANSFER') return 'BANK_TRANSFER';
  return 'UNKNOWN';
}

/**
 * 결제수단이 문장에 없을 때 계좌 종류로 보완한다.
 * (국민카드로 기록되면 신용카드, 현금 계좌면 현금영수증)
 */
export function refinePayment(
  payment: PaymentMethod,
  accountKind: 'bank' | 'cash' | 'credit' | undefined,
  flow: FlowType,
): PaymentMethod {
  if (payment !== 'UNKNOWN') return payment;
  if (accountKind === 'credit') return 'CREDIT_CARD';
  if (accountKind === 'cash') return 'CASH_RECEIPT';
  if (accountKind === 'bank') return 'BANK_TRANSFER';
  return defaultPayment(flow);
}

/** 사업 경비 성격이 명확한 지출에 세무 태그를 보강한다. */
export function refineTaxTag(c: Classification): TaxTag | null {
  if (c.owner_type === 'BUSINESS' && c.flow_type === 'EXPENSE') {
    return c.tax_tag ?? 'TAX_BIZ_EXPENSE';
  }
  return c.tax_tag;
}
