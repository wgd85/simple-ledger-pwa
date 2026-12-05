import { useEffect, useState } from 'react';
import { adConfig, hasRealAd } from '../../lib/ads';
import { CloseIcon } from './icons';

interface Props {
  /** band: 입력창 위 얇은 띠 / box: 모달 안 박스 */
  variant?: 'band' | 'box';
  /** 닫기 버튼을 둘지 */
  closable?: boolean;
}

const HIDDEN_KEY = 'dontok-ad-hidden-v1';

/**
 * 광고 슬롯 — VITE_ADSENSE_CLIENT / VITE_ADFIT_UNIT 가 있으면 실제 광고를,
 * 없으면 가계부 영역을 가리지 않는 고정 높이의 '스폰서' 안내를 보여 준다.
 */
export function AdSlot({ variant = 'band', closable = true }: Props) {
  const config = adConfig();
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (!closable) return;
    try {
      if (globalThis.localStorage?.getItem(HIDDEN_KEY) === '1') setClosed(true);
    } catch {
      /* noop */
    }
  }, [closable]);

  useEffect(() => {
    if (config.provider === 'adsense') {
      const id = 'dontok-adsense';
      if (!document.getElementById(id)) {
        const script = document.createElement('script');
        script.id = id;
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
          config.adsenseClient ?? '',
        )}`;
        document.head.appendChild(script);
      }
      try {
        ((globalThis as unknown as { adsbygoogle?: unknown[] }).adsbygoogle ??= []).push({});
      } catch {
        /* 광고 스크립트가 아직 준비되지 않음 */
      }
    }
    if (config.provider === 'adfit') {
      const id = 'dontok-adfit';
      if (!document.getElementById(id)) {
        const script = document.createElement('script');
        script.id = id;
        script.async = true;
        script.src = 'https://t1.daumcdn.net/kas/static/ba.min.js';
        document.head.appendChild(script);
      }
    }
  }, [config.provider, config.adsenseClient, config.adfitUnit]);

  if (closed) return null;

  const dismiss = () => {
    setClosed(true);
    try {
      globalThis.localStorage?.setItem(HIDDEN_KEY, '1');
    } catch {
      /* noop */
    }
  };

  return (
    <aside
      className={`ad-slot ${variant} ${hasRealAd(config) ? 'live' : 'placeholder'}`}
      aria-label="광고"
      data-provider={config.provider}
    >
      {config.provider === 'adsense' ? (
        <ins
          className="adsbygoogle"
          style={{ display: 'block', width: '100%', height: '100%' }}
          data-ad-client={config.adsenseClient}
          {...(config.adsenseSlot ? { 'data-ad-slot': config.adsenseSlot } : {})}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      ) : config.provider === 'adfit' ? (
        <ins
          className="kakao_ad_area"
          style={{ display: 'none' }}
          data-ad-unit={config.adfitUnit}
          data-ad-width="320"
          data-ad-height="50"
        />
      ) : (
        <div className="ad-placeholder">
          <span className="ad-sponsor">스폰서</span>
          <span className="ad-copy">이 자리는 돈톡을 무료로 유지하는 광고·후원 자리예요</span>
        </div>
      )}

      {closable && (
        <button type="button" className="ad-close" onClick={dismiss} aria-label="광고 영역 닫기" title="광고 영역 닫기">
          <CloseIcon width={14} height={14} />
        </button>
      )}
    </aside>
  );
}
