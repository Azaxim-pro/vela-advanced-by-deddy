export * from './core.ts';
export * from './indicatorValidation.ts';
export * from './marketValidation.ts';
export * from './paperTradingValidation.ts';
export * from './workspaceValidation.ts';

import type { ValidationResult } from './core.ts';
import {
  validateAddIndicatorAction,
  validateIndicatorUpdateAction,
  validateRemoveIndicatorAction,
  validateToggleIndicatorAction,
} from './indicatorValidation.ts';
import {
  validateBinanceProxyRequest,
  validateCandleColorsInput,
  validateExportMultiTfInput,
  validateSearchQuery,
  validateStreamParams,
  validateSymbolAsset,
} from './marketValidation.ts';
import {
  validateBalanceTransaction,
  validateClosePaperOrderAction,
  validateOpenPaperOrderInput,
  validatePaperBalanceUpdate,
  validateTargetsForOrdersDetailed,
  validateWitaCalendarInput,
} from './paperTradingValidation.ts';
import {
  validateWatchlistItemInput,
  validateWorkspacePref,
  validateWorkspaceSyncPayload,
} from './workspaceValidation.ts';

export const SYSTEM_VALIDATION_DOMAINS = [
  'paper_trading.open_order',
  'paper_trading.close_order',
  'paper_trading.update_targets',
  'paper_trading.update_balance',
  'paper_trading.balance_transaction',
  'paper_trading.wita_calendar',
  'indicators.add',
  'indicators.update_params',
  'indicators.toggle_visible',
  'indicators.remove',
  'market.symbol_asset',
  'market.candle_colors',
  'market.binance_proxy',
  'market.stream_params',
  'market.search_query',
  'workspace.preferences',
  'workspace.watchlist_item',
  'workspace.sync_payload',
  'export.multi_tf_pdf',
] as const;

export type SystemValidationDomain = (typeof SYSTEM_VALIDATION_DOMAINS)[number];

export type DomainActionInput =
  | { domain: 'paper_trading.open_order'; payload: Parameters<typeof validateOpenPaperOrderInput>[0] }
  | { domain: 'paper_trading.close_order'; payload: Parameters<typeof validateClosePaperOrderAction>[0] }
  | {
      domain: 'paper_trading.update_targets';
      payload: {
        targetOrders: Parameters<typeof validateTargetsForOrdersDetailed>[0];
        refPrice: number;
        nextTp: number | null | undefined;
        nextSl: number | null | undefined;
        requireAtLeastOneTargetParam?: boolean;
      };
    }
  | { domain: 'paper_trading.update_balance'; payload: Parameters<typeof validatePaperBalanceUpdate>[0] }
  | { domain: 'paper_trading.balance_transaction'; payload: Parameters<typeof validateBalanceTransaction>[0] }
  | { domain: 'paper_trading.wita_calendar'; payload: Parameters<typeof validateWitaCalendarInput>[0] }
  | { domain: 'indicators.add'; payload: Parameters<typeof validateAddIndicatorAction>[0] }
  | { domain: 'indicators.update_params'; payload: Parameters<typeof validateIndicatorUpdateAction>[0] }
  | { domain: 'indicators.toggle_visible'; payload: Parameters<typeof validateToggleIndicatorAction>[0] }
  | { domain: 'indicators.remove'; payload: Parameters<typeof validateRemoveIndicatorAction>[0] }
  | { domain: 'market.symbol_asset'; payload: unknown }
  | { domain: 'market.candle_colors'; payload: unknown }
  | { domain: 'market.binance_proxy'; payload: Parameters<typeof validateBinanceProxyRequest>[0] }
  | { domain: 'market.stream_params'; payload: Parameters<typeof validateStreamParams>[0] }
  | { domain: 'market.search_query'; payload: unknown }
  | { domain: 'workspace.preferences'; payload: unknown }
  | { domain: 'workspace.watchlist_item'; payload: unknown }
  | { domain: 'workspace.sync_payload'; payload: unknown }
  | { domain: 'export.multi_tf_pdf'; payload: Parameters<typeof validateExportMultiTfInput>[0] };

export function validateDomainAction(action: DomainActionInput): ValidationResult<unknown> {
  switch (action.domain) {
    case 'paper_trading.open_order':
      return validateOpenPaperOrderInput(action.payload);
    case 'paper_trading.close_order':
      return validateClosePaperOrderAction(action.payload);
    case 'paper_trading.update_targets':
      return validateTargetsForOrdersDetailed(
        action.payload.targetOrders,
        action.payload.refPrice,
        action.payload.nextTp,
        action.payload.nextSl,
        { requireAtLeastOneTargetParam: action.payload.requireAtLeastOneTargetParam }
      );
    case 'paper_trading.update_balance':
      return validatePaperBalanceUpdate(action.payload);
    case 'paper_trading.balance_transaction':
      return validateBalanceTransaction(action.payload);
    case 'paper_trading.wita_calendar':
      return validateWitaCalendarInput(action.payload);
    case 'indicators.add':
      return validateAddIndicatorAction(action.payload);
    case 'indicators.update_params':
      return validateIndicatorUpdateAction(action.payload);
    case 'indicators.toggle_visible':
      return validateToggleIndicatorAction(action.payload);
    case 'indicators.remove':
      return validateRemoveIndicatorAction(action.payload);
    case 'market.symbol_asset':
      return validateSymbolAsset(action.payload);
    case 'market.candle_colors':
      return validateCandleColorsInput(action.payload);
    case 'market.binance_proxy':
      return validateBinanceProxyRequest(action.payload);
    case 'market.stream_params':
      return validateStreamParams(action.payload);
    case 'market.search_query':
      return validateSearchQuery(action.payload);
    case 'workspace.preferences':
      return validateWorkspacePref(action.payload);
    case 'workspace.watchlist_item':
      return validateWatchlistItemInput(action.payload);
    case 'workspace.sync_payload':
      return validateWorkspaceSyncPayload(action.payload);
    case 'export.multi_tf_pdf':
      return validateExportMultiTfInput(action.payload);
  }
}
