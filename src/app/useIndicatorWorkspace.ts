import { useCallback } from 'react';
import {
  clearIndicatorDeletionSync,
  recordIndicatorDeletionSync,
} from '../services/paperStorage';
import {
  validateAddIndicatorAction,
  validateIndicatorUpdateAction,
  validateRemoveIndicatorAction,
  validateToggleIndicatorAction,
} from '../validation/index';
import { filterValidIndicators } from './terminalHelpers';
import { type IndicatorDefinition, type IndicatorInstance } from '../indicators/types';
import type { useTerminalShellState } from './useTerminalShellState';
import type { useAccountWorkspaceState } from './useAccountWorkspaceState';

type ShellApi = ReturnType<typeof useTerminalShellState>;
type AccountApi = ReturnType<typeof useAccountWorkspaceState>;

export interface IndicatorWorkspaceDeps {
  shell: ShellApi;
  account: AccountApi;
}

export interface IndicatorWorkspaceApi {
  handleAddIndicator: (def: IndicatorDefinition) => void;
  handleRemoveIndicator: (instanceId: string) => void;
  handleToggleIndicatorVisibility: (instanceId: string) => void;
  handleUpdateIndicatorParams: (
    instanceId: string,
    paramPatch: Record<string, number | boolean | string>
  ) => void;
}

export function useIndicatorWorkspace(deps: IndicatorWorkspaceDeps): IndicatorWorkspaceApi {
  const { shell, account } = deps;
  const {
    setActiveIndicators,
    latestIndicatorsRef,
    userMutatedIndicatorsRef,
    hasSavedIndicatorsTierRef,
    lastLocalIndicatorEditAtMsRef,
  } = shell;
  const { latestUserRef } = account;
  const applyIndicatorMutation = useCallback(
    (mutator: (prev: IndicatorInstance[]) => IndicatorInstance[]) => {
      const prev = latestIndicatorsRef.current;
      const next = filterValidIndicators(mutator(prev));
      const nowMs = Date.now();
      const curUser = latestUserRef.current;
      const verifiedUid = curUser && curUser.isLocalAccount ? curUser.uid : undefined;
      const tombstoneScope = verifiedUid ?? 'guest';

      const nextInstanceIds = new Set(next.map((i) => i.instanceId));
      const nextIds = new Set(next.map((i) => i.id));
      for (const oldInst of prev) {
        if (!nextInstanceIds.has(oldInst.instanceId)) {
          recordIndicatorDeletionSync(oldInst.instanceId, tombstoneScope);
        }
        if (!nextIds.has(oldInst.id)) {
          recordIndicatorDeletionSync(oldInst.id, tombstoneScope);
        }
      }
      for (const newInst of next) {
        clearIndicatorDeletionSync(newInst.instanceId, tombstoneScope);
        clearIndicatorDeletionSync(newInst.id, tombstoneScope);
      }

      latestIndicatorsRef.current = next;
      userMutatedIndicatorsRef.current = true;
      hasSavedIndicatorsTierRef.current = true;
      lastLocalIndicatorEditAtMsRef.current = nowMs;
      setActiveIndicators(next);

      // Sync journaling is owned by the workspace persistence effect that runs
      // on every activeIndicators change; writing here duplicated the serialization
      // on every indicator toggle/param edit.
    },
    []
  );

  const handleAddIndicator = useCallback(
    (def: IndicatorDefinition) => {
      applyIndicatorMutation((prev) => {
        const addRes = validateAddIndicatorAction({
          indicatorId: def.id,
          existingIndicators: prev,
          allowMultiple: def.allowMultiple,
        });
        if (!addRes.ok) {
          return prev;
        }
        return [
          ...prev,
          {
            instanceId: `${def.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            id: def.id,
            name: def.name,
            visible: true,
            params: { ...def.defaultParams },
          },
        ];
      });
    },
    [applyIndicatorMutation]
  );

  const handleRemoveIndicator = useCallback(
    (instanceId: string) => {
      applyIndicatorMutation((prev) => {
        const rmRes = validateRemoveIndicatorAction({
          instanceId,
          existingIndicators: prev,
        });
        if (!rmRes.ok) return prev;
        return prev.filter((i) => i.instanceId !== rmRes.value.target.instanceId);
      });
    },
    [applyIndicatorMutation]
  );

  const handleToggleIndicatorVisibility = useCallback(
    (instanceId: string) => {
      applyIndicatorMutation((prev) => {
        const tgRes = validateToggleIndicatorAction({
          instanceId,
          existingIndicators: prev,
        });
        if (!tgRes.ok) return prev;
        return prev.map((i) =>
          i.instanceId === tgRes.value.target.instanceId
            ? { ...i, visible: tgRes.value.nextVisible }
            : i
        );
      });
    },
    [applyIndicatorMutation]
  );

  const handleUpdateIndicatorParams = useCallback(
    (instanceId: string, paramPatch: Record<string, number | boolean | string>) => {
      applyIndicatorMutation((prev) => {
        const upRes = validateIndicatorUpdateAction({
          instanceId,
          rawPatch: paramPatch,
          existingIndicators: prev,
        });
        if (!upRes.ok) return prev;
        return prev.map((i) =>
          i.instanceId === upRes.value.target.instanceId
            ? { ...i, params: upRes.value.mergedParams }
            : i
        );
      });
    },
    [applyIndicatorMutation]
  );
  return {
    handleAddIndicator,
    handleRemoveIndicator,
    handleToggleIndicatorVisibility,
    handleUpdateIndicatorParams,
  };
}
