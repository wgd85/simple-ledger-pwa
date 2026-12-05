import { useEffect, useState } from 'react';
import { LEGAL_DOCS, type LegalDoc } from '../../lib/legal';
import { CloseIcon } from './icons';

interface Props {
  open: boolean;
  initial?: LegalDoc['id'];
  onClose: () => void;
}

/** 개인정보처리방침·이용약관·문의 안내 — 뷰 2 하단 링크에서 바로 연다. */
export function LegalModal({ open, initial = 'privacy', onClose }: Props) {
  const [active, setActive] = useState<LegalDoc['id']>(initial);

  useEffect(() => {
    if (open) setActive(initial);
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const doc = LEGAL_DOCS.find((item) => item.id === active) ?? LEGAL_DOCS[0];

  return (
    <div className="overlay legal-overlay" onClick={onClose} role="presentation">
      <div
        className="sheet legal-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <div>
            <h2 id="legal-title">{doc.title}</h2>
            <p>
              {doc.summary} · 시행일 {doc.updated}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <CloseIcon width={20} height={20} />
          </button>
        </header>

        <div className="legal-tabs" role="tablist" aria-label="약관 종류">
          {LEGAL_DOCS.map((item) => (
            <button
              type="button"
              key={item.id}
              role="tab"
              aria-selected={active === item.id}
              className={active === item.id ? 'active' : ''}
              onClick={() => setActive(item.id)}
            >
              {item.title}
            </button>
          ))}
        </div>

        <div className="legal-body" role="tabpanel">
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <h3>{section.heading}</h3>
              {section.body.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </section>
          ))}
        </div>

        <footer className="sheet-foot legal-foot">
          <span>문의 · 돈톡 운영</span>
          <button type="button" className="primary" onClick={onClose}>
            확인
          </button>
        </footer>
      </div>
    </div>
  );
}
