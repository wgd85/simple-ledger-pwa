import type { Tx } from '../../lib/model';
import { isoToShort, num } from '../../lib/format';

interface Props {
  items: Tx[];
  onOpen: () => void;
}

const TYPE_MARK: Record<Tx['type'], string> = {
  expense: '−',
  income: '+',
  transfer: '⇄',
};

export function RecentList({ items, onOpen }: Props) {
  return (
    <section className="recent" aria-label="최근 기록">
      <div className="section-head">
        <h2>최근 기록</h2>
        <button type="button" className="link-btn" onClick={onOpen}>
          전체 보기
        </button>
      </div>

      {items.length === 0 ? (
        <p className="empty">아직 기록이 없어요. 아래에 한 줄만 말해 주세요.</p>
      ) : (
        <ul className="tx-list">
          {items.map((tx) => (
            <li key={tx.id}>
              <span className={`tx-mark ${tx.type}`} aria-hidden="true">
                {TYPE_MARK[tx.type]}
              </span>
              <div className="tx-main">
                <b>{tx.merchant}</b>
                <span>
                  {isoToShort(tx.date)} · {tx.category} · {tx.type === 'transfer' && tx.toAccount ? `${tx.account} → ${tx.toAccount}` : tx.account}
                </span>
              </div>
              <span className={`tx-amount ${tx.type}`}>
                {tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : ''}
                {num(tx.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
