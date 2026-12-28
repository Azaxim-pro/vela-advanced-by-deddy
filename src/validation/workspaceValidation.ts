import type { IndicatorInstance } from '../indicators/types.ts';
import type { CandleColorConfig, MarketType, Timeframe } from '../types/market.ts';
import {
  failResult,
  isPlainObject,
  isTimeframeSupportedForMarket,
  okResult,
  safeJsonParse,
  validateFiniteNumber,
  validateMarket,
  validatePlainObject,
  validateString,
  validateSymbol,
  validateTimeframe,
  validateTimeframeForMarket,
  type ValidationResult,
} from './core.ts';
import { validateIndicatorInstance } from './indicatorValidation.ts';
import { validateCandleColorsInput } from './marketValidation.ts';

export interface ValidatedWatchlistItem {
  id: string;
  symbol: string;
  market: MarketType;
  note: string;
  updatedAtMs: number;
}

export interface ValidatedWorkspacePref {
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
}

export interface ValidatedWorkspaceSyncPayload {
  symbol?: string;
  market?: MarketType;
  timeframe?: Timeframe;
  indicatorsJson?: string;
  watchlistJson?: string;
  candleColorsJson?: string;
  indicators?: IndicatorInstance[];
  watchlist?: ValidatedWatchlistItem[];
  candleColors?: CandleColorConfig;
}

export function validateWorkspacePref(raw: unknown): ValidationResult<ValidatedWorkspacePref> {
  const objRes = validatePlainObject(raw, 'workspacePref', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const symRes = validateSymbol(o.symbol, 'symbol');
  if (!symRes.ok) return symRes;

  const mktRes = validateMarket(o.market, 'market');
  if (!mktRes.ok) return mktRes;

  const tfRes = validateTimeframeForMarket(o.timeframe, mktRes.value, 'timeframe');
  if (!tfRes.ok) return tfRes;

  return okResult(
    {
      symbol: symRes.value,
      market: mktRes.value,
      timeframe: tfRes.value,
    },
    'L3_PERSISTENCE'
  );
}

export function validateWatchlistItemInput(
  raw: unknown,
  field = 'watchlistItem'
): ValidationResult<ValidatedWatchlistItem> {
  const objRes = validatePlainObject(raw, field, 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const symRes = validateSymbol(o.symbol, `${field}.symbol`);
  if (!symRes.ok) return symRes;

  const mktRes = validateMarket(o.market, `${field}.market`);
  if (!mktRes.ok) return mktRes;

  const noteRes = validateString(o.note ?? '', `${field}.note`, {
    minLength: 0,
    maxLength: 120,
  });
  if (!noteRes.ok) return noteRes;

  const updatedRes = validateFiniteNumber(
    o.updatedAtMs === undefined ? Date.now() : o.updatedAtMs,
    `${field}.updatedAtMs`,
    { min: 0 }
  );
  if (!updatedRes.ok) return updatedRes;

  const expectedId = `${symRes.value}_${mktRes.value}`;
  if (o.id !== undefined) {
    const idRes = validateString(o.id, `${field}.id`, {
      minLength: 3,
      maxLength: 40,
      pattern: /^[A-Z0-9]+_(spot|futures)$/,
    });
    if (!idRes.ok) return idRes;
    if (idRes.value !== expectedId) {
      return failResult(
        'L2_SEMANTIC',
        'WATCHLIST_ID_MISMATCH',
        `ID watchlist "${idRes.value}" harus cocok dengan "${expectedId}".`,
        `${field}.id`
      );
    }
  }

  return okResult(
    {
      id: expectedId,
      symbol: symRes.value,
      market: mktRes.value,
      note: noteRes.value,
      updatedAtMs: updatedRes.value,
    },
    'L3_PERSISTENCE'
  );
}

export function validateWorkspaceSyncPayload(
  raw: unknown
): ValidationResult<ValidatedWorkspaceSyncPayload> {
  const objRes = validatePlainObject(raw, 'workspaceSync', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const out: ValidatedWorkspaceSyncPayload = {};

  if (o.symbol !== undefined) {
    const symRes = validateSymbol(o.symbol, 'symbol');
    if (!symRes.ok) return symRes;
    out.symbol = symRes.value;
  }

  if (o.market !== undefined) {
    const mktRes = validateMarket(o.market, 'market');
    if (!mktRes.ok) return mktRes;
    out.market = mktRes.value;
  }

  if (o.timeframe !== undefined) {
    const tfRes = out.market
      ? validateTimeframeForMarket(o.timeframe, out.market, 'timeframe')
      : validateTimeframe(o.timeframe, 'timeframe');
    if (!tfRes.ok) return tfRes;
    if (out.market && !isTimeframeSupportedForMarket(tfRes.value, out.market)) {
      return failResult(
        'L2_SEMANTIC',
        'UNSUPPORTED_MARKET_TIMEFRAME',
        `Timeframe "${tfRes.value}" tidak didukung pada pasar ${out.market}.`,
        'timeframe'
      );
    }
    out.timeframe = tfRes.value;
  }

  if (o.indicatorsJson !== undefined) {
    if (typeof o.indicatorsJson !== 'string') {
      return failResult(
        'L1_SYNTAX',
        'INVALID_INDICATORS_JSON',
        'indicatorsJson harus berupa string JSON.',
        'indicatorsJson'
      );
    }
    const parsedRes = safeJsonParse<unknown>(o.indicatorsJson, 'indicatorsJson', 256_000);
    if (!parsedRes.ok) return parsedRes;
    if (!Array.isArray(parsedRes.value) || parsedRes.value.length > 20) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_INDICATORS_LIST',
        'indicatorsJson harus berupa array maksimal 20 indikator.',
        'indicatorsJson'
      );
    }
    const list: IndicatorInstance[] = [];
    for (let i = 0; i < parsedRes.value.length; i++) {
      const indRes = validateIndicatorInstance(parsedRes.value[i], `indicators[${i}]`);
      if (!indRes.ok) return indRes;
      list.push(indRes.value);
    }
    out.indicators = list;
    out.indicatorsJson = JSON.stringify(list);
  }

  if (o.watchlistJson !== undefined) {
    if (typeof o.watchlistJson !== 'string') {
      return failResult(
        'L1_SYNTAX',
        'INVALID_WATCHLIST_JSON',
        'watchlistJson harus berupa string JSON.',
        'watchlistJson'
      );
    }
    const parsedRes = safeJsonParse<unknown>(o.watchlistJson, 'watchlistJson', 256_000);
    if (!parsedRes.ok) return parsedRes;
    if (!Array.isArray(parsedRes.value) || parsedRes.value.length > 500) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_WATCHLIST_LIST',
        'watchlistJson harus berupa array maksimal 500 aset.',
        'watchlistJson'
      );
    }
    const items: ValidatedWatchlistItem[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < parsedRes.value.length; i++) {
      const itemRes = validateWatchlistItemInput(parsedRes.value[i], `watchlist[${i}]`);
      if (!itemRes.ok) return itemRes;
      if (!seen.has(itemRes.value.id)) {
        seen.add(itemRes.value.id);
        items.push(itemRes.value);
      }
    }
    out.watchlist = items;
    out.watchlistJson = JSON.stringify(items);
  }

  if (o.candleColorsJson !== undefined) {
    if (typeof o.candleColorsJson !== 'string') {
      return failResult(
        'L1_SYNTAX',
        'INVALID_CANDLE_COLORS_JSON',
        'candleColorsJson harus berupa string JSON.',
        'candleColorsJson'
      );
    }
    const parsedRes = safeJsonParse<unknown>(o.candleColorsJson, 'candleColorsJson', 8_192);
    if (!parsedRes.ok) return parsedRes;
    const colRes = validateCandleColorsInput(parsedRes.value);
    if (!colRes.ok) return colRes;
    out.candleColors = colRes.value;
    out.candleColorsJson = JSON.stringify(colRes.value);
  }

  if (
    out.symbol === undefined &&
    out.market === undefined &&
    out.timeframe === undefined &&
    out.indicatorsJson === undefined &&
    out.watchlistJson === undefined &&
    out.candleColorsJson === undefined
  ) {
    return failResult(
      'L2_SEMANTIC',
      'EMPTY_WORKSPACE_SYNC',
      'Payload sinkronisasi workspace tidak boleh kosong.',
      'workspaceSync'
    );
  }

  return okResult(out, 'L3_PERSISTENCE');
}

export function validateLastActivity(raw: unknown): ValidationResult<ValidatedWorkspacePref> {
  if (!isPlainObject(raw)) {
    return failResult('L1_SYNTAX', 'INVALID_ACTIVITY', 'Data aktivitas terakhir tidak valid.');
  }
  return validateWorkspacePref(raw);
}

export function validateAuthPhotoUrl(raw: unknown): ValidationResult<string | null> {
  if (raw === null || raw === undefined || raw === '') {
    return okResult(null, 'L1_SYNTAX');
  }
  if (typeof raw !== 'string') {
    return failResult('L1_SYNTAX', 'INVALID_PHOTO_URL', 'URL foto profil harus berupa teks.', 'photoURL');
  }
  const trimmed = raw.trim();
  if (trimmed.length > 1024) {
    return failResult('L1_SYNTAX', 'PHOTO_URL_TOO_LONG', 'URL foto profil terlalu panjang.', 'photoURL');
  }
  if (!/^https:\/\/[a-zA-Z0-9.-]+\/.*$/.test(trimmed)) {
    return failResult(
      'L2_SEMANTIC',
      'UNSAFE_PHOTO_URL_SCHEME',
      'URL foto profil harus menggunakan skema https:// yang aman.',
      'photoURL'
    );
  }
  return okResult(trimmed, 'L2_SEMANTIC');
}
