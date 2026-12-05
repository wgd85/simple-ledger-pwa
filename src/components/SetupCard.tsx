import type { AccountApi } from '../hooks/useAccount';
import { SetupForm } from './AuthPanel';

/**
 * 첫 실행 안내 — 운영자(마스터) 계정의 초기 비밀번호를 여기서 바로 정한다.
 * 설정이 끝나면(setupRequired=false) 이 카드는 사라진다.
 */
export function SetupCard({ account }: { account: AccountApi }) {
  if (account.user || !account.setupRequired) return null;

  return (
    <section className="setup-card" aria-label="운영자 초기 비밀번호 설정">
      <div className="setup-card-copy">
        <b>운영자 초기 비밀번호를 정해 주세요</b>
        <span>
          <code>meta@brgr.app</code> 계정의 첫 비밀번호예요. 8자 이상으로 정하면 바로 로그인되고, 일반 사용자 가입도 열려요.
        </span>
      </div>
      <SetupForm account={account} />
    </section>
  );
}
