import type { Summary } from '../../lib/finance';
import { num, wonFull, wonSymbol } from '../../lib/format';

interface Props {
  summary: Summary;
}

export function SummaryHero({ summary }: Props) {
  const tight = summary.available < 0;
  return (
    <section className="hero" aria-label="이번 달 요약">
      <div className="hero-head">
        <span className="hero-label">
          <span className="dot" aria-hidden="true" />
          총 잔고
        </span>
        <span className="hero-month">{summary.monthLabel}</span>
      </div>

      <div className="hero-amount" aria-live="polite">
        {wonSymbol(summary.totalBalance)}
      </div>

      <ul className="accounts" aria-label="통장별 잔고">
        {summary.accounts.map((account) => (
          <li key={account.id}>
            <span>{account.name}</span>
            <b>{num(account.balance)}</b>
          </li>
        ))}
      </ul>

      <div className="metrics">
        <div className="metric">
          <span className="metric-label">이번 달 카드·현금 지출</span>
          <b className="metric-value">{wonFull(summary.monthExpense)}</b>
          <small className={`metric-sub ${summary.monthDelta?.includes('많아요') ? 'neg' : ''}`}>
            {summary.monthDelta ?? '지난달 기록이 없어요'}
          </small>
        </div>
        <div className="metric">
          <span className="metric-label">오늘 쓸 수 있는 돈</span>
          <b className={`metric-value ${tight ? 'neg' : 'pos'}`}>{wonFull(summary.available)}</b>
          <small className="metric-sub">
            잔고 − 카드 {num(summary.creditDue)} − 고정 {num(summary.remainingFixedTotal)} − 안전 {num(summary.buffer)}
          </small>
        </div>
      </div>
    </section>
  );
}
