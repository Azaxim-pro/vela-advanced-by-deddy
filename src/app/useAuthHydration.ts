import { useEffect } from 'react';
import { auth, onAuthStateChanged } from '../services/localAuth';
import { createAuthStateChangeHandler } from './authStateHandler';
import type { AuthSubscriptionReg } from './attachLocalSubscriptions';
import type { useTerminalShellState } from './useTerminalShellState';
import type { usePaperTradingState } from './usePaperTradingState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type PaperApi = ReturnType<typeof usePaperTradingState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface AuthHydrationDeps {
  shell: ShellApi;
  paper: PaperApi;
  account: AccountApi;
}

/**
 * Listen to akun lokal state and attach real-time database lokal workspace
 * listeners. The original effect body lives in `authStateHandler.ts` /
 * `attachLocalSubscriptions.ts`; the `reg` container preserves the shared
 * mutable `unsubWorkspace` / `unsubPaper` handles and `activeRun` flag that
 * the inline handler and this cleanup previously closed over.
 */
export function useAuthHydration(deps: AuthHydrationDeps): void {
  const { shell, paper, account } = deps;
  const {
    enqueuePaperWrite,
    persistPaperLocal,
    attachLocalSubscriptionsRef,
    localAttachedUidRef,
  } = paper;
  useEffect(() => {
    const reg: AuthSubscriptionReg = {
      activeRun: true,
      unsubWorkspace: null,
      unsubPaper: null,
    };
    const unsubAuth = onAuthStateChanged(
      auth,
      createAuthStateChangeHandler({ reg, shell, paper, account })
    );

    return () => {
      reg.activeRun = false;
      attachLocalSubscriptionsRef.current = null;
      localAttachedUidRef.current = null;
      if (reg.unsubWorkspace) reg.unsubWorkspace();
      if (reg.unsubPaper) reg.unsubPaper();
      unsubAuth();
    };
  }, [enqueuePaperWrite, persistPaperLocal]);
}
