import { useState } from 'react';
import type { Account, FixedExpense } from '../../lib/model';
import { num } from '../../lib/format';

interface Props {
  accounts: Account[];
  fixed: FixedExpense[];
  onAccountOpening: (id: string, opening: number) => void;
  onAddFixed: (draft: Omit<FixedExpense, 'id'>) => void;
  onRemoveFixed: (id: string) => void;
}

const KIND_LABEL: Record<Account['kind'], string> = { bank: '은행', cash: '현금', credit: '카드' };

/**
 * 장부 관리 — 계좌 초기 잔액과 고정지출을 앱 안에서 직접 고친다.
 * (예전에는 코드·샘플에 박힌 값만 있었고 화면에서 고칠 수 없었다.)
 */
export function ManagePanel({ accounts, fixed, onAccountOpening, onAddFixed, onRemoveFixed }: Props) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState('25');
  const [account, setAccount] = useState(accounts[0]?.name ?? '국민은행');
  const [category, setCategory] = useState('고정');

  const amountValue = Number(amount.replace(/[^\d]/g, ''));
  const dayValue = Number(day);
  const canAdd = name.trim().length > 0 && amountValue > 0 && dayValue >= 1 && dayValue <= 28;

  const add = () => {
    if (!canAdd) return;
    onAddFixed({
      name: name.trim(),
      amount: amountValue,
      dayOfMonth: dayValue,
      account,
      category: category.trim() || '고정',
    });
    setName('');
    setAmount('');
  };

  return (
    <section className="manage" aria-label="장부 관리">
      <div className="manage-block">
        <div className="manage-head">
          <b>계좌 초기 잔액</b>
          <span>지금 실제 잔액을 넣으면 남은 돈 계산이 바로 맞아요. 카드 계좌는 보통 0원이에요.</span>
        </div>
        <div className="account-grid">
          {accounts.map((item) => (
            <label className="account-field" key={`${item.id}-${item.opening}`}>
              <span>
                {item.name}
                <i>{KIND_LABEL[item.kind]}</i>
              </span>
              <input
                type="text"
                inputMode="numeric"
                defaultValue={item.opening === 0 ? '0' : String(item.opening)}
                onBlur={(event) => {
                  const next = Number(event.target.value.replace(/[^\d]/g, ''));
                  if (Number.isFinite(next) && next !== item.opening) onAccountOpening(item.id, next);
                }}
                aria-label={`${item.name} 초기 잔액`}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="manage-block">
        <div className="manage-head">
          <b>고정지출</b>
          <span>매월 같은 날 나가는 돈이에요. 브리핑에서 결제 여부를 묻고, 확인하면 장부에 기록돼요.</span>
        </div>
        <ul className="fixed-list">
          {fixed.length === 0 && <li className="fixed-empty">등록된 고정지출이 없어요.</li>}
          {fixed.map((item) => (
            <li key={item.id}>
              <span className="fixed-name">{item.name}</span>
              <span className="fixed-meta">
                매월 {item.dayOfMonth}일 · {item.account} · {item.category}
              </span>
              <b className="fixed-amount">{num(item.amount)}원</b>
              <button type="button" className="ghost-btn danger-text" onClick={() => onRemoveFixed(item.id)}>
                삭제
              </button>
            </li>
          ))}
        </ul>

        <div className="fixed-add">
          <label>
            <span>이름</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 넷플릭스" />
          </label>
          <label>
            <span>금액(원)</span>
            <input
              value={amount}
              inputMode="numeric"
              onChange={(event) => setAmount(event.target.value)}
              placeholder="17000"
            />
          </label>
          <label>
            <span>매월 며칠</span>
            <input value={day} inputMode="numeric" onChange={(event) => setDay(event.target.value)} placeholder="25" />
          </label>
          <label>
            <span>결제 계좌</span>
            <select value={account} onChange={(event) => setAccount(event.target.value)}>
              {accounts.map((item) => (
                <option key={item.id} value={item.name}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>분류</span>
            <input value={category} onChange={(event) => setCategory(event.target.value)} placeholder="구독" />
          </label>
          <button type="button" className="primary" onClick={add} disabled={!canAdd}>
            고정지출 추가
          </button>
        </div>
      </div>
    </section>
  );
}
