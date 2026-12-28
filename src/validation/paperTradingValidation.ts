import type { MarketType } from '../types/market.ts';
import type {
  PaperCloseReason,
  PaperOrder,
  PaperOrderSide,
  PaperOrderStatus,
  PaperStatsTimeframe,
} from '../types/paperTrading.ts';
import {
  failResult,
  okResult,
  validateEnum,
  validateFiniteNumber,
  validateMarket,
  validatePlainObject,
  validateString,
  validateSymbol,
  type ValidationResult,
} from './core.ts';

export const VALID_ORDER_SIDES: readonly PaperOrderSide[] = ['LONG', 'SHORT'] as const;
export const VALID_ORDER_STATUSES: readonly PaperOrderStatus[] = ['open', 'closed'] as const;
export const VALID_CLOSE_REASONS: readonly PaperCloseReason[] = [
  'OPEN',
  'MANUAL',
  'TP',
  'SL',
  'LIQ',
] as const;
export const VALID_EXECUTION_CLOSE_REASONS = ['MANUAL', 'TP', 'SL', 'LIQ'] as const;
export const VALID_STATS_TIMEFRAMES: readonly PaperStatsTimeframe[] = [
  'today',
  '1w',
  '1m',
  '1y',
  'all',
] as const;

export const MAX_PAPER_BALANCE_USD = 1_000_000_000;
export const MAX_PAPER_POSITIONS_PER_SUBMIT = 2_000;
export const MIN_PAPER_LOT_SIZE = 1e-8;
export const MAX_PAPER_LOT_SIZE = 1_000_000_000;
export const MAX_PAPER_LEVERAGE = 100;

function computeLiqPricePure(
  side: PaperOrderSide,
  entryPrice: number,
  leverage: number
): number | null {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || leverage <= 1) return null;
  const maintenanceMarginBuffer = 0.9;
  if (side === 'LONG') {
    const liq = entryPrice * (1 - maintenanceMarginBuffer / leverage);
    return liq > 0 ? liq : null;
  }
  return entryPrice * (1 + maintenanceMarginBuffer / leverage);
}

export function validateStatsTimeframe(
  raw: unknown,
  field = 'statsTimeframe'
): ValidationResult<PaperStatsTimeframe> {
  return validateEnum(raw, VALID_STATS_TIMEFRAMES, field, 'L1_SYNTAX');
}

export function validatePaperBalanceUpdate(input: {
  balance: unknown;
  initialBalance?: unknown;
  lockedMargin?: unknown;
  resetInitial?: boolean;
}): ValidationResult<{
  balance: number;
  initialBalance?: number;
}> {
  const balRes = validateFiniteNumber(input.balance, 'balance', {
    min: 0,
    max: MAX_PAPER_BALANCE_USD,
    layer: 'L1_SYNTAX',
  });
  if (!balRes.ok) return balRes;

  const lockedRes = validateFiniteNumber(input.lockedMargin ?? 0, 'lockedMargin', {
    min: 0,
    layer: 'L1_SYNTAX',
  });
  if (!lockedRes.ok) return lockedRes;

  if (balRes.value < lockedRes.value - 1e-6) {
    return failResult(
      'L2_SEMANTIC',
      'BALANCE_BELOW_LOCKED_MARGIN',
      `Saldo total ($${balRes.value.toFixed(2)}) tidak boleh lebih kecil dari margin terkunci posisi terbuka ($${lockedRes.value.toFixed(2)}).`,
      'balance'
    );
  }

  let initialBalance: number | undefined;
  if (input.initialBalance !== undefined) {
    const initRes = validateFiniteNumber(input.initialBalance, 'initialBalance', {
      min: 0,
      max: MAX_PAPER_BALANCE_USD,
      layer: 'L1_SYNTAX',
    });
    if (!initRes.ok) return initRes;
    initialBalance = initRes.value;
  } else if (input.resetInitial) {
    initialBalance = balRes.value;
  }

  return okResult({ balance: balRes.value, initialBalance }, 'L4_ACTION_OUTPUT');
}

export type BalanceTransactionType = 'deposit' | 'withdraw';
export const VALID_BALANCE_TRANSACTION_TYPES: readonly BalanceTransactionType[] = [
  'deposit',
  'withdraw',
] as const;

export function validateBalanceTransaction(input: {
  type: unknown;
  amount: unknown;
  currentBalance: unknown;
  currentInitialBalance?: unknown;
  lockedMargin?: unknown;
}): ValidationResult<{
  type: BalanceTransactionType;
  amount: number;
  nextBalance: number;
  nextInitialBalance: number;
}> {
  const typeRes = validateEnum(
    input.type,
    VALID_BALANCE_TRANSACTION_TYPES,
    'transactionType',
    'L1_SYNTAX'
  );
  if (!typeRes.ok) return typeRes;

  const amountRes = validateFiniteNumber(input.amount, 'amount', {
    exclusiveMin: 0,
    max: MAX_PAPER_BALANCE_USD,
    layer: 'L1_SYNTAX',
  });
  if (!amountRes.ok) return amountRes;

  const cleanAmount = Number(amountRes.value.toFixed(2));
  if (!Number.isFinite(cleanAmount) || cleanAmount < 0.01) {
    return failResult(
      'L2_SEMANTIC',
      'AMOUNT_TOO_SMALL',
      `Nominal ${typeRes.value === 'deposit' ? 'deposit' : 'penarikan'} minimal $0.01.`,
      'amount'
    );
  }

  const curBalRes = validateFiniteNumber(input.currentBalance, 'currentBalance', {
    min: 0,
    max: MAX_PAPER_BALANCE_USD,
    layer: 'L1_SYNTAX',
  });
  if (!curBalRes.ok) return curBalRes;

  const lockedRes = validateFiniteNumber(input.lockedMargin ?? 0, 'lockedMargin', {
    min: 0,
    layer: 'L1_SYNTAX',
  });
  if (!lockedRes.ok) return lockedRes;

  const curInitialRes = validateFiniteNumber(
    input.currentInitialBalance ?? curBalRes.value,
    'currentInitialBalance',
    {
      min: 0,
      max: MAX_PAPER_BALANCE_USD,
      layer: 'L1_SYNTAX',
    }
  );
  if (!curInitialRes.ok) return curInitialRes;

  if (typeRes.value === 'deposit') {
    const nextBalance = Number((curBalRes.value + cleanAmount).toFixed(2));
    if (nextBalance > MAX_PAPER_BALANCE_USD) {
      return failResult(
        'L2_SEMANTIC',
        'BALANCE_EXCEEDS_MAX',
        `Total saldo setelah deposit ($${nextBalance.toFixed(2)}) melebihi batas maksimal $${MAX_PAPER_BALANCE_USD.toLocaleString('en-US')}.`,
        'amount'
      );
    }
    const nextInitialBalance = Math.min(
      MAX_PAPER_BALANCE_USD,
      Number((curInitialRes.value + cleanAmount).toFixed(2))
    );
    return okResult(
      {
        type: 'deposit',
        amount: cleanAmount,
        nextBalance,
        nextInitialBalance,
      },
      'L4_ACTION_OUTPUT'
    );
  }

  const availableBalance = Math.max(0, Number((curBalRes.value - lockedRes.value).toFixed(2)));
  if (availableBalance < 0.01) {
    return failResult(
      'L2_SEMANTIC',
      'NO_WITHDRAWABLE_BALANCE',
      'Saldo tersedia $0.00 karena dana sedang menjadi margin posisi terbuka.',
      'amount'
    );
  }
  if (cleanAmount > availableBalance + 1e-6) {
    return failResult(
      'L2_SEMANTIC',
      'WITHDRAW_EXCEEDS_AVAILABLE',
      `Nominal penarikan ($${cleanAmount.toFixed(2)}) melebihi saldo tersedia ($${availableBalance.toFixed(2)}).`,
      'amount'
    );
  }

  const rawNextBalance = Number((curBalRes.value - cleanAmount).toFixed(2));
  const nextBalance = Math.max(
    lockedRes.value > 0 ? Number(lockedRes.value.toFixed(2)) : 0,
    rawNextBalance
  );
  const nextInitialBalance = Math.max(
    0,
    Number((curInitialRes.value - cleanAmount).toFixed(2))
  );

  return okResult(
    {
      type: 'withdraw',
      amount: cleanAmount,
      nextBalance,
      nextInitialBalance,
    },
    'L4_ACTION_OUTPUT'
  );
}

export function validateOpenPaperOrderInput(input: {
  symbol: unknown;
  market: unknown;
  side: unknown;
  lots: unknown;
  positionCount?: unknown;
  leverage: unknown;
  entryPrice: unknown;
  takeProfit?: unknown;
  stopLoss?: unknown;
  availableBalance: unknown;
}): ValidationResult<{
  symbol: string;
  market: MarketType;
  side: PaperOrderSide;
  lots: number;
  positionCount: number;
  leverage: number;
  entryPrice: number;
  takeProfit: number | null;
  stopLoss: number | null;
  marginPerOrder: number;
  totalMargin: number;
  liquidationPrice: number | null;
}> {
  const symRes = validateSymbol(input.symbol, 'symbol');
  if (!symRes.ok) return symRes;

  const mktRes = validateMarket(input.market, 'market');
  if (!mktRes.ok) return mktRes;

  const sideRes = validateEnum(input.side, VALID_ORDER_SIDES, 'side');
  if (!sideRes.ok) return sideRes;

  const entryRes = validateFiniteNumber(input.entryPrice, 'entryPrice', {
    exclusiveMin: 0,
    layer: 'L1_SYNTAX',
  });
  if (!entryRes.ok) return entryRes;

  const lotsRes = validateFiniteNumber(input.lots, 'lots', {
    min: MIN_PAPER_LOT_SIZE,
    max: MAX_PAPER_LOT_SIZE,
    layer: 'L1_SYNTAX',
  });
  if (!lotsRes.ok) return lotsRes;

  const countRes = validateFiniteNumber(input.positionCount ?? 1, 'positionCount', {
    integer: true,
    min: 1,
    max: MAX_PAPER_POSITIONS_PER_SUBMIT,
    layer: 'L1_SYNTAX',
  });
  if (!countRes.ok) return countRes;

  const levRes = validateFiniteNumber(input.leverage, 'leverage', {
    integer: true,
    min: 1,
    max: MAX_PAPER_LEVERAGE,
    layer: 'L1_SYNTAX',
  });
  if (!levRes.ok) return levRes;

  const availRes = validateFiniteNumber(input.availableBalance, 'availableBalance', {
    min: 0,
    layer: 'L1_SYNTAX',
  });
  if (!availRes.ok) return availRes;

  let takeProfit: number | null = null;
  if (input.takeProfit !== undefined && input.takeProfit !== null && input.takeProfit !== '') {
    const tpRes = validateFiniteNumber(input.takeProfit, 'takeProfit', {
      exclusiveMin: 0,
      layer: 'L1_SYNTAX',
    });
    if (!tpRes.ok) return tpRes;
    takeProfit = tpRes.value;
  }

  let stopLoss: number | null = null;
  if (input.stopLoss !== undefined && input.stopLoss !== null && input.stopLoss !== '') {
    const slRes = validateFiniteNumber(input.stopLoss, 'stopLoss', {
      exclusiveMin: 0,
      layer: 'L1_SYNTAX',
    });
    if (!slRes.ok) return slRes;
    stopLoss = slRes.value;
  }

  // Layer 2: Notional, margin & available balance invariants
  const marginPerOrder = (lotsRes.value * entryRes.value) / levRes.value;
  const totalMargin = marginPerOrder * countRes.value;
  if (!Number.isFinite(marginPerOrder) || !Number.isFinite(totalMargin) || totalMargin <= 0) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_MARGIN_CALCULATION',
      'Perhitungan margin order menghasilkan nilai tidak valid.',
      'lots'
    );
  }

  if (totalMargin > availRes.value + 1e-6) {
    return failResult(
      'L2_SEMANTIC',
      'INSUFFICIENT_AVAILABLE_BALANCE',
      `Margin dibutuhkan ($${totalMargin.toFixed(2)}) melebihi saldo tersedia ($${availRes.value.toFixed(2)}).`,
      'lots'
    );
  }

  // Layer 2: Directional TP / SL invariants
  if (takeProfit !== null) {
    if (sideRes.value === 'LONG' && takeProfit <= entryRes.value) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_TP_DIRECTION',
        'Take Profit LONG harus berada di atas harga entry.',
        'takeProfit'
      );
    }
    if (sideRes.value === 'SHORT' && takeProfit >= entryRes.value) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_TP_DIRECTION',
        'Take Profit SHORT harus berada di bawah harga entry.',
        'takeProfit'
      );
    }
  }

  if (stopLoss !== null) {
    if (sideRes.value === 'LONG' && stopLoss >= entryRes.value) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_SL_DIRECTION',
        'Stop Loss LONG harus berada di bawah harga entry.',
        'stopLoss'
      );
    }
    if (sideRes.value === 'SHORT' && stopLoss <= entryRes.value) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_SL_DIRECTION',
        'Stop Loss SHORT harus berada di atas harga entry.',
        'stopLoss'
      );
    }
  }

  if (takeProfit !== null && stopLoss !== null) {
    if (sideRes.value === 'LONG' && takeProfit <= stopLoss) {
      return failResult(
        'L2_SEMANTIC',
        'TP_SL_CONFLICT',
        'Take Profit LONG harus lebih tinggi dari Stop Loss.',
        'takeProfit'
      );
    }
    if (sideRes.value === 'SHORT' && takeProfit >= stopLoss) {
      return failResult(
        'L2_SEMANTIC',
        'TP_SL_CONFLICT',
        'Take Profit SHORT harus lebih rendah dari Stop Loss.',
        'takeProfit'
      );
    }
  }

  const liquidationPrice = computeLiqPricePure(sideRes.value, entryRes.value, levRes.value);
  if (stopLoss !== null && liquidationPrice !== null) {
    if (sideRes.value === 'LONG' && stopLoss <= liquidationPrice) {
      return failResult(
        'L2_SEMANTIC',
        'SL_BEYOND_LIQUIDATION',
        `Stop Loss LONG ($${stopLoss}) tidak valid karena lebih rendah/sama dengan harga likuidasi ($${liquidationPrice.toFixed(2)}).`,
        'stopLoss'
      );
    }
    if (sideRes.value === 'SHORT' && stopLoss >= liquidationPrice) {
      return failResult(
        'L2_SEMANTIC',
        'SL_BEYOND_LIQUIDATION',
        `Stop Loss SHORT ($${stopLoss}) tidak valid karena lebih tinggi/sama dengan harga likuidasi ($${liquidationPrice.toFixed(2)}).`,
        'stopLoss'
      );
    }
  }

  return okResult(
    {
      symbol: symRes.value,
      market: mktRes.value,
      side: sideRes.value,
      lots: lotsRes.value,
      positionCount: countRes.value,
      leverage: levRes.value,
      entryPrice: entryRes.value,
      takeProfit,
      stopLoss,
      marginPerOrder,
      totalMargin,
      liquidationPrice,
    },
    'L4_ACTION_OUTPUT'
  );
}

export function validateClosePaperOrderAction(input: {
  orders: PaperOrder[];
  orderId: unknown;
  exitPrice: unknown;
  closeReason?: unknown;
}): ValidationResult<{
  order: PaperOrder;
  exitPrice: number;
  closeReason: Exclude<PaperCloseReason, 'OPEN'>;
}> {
  const idRes = validateString(input.orderId, 'orderId', {
    minLength: 2,
    maxLength: 120,
  });
  if (!idRes.ok) return idRes;

  const reasonRes = validateEnum(
    input.closeReason ?? 'MANUAL',
    VALID_EXECUTION_CLOSE_REASONS,
    'closeReason',
    'L1_SYNTAX'
  );
  if (!reasonRes.ok) return reasonRes;

  const exitRes = validateFiniteNumber(input.exitPrice, 'exitPrice', {
    exclusiveMin: 0,
    layer: 'L1_SYNTAX',
  });
  if (!exitRes.ok) return exitRes;

  const order = input.orders.find((o) => o.orderId === idRes.value);
  if (!order) {
    return failResult(
      'L2_SEMANTIC',
      'ORDER_NOT_FOUND',
      `Order "${idRes.value}" tidak ditemukan.`,
      'orderId'
    );
  }
  if (order.status !== 'open') {
    return failResult(
      'L2_SEMANTIC',
      'ORDER_ALREADY_CLOSED',
      `Order "${idRes.value}" sudah ditutup dan tidak dapat diubah lagi.`,
      'orderId'
    );
  }

  return okResult(
    {
      order,
      exitPrice: exitRes.value,
      closeReason: reasonRes.value,
    },
    'L4_ACTION_OUTPUT'
  );
}

export function validateTargetsForOrdersDetailed(
  targetOrders: PaperOrder[],
  refPrice: number,
  nextTp: number | null | undefined,
  nextSl: number | null | undefined,
  options: { requireAtLeastOneTargetParam?: boolean } = {}
): ValidationResult<{
  takeProfit: number | null | undefined;
  stopLoss: number | null | undefined;
}> {
  if (targetOrders.length === 0) {
    return failResult(
      'L2_SEMANTIC',
      'NO_OPEN_ORDERS_SELECTED',
      'Tidak ada order aktif yang dipilih.',
      'orders'
    );
  }

  if (options.requireAtLeastOneTargetParam && nextTp === undefined && nextSl === undefined) {
    return failResult(
      'L2_SEMANTIC',
      'NO_TARGET_SPECIFIED',
      'Minimal salah satu Take Profit atau Stop Loss harus ditentukan.',
      'takeProfit'
    );
  }

  const closedOrder = targetOrders.find((o) => o.status !== 'open');
  if (closedOrder) {
    return failResult(
      'L2_SEMANTIC',
      'ORDER_ALREADY_CLOSED',
      `Order "${closedOrder.orderId}" sudah berstatus closed sehingga target tidak dapat diubah.`,
      'orders'
    );
  }

  const hasLong = targetOrders.some((o) => o.side === 'LONG');
  const hasShort = targetOrders.some((o) => o.side === 'SHORT');
  const hasMixedSides = hasLong && hasShort;

  if (nextTp !== undefined && nextTp !== null) {
    const tpRes = validateFiniteNumber(nextTp, 'takeProfit', {
      exclusiveMin: 0,
      layer: 'L1_SYNTAX',
    });
    if (!tpRes.ok) {
      return failResult('L1_SYNTAX', 'INVALID_TP', 'TP harus berupa angka > 0.', 'takeProfit');
    }
    if (Number.isFinite(refPrice) && refPrice > 0) {
      if (hasLong && tpRes.value <= refPrice) {
        return failResult(
          'L2_SEMANTIC',
          hasMixedSides ? 'MIXED_SIDE_TARGET_COLLISION' : 'INVALID_TP_DIRECTION',
          hasMixedSides
            ? 'Aset ini memiliki posisi LONG & SHORT. Pilih filter sisi (LONG atau SHORT) agar TP tidak bertabrakan.'
            : 'TP LONG harus di atas harga market saat ini.',
          'takeProfit'
        );
      }
      if (hasShort && tpRes.value >= refPrice) {
        return failResult(
          'L2_SEMANTIC',
          hasMixedSides ? 'MIXED_SIDE_TARGET_COLLISION' : 'INVALID_TP_DIRECTION',
          hasMixedSides
            ? 'Aset ini memiliki posisi LONG & SHORT. Pilih filter sisi (LONG atau SHORT) agar TP tidak bertabrakan.'
            : 'TP SHORT harus di bawah harga market saat ini.',
          'takeProfit'
        );
      }
    }
  }

  if (nextSl !== undefined && nextSl !== null) {
    const slRes = validateFiniteNumber(nextSl, 'stopLoss', {
      exclusiveMin: 0,
      layer: 'L1_SYNTAX',
    });
    if (!slRes.ok) {
      return failResult('L1_SYNTAX', 'INVALID_SL', 'SL harus berupa angka > 0.', 'stopLoss');
    }
    if (Number.isFinite(refPrice) && refPrice > 0) {
      if (hasLong && slRes.value >= refPrice) {
        return failResult(
          'L2_SEMANTIC',
          hasMixedSides ? 'MIXED_SIDE_TARGET_COLLISION' : 'INVALID_SL_DIRECTION',
          hasMixedSides
            ? 'Aset ini memiliki posisi LONG & SHORT. Pilih filter sisi (LONG atau SHORT) agar SL tidak bertabrakan.'
            : 'SL LONG harus di bawah harga market saat ini.',
          'stopLoss'
        );
      }
      if (hasShort && slRes.value <= refPrice) {
        return failResult(
          'L2_SEMANTIC',
          hasMixedSides ? 'MIXED_SIDE_TARGET_COLLISION' : 'INVALID_SL_DIRECTION',
          hasMixedSides
            ? 'Aset ini memiliki posisi LONG & SHORT. Pilih filter sisi (LONG atau SHORT) agar SL tidak bertabrakan.'
            : 'SL SHORT harus di atas harga market saat ini.',
          'stopLoss'
        );
      }
    }

    for (const order of targetOrders) {
      if (order.leverage > 1 && order.liquidationPrice !== null) {
        if (order.side === 'LONG' && slRes.value <= order.liquidationPrice) {
          return failResult(
            'L2_SEMANTIC',
            'SL_BEYOND_LIQUIDATION',
            `SL LONG ($${slRes.value}) lebih rendah/sama dengan harga likuidasi posisi ($${order.liquidationPrice.toFixed(2)}).`,
            'stopLoss'
          );
        }
        if (order.side === 'SHORT' && slRes.value >= order.liquidationPrice) {
          return failResult(
            'L2_SEMANTIC',
            'SL_BEYOND_LIQUIDATION',
            `SL SHORT ($${slRes.value}) lebih tinggi/sama dengan harga likuidasi posisi ($${order.liquidationPrice.toFixed(2)}).`,
            'stopLoss'
          );
        }
      }
    }
  }

  if (typeof nextTp === 'number' && typeof nextSl === 'number') {
    if (hasLong && nextTp <= nextSl) {
      return failResult(
        'L2_SEMANTIC',
        'TP_SL_CONFLICT',
        'TP LONG harus lebih tinggi dari SL.',
        'takeProfit'
      );
    }
    if (hasShort && nextTp >= nextSl) {
      return failResult(
        'L2_SEMANTIC',
        'TP_SL_CONFLICT',
        'TP SHORT harus lebih rendah dari SL.',
        'takeProfit'
      );
    }
  }

  return okResult({ takeProfit: nextTp, stopLoss: nextSl }, 'L2_SEMANTIC');
}

export function validatePaperOrderRecord(
  raw: unknown,
  field = 'order'
): ValidationResult<PaperOrder> {
  const objRes = validatePlainObject(raw, field, 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const idRes = validateString(o.orderId, `${field}.orderId`, {
    minLength: 2,
    maxLength: 120,
    pattern: /^[a-zA-Z0-9_-]{2,120}$/,
  });
  if (!idRes.ok) return idRes;

  const symRes = validateSymbol(o.symbol, `${field}.symbol`);
  if (!symRes.ok) return symRes;

  const mktRes = validateMarket(o.market, `${field}.market`);
  if (!mktRes.ok) return mktRes;

  const sideRes = validateEnum(o.side, VALID_ORDER_SIDES, `${field}.side`);
  if (!sideRes.ok) return sideRes;

  const statusRes = validateEnum(o.status, VALID_ORDER_STATUSES, `${field}.status`);
  if (!statusRes.ok) return statusRes;

  const reasonRes = validateEnum(o.closeReason, VALID_CLOSE_REASONS, `${field}.closeReason`);
  if (!reasonRes.ok) return reasonRes;

  const marginRes = validateFiniteNumber(o.marginUsd, `${field}.marginUsd`, {
    exclusiveMin: 0,
    max: MAX_PAPER_BALANCE_USD * 100,
  });
  if (!marginRes.ok) return marginRes;

  const levRes = validateFiniteNumber(o.leverage, `${field}.leverage`, {
    integer: true,
    min: 1,
    max: MAX_PAPER_LEVERAGE,
  });
  if (!levRes.ok) return levRes;

  const qtyRes = validateFiniteNumber(o.quantity, `${field}.quantity`, {
    min: MIN_PAPER_LOT_SIZE,
    max: MAX_PAPER_LOT_SIZE,
  });
  if (!qtyRes.ok) return qtyRes;

  const entryRes = validateFiniteNumber(o.entryPrice, `${field}.entryPrice`, {
    exclusiveMin: 0,
  });
  if (!entryRes.ok) return entryRes;

  const openedRes = validateFiniteNumber(o.openedAtMs, `${field}.openedAtMs`, {
    exclusiveMin: 0,
  });
  if (!openedRes.ok) return openedRes;

  const pnlRes = validateFiniteNumber(o.realizedPnlUsd ?? 0, `${field}.realizedPnlUsd`);
  if (!pnlRes.ok) return pnlRes;
  const roeRes = validateFiniteNumber(o.roePct ?? 0, `${field}.roePct`);
  if (!roeRes.ok) return roeRes;

  let exitPrice: number | null = null;
  if (o.exitPrice !== null && o.exitPrice !== undefined) {
    const exitRes = validateFiniteNumber(o.exitPrice, `${field}.exitPrice`, {
      exclusiveMin: 0,
    });
    if (!exitRes.ok) return exitRes;
    exitPrice = exitRes.value;
  }

  let closedAtMs: number | null = null;
  if (o.closedAtMs !== null && o.closedAtMs !== undefined) {
    const closedRes = validateFiniteNumber(o.closedAtMs, `${field}.closedAtMs`, {
      exclusiveMin: 0,
    });
    if (!closedRes.ok) return closedRes;
    closedAtMs = closedRes.value;
  }

  let takeProfit: number | null = null;
  if (o.takeProfit !== null && o.takeProfit !== undefined) {
    const tpRes = validateFiniteNumber(o.takeProfit, `${field}.takeProfit`, {
      exclusiveMin: 0,
    });
    if (!tpRes.ok) return tpRes;
    takeProfit = tpRes.value;
  }

  let stopLoss: number | null = null;
  if (o.stopLoss !== null && o.stopLoss !== undefined) {
    const slRes = validateFiniteNumber(o.stopLoss, `${field}.stopLoss`, {
      exclusiveMin: 0,
    });
    if (!slRes.ok) return slRes;
    stopLoss = slRes.value;
  }

  let liquidationPrice: number | null = null;
  if (o.liquidationPrice !== null && o.liquidationPrice !== undefined) {
    const liqRes = validateFiniteNumber(o.liquidationPrice, `${field}.liquidationPrice`, {
      exclusiveMin: 0,
    });
    if (!liqRes.ok) return liqRes;
    liquidationPrice = liqRes.value;
  }

  // Layer 2/3 state coherence invariants
  if (statusRes.value === 'open') {
    if (reasonRes.value !== 'OPEN') {
      return failResult(
        'L3_PERSISTENCE',
        'OPEN_ORDER_INVALID_REASON',
        `${field}: Order berstatus open wajib memiliki closeReason 'OPEN'.`,
        `${field}.closeReason`
      );
    }
    if (exitPrice !== null || closedAtMs !== null) {
      return failResult(
        'L3_PERSISTENCE',
        'OPEN_ORDER_HAS_EXIT',
        `${field}: Order berstatus open tidak boleh memiliki exitPrice atau closedAtMs.`,
        field
      );
    }
  } else {
    if (reasonRes.value === 'OPEN') {
      return failResult(
        'L3_PERSISTENCE',
        'CLOSED_ORDER_OPEN_REASON',
        `${field}: Order berstatus closed tidak boleh memiliki closeReason 'OPEN'.`,
        `${field}.closeReason`
      );
    }
    if (exitPrice === null || closedAtMs === null) {
      return failResult(
        'L3_PERSISTENCE',
        'CLOSED_ORDER_MISSING_EXIT',
        `${field}: Order berstatus closed wajib memiliki exitPrice dan closedAtMs valid.`,
        field
      );
    }
    if (closedAtMs < openedRes.value) {
      return failResult(
        'L2_SEMANTIC',
        'CLOSED_BEFORE_OPENED',
        `${field}: closedAtMs (${closedAtMs}) tidak boleh lebih awal dari openedAtMs (${openedRes.value}).`,
        `${field}.closedAtMs`
      );
    }
  }

  return okResult(
    {
      orderId: idRes.value,
      symbol: symRes.value,
      market: mktRes.value,
      side: sideRes.value,
      status: statusRes.value,
      marginUsd: marginRes.value,
      leverage: levRes.value,
      quantity: qtyRes.value,
      entryPrice: entryRes.value,
      exitPrice,
      takeProfit,
      stopLoss,
      liquidationPrice,
      realizedPnlUsd: pnlRes.value,
      roePct: roeRes.value,
      closeReason: reasonRes.value,
      openedAtMs: openedRes.value,
      closedAtMs,
    },
    'L3_PERSISTENCE'
  );
}

export function validatePaperOrdersBatch(
  rawList: unknown,
  maxItems = 5000
): ValidationResult<PaperOrder[]> {
  if (!Array.isArray(rawList)) {
    return failResult(
      'L1_SYNTAX',
      'INVALID_ORDERS_ARRAY',
      'orders harus berupa array.',
      'orders'
    );
  }
  if (rawList.length > maxItems) {
    return failResult(
      'L1_SYNTAX',
      'ORDERS_BATCH_TOO_LARGE',
      `Batch orders melebihi batas maksimal ${maxItems} item.`,
      'orders'
    );
  }

  const validOrders: PaperOrder[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const res = validatePaperOrderRecord(rawList[i], `orders[${i}]`);
    if (!res.ok) return res;
    validOrders.push(res.value);
  }
  return okResult(validOrders, 'L3_PERSISTENCE');
}

export function validateWitaCalendarInput(input: {
  mode: 'date' | 'month' | 'year';
  value: unknown;
}): ValidationResult<string> {
  const strRes = validateString(input.value, `calendar.${input.mode}`, {
    minLength: 4,
    maxLength: 10,
  });
  if (!strRes.ok) return strRes;
  const val = strRes.value;

  if (input.mode === 'year') {
    if (!/^\d{4}$/.test(val)) {
      return failResult(
        'L1_SYNTAX',
        'INVALID_YEAR_FORMAT',
        'Format tahun harus YYYY (4 digit).',
        'year'
      );
    }
    const y = Number(val);
    if (y < 2017 || y > 2100) {
      return failResult(
        'L2_SEMANTIC',
        'YEAR_OUT_OF_RANGE',
        'Tahun harus berada di rentang 2017-2100.',
        'year'
      );
    }
    return okResult(val, 'L2_SEMANTIC');
  }

  if (input.mode === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(val);
    if (!m) {
      return failResult(
        'L1_SYNTAX',
        'INVALID_MONTH_FORMAT',
        'Format bulan harus YYYY-MM.',
        'month'
      );
    }
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y < 2017 || y > 2100 || mo < 1 || mo > 12) {
      return failResult(
        'L2_SEMANTIC',
        'MONTH_OUT_OF_RANGE',
        'Bulan tidak valid (tahun 2017-2100, bulan 01-12).',
        'month'
      );
    }
    return okResult(val, 'L2_SEMANTIC');
  }

  const dMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
  if (!dMatch) {
    return failResult(
      'L1_SYNTAX',
      'INVALID_DATE_FORMAT',
      'Format tanggal harus YYYY-MM-DD.',
      'date'
    );
  }
  const year = Number(dMatch[1]);
  const month = Number(dMatch[2]);
  const day = Number(dMatch[3]);
  if (year < 2017 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return failResult(
      'L2_SEMANTIC',
      'DATE_OUT_OF_RANGE',
      `Tanggal "${val}" tidak valid.`,
      'date'
    );
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return failResult(
      'L2_SEMANTIC',
      'NONEXISTENT_CALENDAR_DATE',
      `Tanggal "${val}" tidak ada pada kalender.`,
      'date'
    );
  }
  return okResult(val, 'L2_SEMANTIC');
}
