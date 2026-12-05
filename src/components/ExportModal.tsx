import { useEffect, useMemo, useRef, useState } from 'react';
import type { FixedExpense, LedgerState } from '../../lib/model';
import { filterByRange, resolveRange, sortTransactions, summarize, type RangeKey } from '../../lib/finance';
import { isoToShort, num, TYPE_LABEL } from '../../lib/format';
import { toCsv, toExportRows } from '../../lib/csv';
import { buildXlsx } from '../../lib/xlsx';
import { toISODate } from '../../lib/date-utils';
import { ACCOUNT_CODE_META, KOSIS_LABEL, taxTagLabel } from '../../lib/taxonomy';
import { CONFIRM_THRESHOLD } from '../../lib/dontok-prompt';
import type { AccountApi } from '../hooks/useAccount';
import { AuthPanel, type CloudStatus } from './AuthPanel';
import { ManagePanel } from './ManagePanel';
import { AdSlot } from './AdSlot';
import { LegalModal } from './LegalModal';
import { CloseIcon, DownloadIcon } from './icons';
import type { LegalDoc } from '../../lib/legal';

interface Props {
  open: boolean;
  now: Date;
  state: LedgerState;
  account: AccountApi;
  cloudStatus: CloudStatus;
  cloudMessage: string | null;
  onSyncNow: () => void;
  onClose: () => void;
  onReset: (mode: 'seed' | 'empty') => void;
  onClearSample: () => void;
  onAccountOpening: (id: string, opening: number) => void;
  onAddFixed: (draft: Omit<FixedExpense, 'id'>) => void;
  onRemoveFixed: (id: string) => void;
}

const RANGES: { key: RangeKey; label: string }[] = [
  { key: 'month', label: '이번 달' },
  { key: 'lastMonth', label: '지난 달' },
  { key: 'all', label: '전체' },
  { key: 'custom', label: '직접 지정' },
];

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function ExportModal({
  open,
  now,
  state,
  account,
  cloudStatus,
  cloudMessage,
  onSyncNow,
  onClose,
  onReset,
  onClearSample,
  onAccountOpening,
  onAddFixed,
  onRemoveFixed,
}: Props) {
  const [range, setRange] = useState<RangeKey>('month');
  const [from, setFrom] = useState(() => toISODate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(() => toISODate(now));
  const [confirming, setConfirming] = useState(false);
  const [legal, setLegal] = useState<LegalDoc['id'] | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const transactions = state.transactions;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !legal) onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose, legal]);

  const view = useMemo(() => {
    const resolved = resolveRange(range, now, { from, to });
    const rows = sortTransactions(filterByRange(transactions, resolved));
    return { resolved, rows, stats: summarize(rows) };
  }, [range, now, from, to, transactions]);

  if (!open) return null;

  const exportRows = toExportRows(view.rows);
  const baseName = `돈톡_${view.resolved.from}_${view.resolved.to}`;

  const handleCsv = () => {
    download(new Blob([toCsv(exportRows)], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
  };

  const handleXlsx = () => {
    const bytes = buildXlsx(exportRows);
    download(
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `${baseName}.xlsx`,
    );
  };

  return (
    <div className="overlay" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <div>
            <h2 id="export-title">상세 내역 · 장부 관리</h2>
            <p>기간별 기록을 CSV·XLSX로 저장하고, 계좌·고정지출·계정을 여기서 관리하세요.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기">
            <CloseIcon width={20} height={20} />
          </button>
        </header>

        <div className="sheet-scroll">
          <AuthPanel
            account={account}
            cloudStatus={cloudStatus}
            cloudMessage={cloudMessage}
            onSyncNow={onSyncNow}
            onOpenLegal={() => setLegal('privacy')}
          />

          <div className="ad-wrap">
            <AdSlot variant="box" />
          </div>

          <ManagePanel
            accounts={state.accounts}
            fixed={state.fixed}
            onAccountOpening={onAccountOpening}
            onAddFixed={onAddFixed}
            onRemoveFixed={onRemoveFixed}
          />

          <div className="sheet-controls">
            <div className="segmented" role="group" aria-label="기간 선택">
              {RANGES.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={range === item.key ? 'active' : ''}
                  aria-pressed={range === item.key}
                  onClick={() => setRange(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {range === 'custom' && (
              <div className="date-range">
                <label>
                  시작
                  <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
                </label>
                <span aria-hidden="true">–</span>
                <label>
                  끝
                  <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
                </label>
              </div>
            )}

            <div className="export-actions">
              <button type="button" className="primary" onClick={handleCsv}>
                <DownloadIcon width={18} height={18} />
                CSV 저장
              </button>
              <button type="button" className="primary alt" onClick={handleXlsx}>
                <DownloadIcon width={18} height={18} />
                Excel 저장
              </button>
            </div>
          </div>

          <div className="table-summary">
            <b>{view.stats.count}건</b>
            <span>지출 {num(view.stats.expense)}원</span>
            <span>수입 {num(view.stats.income)}원</span>
            {view.stats.invest > 0 && <span>저축·투자 {num(view.stats.invest)}원</span>}
            {view.stats.transfer > 0 && <span>이체 {num(view.stats.transfer)}원</span>}
          </div>

          <div className="table-wrap">
            {view.rows.length === 0 ? (
              <p className="empty">선택한 기간에 기록이 없어요.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th scope="col">날짜</th>
                    <th scope="col">구분</th>
                    <th scope="col">내용</th>
                    <th scope="col" className="col-class">
                      분류
                    </th>
                    <th scope="col" className="col-kosis">
                      통계
                    </th>
                    <th scope="col" className="col-tax">
                      세무
                    </th>
                    <th scope="col" className="num">
                      금액(원)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((tx) => {
                    const meta = ACCOUNT_CODE_META[tx.account_code];
                    return (
                      <tr key={tx.id}>
                        <td className="muted">{isoToShort(tx.date)}</td>
                        <td>
                          <span className={`badge ${tx.type}`}>{TYPE_LABEL[tx.type]}</span>
                        </td>
                        <td className="merchant">
                          {tx.merchant}
                          {tx.confidence < CONFIRM_THRESHOLD && (
                            <span className="conf-badge" title={`분류 확신도 ${Math.round(tx.confidence * 100)}%`}>
                              확인
                            </span>
                          )}
                          <span className="cell-sub">
                            {meta?.label ?? tx.account_code} · {tx.kosis_code}
                            {tx.tax_tag ? ` · ${taxTagLabel(tx.tax_tag)}` : ''} ·{' '}
                            {tx.type === 'transfer' && tx.toAccount ? `${tx.account} → ${tx.toAccount}` : tx.account}
                          </span>
                        </td>
                        <td className="muted col-class">
                          {meta?.label ?? tx.account_code}
                          <span className="cell-code">{tx.account_code}</span>
                        </td>
                        <td className="muted col-kosis" title={KOSIS_LABEL[tx.kosis_code]}>
                          {tx.kosis_code}
                        </td>
                        <td className="muted col-tax">{taxTagLabel(tx.tax_tag)}</td>
                        <td className={`num ${tx.type}`}>
                          {tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : tx.type === 'invest' ? '↗' : ''}
                          {num(tx.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <footer className="sheet-foot">
          <div className="foot-actions">
            <button type="button" className="ghost-btn" onClick={() => setLegal('privacy')}>
              개인정보처리방침
            </button>
            <button type="button" className="ghost-btn" onClick={() => setLegal('terms')}>
              이용약관
            </button>
            <button type="button" className="ghost-btn" onClick={() => setLegal('contact')}>
              문의
            </button>
          </div>

          <div className="foot-danger">
            <button type="button" className="ghost-btn" onClick={onClearSample}>
              샘플 데이터 비우기(내 장부 시작)
            </button>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                onReset('seed');
                setConfirming(false);
              }}
            >
              샘플 데이터 복원
            </button>
            {confirming ? (
              <span className="confirm">
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    onReset('empty');
                    setConfirming(false);
                    onClose();
                  }}
                >
                  정말 비울까요?
                </button>
                <button type="button" className="ghost-btn" onClick={() => setConfirming(false)}>
                  취소
                </button>
              </span>
            ) : (
              <button type="button" className="ghost-btn danger-text" onClick={() => setConfirming(true)}>
                전체 초기화
              </button>
            )}
          </div>
        </footer>
      </div>

      <LegalModal open={legal !== null} initial={legal ?? 'privacy'} onClose={() => setLegal(null)} />
    </div>
  );
}
