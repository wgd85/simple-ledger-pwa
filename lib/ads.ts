/** 광고 슬롯 설정 — AdSense(구글) / AdFit(카카오) 중 설정된 것 하나만 쓴다. */

export type AdProvider = 'adsense' | 'adfit' | 'none';

export interface AdConfig {
  provider: AdProvider;
  adsenseClient?: string;
  adsenseSlot?: string;
  adfitUnit?: string;
}

export function adConfig(env?: Record<string, string | undefined>): AdConfig {
  let source = env;
  if (!source) {
    try {
      source = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    } catch {
      source = {};
    }
  }
  const adsenseClient = source.VITE_ADSENSE_CLIENT?.trim();
  const adsenseSlot = source.VITE_ADSENSE_SLOT?.trim();
  const adfitUnit = source.VITE_ADFIT_UNIT?.trim();
  if (adsenseClient) return { provider: 'adsense', adsenseClient, adsenseSlot };
  if (adfitUnit) return { provider: 'adfit', adfitUnit };
  return { provider: 'none' };
}

export function hasRealAd(config: AdConfig): boolean {
  return config.provider !== 'none';
}
