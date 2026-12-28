import {
  DEFAULT_CANDLE_COLORS,
  type Candle,
  type CandleColorConfig,
  type LiveTicker,
  type MarketType,
  type SymbolAsset,
  type Timeframe,
} from '../types/market.ts';
import {
  VALID_TIMEFRAMES,
  failResult,
  isPlainObject,
  okResult,
  validateFiniteNumber,
  validateHexColor,
  validateMarket,
  validatePlainObject,
  validateString,
  validateSymbol,
  validateTimeframe,
  validateTimeframeForMarket,
  type ValidationResult,
} from './core.ts';

const CANDLE_COLOR_KEYS: ReadonlyArray<keyof CandleColorConfig> = [
  'upColor',
  'downColor',
  'wickUpColor',
  'wickDownColor',
  'borderUpColor',
  'borderDownColor',
];

const DEFAULT_CANDLE_COLOR_MAP: CandleColorConfig = {
  upColor: '#48A58F',
  downColor: '#C8757E',
  wickUpColor: '#73B8A8',
  wickDownColor: '#D18B91',
  borderUpColor: '#48A58F',
  borderDownColor: '#C8757E',
};

const BINANCE_ALLOWED_PATHS = new Set<string>([
  '/api/v3/time',
  '/api/v3/ping',
  '/api/v3/ticker/24hr',
  '/api/v3/ticker/price',
  '/api/v3/ticker/bookTicker',
  '/api/v3/ticker',
  '/api/v3/avgPrice',
  '/api/v3/exchangeInfo',
  '/api/v3/klines',
  '/api/v3/uiKlines',
  '/api/v3/depth',
  '/api/v3/trades',
  '/api/v3/aggTrades',
  '/fapi/v1/time',
  '/fapi/v1/ticker/24hr',
  '/fapi/v1/ticker/price',
  '/fapi/v1/ticker/bookTicker',
  '/fapi/v1/exchangeInfo',
  '/fapi/v1/klines',
  '/fapi/v1/continuousKlines',
  '/fapi/v1/indexPriceKlines',
  '/fapi/v1/markPriceKlines',
  '/fapi/v1/premiumIndex',
  '/fapi/v1/fundingRate',
  '/fapi/v1/openInterest',
  '/fapi/v1/depth',
  '/fapi/v1/trades',
  '/fapi/v1/aggTrades',
]);

export function validateCandle(
  raw: unknown,
  field = 'candle'
): ValidationResult<Candle> {
  const objRes = validatePlainObject(raw, field, 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const timeRes = validateFiniteNumber(o.time, `${field}.time`, {
    integer: true,
    exclusiveMin: 0,
    max: 9_999_999_999,
  });
  if (!timeRes.ok) return timeRes;

  const openRes = validateFiniteNumber(o.open, `${field}.open`);
  if (!openRes.ok) return openRes;
  const highRes = validateFiniteNumber(o.high, `${field}.high`);
  if (!highRes.ok) return highRes;
  const lowRes = validateFiniteNumber(o.low, `${field}.low`);
  if (!lowRes.ok) return lowRes;
  const closeRes = validateFiniteNumber(o.close, `${field}.close`);
  if (!closeRes.ok) return closeRes;

  const volumeRes = validateFiniteNumber(
    o.volume === undefined ? 0 : o.volume,
    `${field}.volume`,
    { min: 0 }
  );
  if (!volumeRes.ok) return volumeRes;

  const quoteVolumeRes = validateFiniteNumber(
    o.quoteVolume === undefined ? 0 : o.quoteVolume,
    `${field}.quoteVolume`,
    { min: 0 }
  );
  if (!quoteVolumeRes.ok) return quoteVolumeRes;

  let volumeKind: Candle['volumeKind'];
  if (o.volumeKind !== undefined) {
    if (o.volumeKind !== 'trade' && o.volumeKind !== 'tick' && o.volumeKind !== 'none') {
      return failResult(
        'L1_SYNTAX',
        'INVALID_VOLUME_KIND',
        `${field}.volumeKind harus trade, tick, atau none.`,
        `${field}.volumeKind`
      );
    }
    volumeKind = o.volumeKind;
  }

  let closeTimeMs: number | undefined;
  if (o.closeTimeMs !== undefined) {
    const closeTimeRes = validateFiniteNumber(o.closeTimeMs, `${field}.closeTimeMs`, {
      integer: true,
      exclusiveMin: 0,
    });
    if (!closeTimeRes.ok) return closeTimeRes;
    closeTimeMs = closeTimeRes.value;
  }

  // Layer 2: OHLC geometric invariant. Price may be zero or negative for some futures/commodity contracts.
  const maxOC = Math.max(openRes.value, closeRes.value);
  const minOC = Math.min(openRes.value, closeRes.value);

  if (highRes.value < lowRes.value) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_OHLC_HIGH_LOW',
      `${field}: high (${highRes.value}) tidak boleh lebih kecil dari low (${lowRes.value}).`,
      field
    );
  }
  if (highRes.value < maxOC) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_OHLC_HIGH_GEOMETRY',
      `${field}: high (${highRes.value}) harus >= max(open, close) (${maxOC}).`,
      field
    );
  }
  if (lowRes.value > minOC) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_OHLC_LOW_GEOMETRY',
      `${field}: low (${lowRes.value}) harus <= min(open, close) (${minOC}).`,
      field
    );
  }

  return okResult(
    {
      time: timeRes.value as Candle['time'],
      open: openRes.value,
      high: highRes.value,
      low: lowRes.value,
      close: closeRes.value,
      volume: volumeRes.value,
      quoteVolume: quoteVolumeRes.value,
      ...(volumeKind ? { volumeKind } : {}),
      ...(closeTimeMs !== undefined ? { closeTimeMs } : {}),
    },
    'L2_SEMANTIC'
  );
}

export function sanitizeCandleSeries(
  rawList: unknown,
  options: { requireNonEmpty?: boolean } = {}
): ValidationResult<Candle[]> {
  if (!Array.isArray(rawList)) {
    return failResult(
      'L1_SYNTAX',
      'INVALID_CANDLE_ARRAY',
      'Data candlestick harus berupa array.',
      'candles'
    );
  }

  const validatedInInputOrder: Candle[] = [];
  let droppedCount = 0;
  let strictlyIncreasing = true;
  let previousTime = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rawList.length; i++) {
    const res = validateCandle(rawList[i], `candles[${i}]`);
    if (res.ok) {
      const currentTime = Number(res.value.time);
      if (currentTime <= previousTime) strictlyIncreasing = false;
      previousTime = currentTime;
      validatedInInputOrder.push(res.value);
    } else {
      droppedCount += 1;
    }
  }

  let sorted: Candle[];
  if (strictlyIncreasing) {
    sorted = validatedInInputOrder;
  } else {
    const byTime = new Map<number, Candle>();
    for (const candle of validatedInInputOrder) {
      byTime.set(Number(candle.time), candle);
    }
    sorted = Array.from(byTime.values()).sort((a, b) => Number(a.time) - Number(b.time));
  }
  if (options.requireNonEmpty && sorted.length === 0) {
    return failResult(
      'L2_SEMANTIC',
      'EMPTY_VALID_CANDLES',
      'Tidak ada candlestick OHLC valid untuk diproses.',
      'candles'
    );
  }

  const warnings =
    droppedCount > 0
      ? [
          {
            layer: 'L2_SEMANTIC' as const,
            code: 'DROPPED_INVALID_CANDLES',
            field: 'candles',
            message: `${droppedCount} candle tidak valid disaring dari seri.`,
            severity: 'warning' as const,
          },
        ]
      : undefined;

  return okResult(sorted, 'L2_SEMANTIC', warnings);
}

export function validateLiveTicker(
  raw: unknown,
  expectedSymbol?: string
): ValidationResult<LiveTicker> {
  const objRes = validatePlainObject(raw, 'ticker', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const symRes = validateSymbol(o.symbol, 'ticker.symbol');
  if (!symRes.ok) return symRes;

  if (expectedSymbol) {
    const expectedNorm = expectedSymbol.trim().toUpperCase();
    if (symRes.value !== expectedNorm) {
      return failResult(
        'L2_SEMANTIC',
        'TICKER_SYMBOL_MISMATCH',
        `Simbol ticker (${symRes.value}) tidak cocok dengan simbol yang diminta (${expectedNorm}).`,
        'ticker.symbol'
      );
    }
  }

  const lastPriceRes = validateFiniteNumber(o.lastPrice, 'ticker.lastPrice', {
    exclusiveMin: 0,
  });
  if (!lastPriceRes.ok) return lastPriceRes;

  const priceChangeRes = validateFiniteNumber(
    o.priceChange ?? 0,
    'ticker.priceChange'
  );
  if (!priceChangeRes.ok) return priceChangeRes;

  const priceChangePctRes = validateFiniteNumber(
    o.priceChangePercent ?? 0,
    'ticker.priceChangePercent'
  );
  if (!priceChangePctRes.ok) return priceChangePctRes;

  const highRes = validateFiniteNumber(
    o.highPrice ?? lastPriceRes.value,
    'ticker.highPrice',
    { exclusiveMin: 0 }
  );
  if (!highRes.ok) return highRes;

  const lowRes = validateFiniteNumber(
    o.lowPrice ?? lastPriceRes.value,
    'ticker.lowPrice',
    { exclusiveMin: 0 }
  );
  if (!lowRes.ok) return lowRes;

  if (highRes.value < lowRes.value) {
    return failResult(
      'L2_SEMANTIC',
      'TICKER_HIGH_LOW_INCONSISTENT',
      'highPrice ticker tidak boleh lebih kecil dari lowPrice.',
      'ticker'
    );
  }

  const volumeRes = validateFiniteNumber(o.volume ?? 0, 'ticker.volume', { min: 0 });
  if (!volumeRes.ok) return volumeRes;

  const quoteVolumeRes = validateFiniteNumber(
    o.quoteVolume ?? 0,
    'ticker.quoteVolume',
    { min: 0 }
  );
  if (!quoteVolumeRes.ok) return quoteVolumeRes;

  return okResult(
    {
      symbol: symRes.value,
      lastPrice: lastPriceRes.value,
      priceChange: priceChangeRes.value,
      priceChangePercent: priceChangePctRes.value,
      highPrice: highRes.value,
      lowPrice: lowRes.value,
      volume: volumeRes.value,
      quoteVolume: quoteVolumeRes.value,
    },
    'L2_SEMANTIC'
  );
}

export function validateSymbolAsset(raw: unknown): ValidationResult<SymbolAsset> {
  const objRes = validatePlainObject(raw, 'asset', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const symRes = validateSymbol(o.symbol, 'asset.symbol');
  if (!symRes.ok) return symRes;

  const marketRes = validateMarket(o.market, 'asset.market');
  if (!marketRes.ok) return marketRes;

  const baseRes = validateString(o.baseAsset, 'asset.baseAsset', {
    minLength: 1,
    maxLength: 20,
    pattern: /^[A-Z0-9]+$/,
  });
  if (!baseRes.ok) return baseRes;

  const quoteRes = validateString(o.quoteAsset, 'asset.quoteAsset', {
    minLength: 1,
    maxLength: 20,
    pattern: /^[A-Z0-9]+$/,
  });
  if (!quoteRes.ok) return quoteRes;

  if (!symRes.value.startsWith(baseRes.value)) {
    return failResult(
      'L2_SEMANTIC',
      'ASSET_SYMBOL_BASE_MISMATCH',
      `Simbol ${symRes.value} tidak sesuai dengan baseAsset ${baseRes.value}.`,
      'asset.symbol'
    );
  }

  const precRes = validateFiniteNumber(o.pricePrecision ?? 2, 'asset.pricePrecision', {
    integer: true,
    min: 0,
    max: 12,
  });
  if (!precRes.ok) return precRes;

  const tickRes = validateFiniteNumber(o.tickSize ?? 0.01, 'asset.tickSize', {
    exclusiveMin: 0,
  });
  if (!tickRes.ok) return tickRes;

  const lastPriceRes = validateFiniteNumber(o.lastPrice ?? 0, 'asset.lastPrice', { min: 0 });
  if (!lastPriceRes.ok) return lastPriceRes;

  const changePctRes = validateFiniteNumber(
    o.priceChangePercent ?? 0,
    'asset.priceChangePercent'
  );
  if (!changePctRes.ok) return changePctRes;

  const highRes = validateFiniteNumber(o.highPrice ?? 0, 'asset.highPrice', { min: 0 });
  if (!highRes.ok) return highRes;
  const lowRes = validateFiniteNumber(o.lowPrice ?? 0, 'asset.lowPrice', { min: 0 });
  if (!lowRes.ok) return lowRes;

  const qVolRes = validateFiniteNumber(o.quoteVolume ?? 0, 'asset.quoteVolume', { min: 0 });
  if (!qVolRes.ok) return qVolRes;

  const volRes = validateFiniteNumber(o.volume ?? 0, 'asset.volume', { min: 0 });
  if (!volRes.ok) return volRes;

  let quoteVolumeUsd: number | undefined;
  if (o.quoteVolumeUsd !== undefined) {
    const usdRes = validateFiniteNumber(o.quoteVolumeUsd, 'asset.quoteVolumeUsd', { min: 0 });
    if (!usdRes.ok) return usdRes;
    quoteVolumeUsd = usdRes.value;
  }

  return okResult(
    {
      symbol: symRes.value,
      baseAsset: baseRes.value,
      quoteAsset: quoteRes.value,
      market: marketRes.value,
      pricePrecision: precRes.value,
      tickSize: tickRes.value,
      lastPrice: lastPriceRes.value,
      priceChangePercent: changePctRes.value,
      highPrice: highRes.value,
      lowPrice: lowRes.value,
      quoteVolume: qVolRes.value,
      ...(quoteVolumeUsd !== undefined ? { quoteVolumeUsd } : {}),
      volume: volRes.value,
    },
    'L2_SEMANTIC'
  );
}

export function validateCandleColorsInput(
  raw: unknown
): ValidationResult<CandleColorConfig> {
  const objRes = validatePlainObject(raw, 'candleColors', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  for (const key of Object.keys(o)) {
    if (!CANDLE_COLOR_KEYS.includes(key as keyof CandleColorConfig)) {
      return failResult(
        'L1_SYNTAX',
        'UNKNOWN_COLOR_KEY',
        `Kunci warna candle "${key}" tidak dikenali.`,
        key
      );
    }
  }

  const out: CandleColorConfig = { ...DEFAULT_CANDLE_COLOR_MAP };
  for (const key of CANDLE_COLOR_KEYS) {
    const hexRes = validateHexColor(o[key], key, 'L1_SYNTAX');
    if (!hexRes.ok) return hexRes;
    out[key] = hexRes.value;
  }

  return okResult(out, 'L4_ACTION_OUTPUT');
}

export function validateBinanceProxyRequest(input: {
  market: unknown;
  rawPath: unknown;
  query: Record<string, unknown>;
}): ValidationResult<{
  market: MarketType;
  path: string;
  queryString: string;
}> {
  const marketRes = validateMarket(input.market, 'market', 'L1_SYNTAX');
  if (!marketRes.ok) return marketRes;

  const pathRes = validateString(input.rawPath, 'path', {
    minLength: 1,
    maxLength: 64,
  });
  if (!pathRes.ok) return pathRes;

  if (pathRes.value.includes('..') || !BINANCE_ALLOWED_PATHS.has(pathRes.value)) {
    return failResult(
      'L2_SEMANTIC',
      'DISALLOWED_PROXY_PATH',
      `Endpoint market "${pathRes.value}" tidak diizinkan.`,
      'path'
    );
  }

  if (
    (marketRes.value === 'futures' && !pathRes.value.startsWith('/fapi/')) ||
    (marketRes.value === 'spot' && !pathRes.value.startsWith('/api/'))
  ) {
    return failResult(
      'L2_SEMANTIC',
      'MARKET_ENDPOINT_MISMATCH',
      `Endpoint "${pathRes.value}" tidak cocok dengan market "${marketRes.value}".`,
      'path'
    );
  }

  const params = new URLSearchParams();
  const allowedParams = new Set(['symbol', 'interval', 'limit', 'endTime']);

  for (const [key, rawVal] of Object.entries(input.query)) {
    if (!allowedParams.has(key)) continue;
    if (Array.isArray(rawVal)) {
      return failResult(
        'L1_SYNTAX',
        'DUPLICATE_QUERY_PARAM',
        `Parameter query "${key}" tidak boleh ganda.`,
        key
      );
    }
    if (rawVal === undefined || rawVal === '') continue;

    if (key === 'symbol') {
      const sRes = validateSymbol(rawVal, 'symbol');
      if (!sRes.ok) return sRes;
      params.set('symbol', sRes.value);
    } else if (key === 'interval') {
      const tfRes = validateTimeframeForMarket(rawVal, marketRes.value, 'interval');
      if (!tfRes.ok) return tfRes;
      params.set('interval', tfRes.value);
    } else if (key === 'limit') {
      const limRes = validateFiniteNumber(rawVal, 'limit', {
        integer: true,
        min: 1,
        max: 1500,
      });
      if (!limRes.ok) return limRes;
      params.set('limit', String(limRes.value));
    } else if (key === 'endTime') {
      const endRes = validateFiniteNumber(rawVal, 'endTime', {
        integer: true,
        exclusiveMin: 0,
      });
      if (!endRes.ok) return endRes;
      params.set('endTime', String(endRes.value));
    }
  }

  return okResult(
    {
      market: marketRes.value,
      path: pathRes.value,
      queryString: params.toString(),
    },
    'L3_PERSISTENCE'
  );
}

export function validateStreamParams(input: {
  market: unknown;
  symbol: unknown;
  interval: unknown;
}): ValidationResult<{
  market: MarketType;
  symbol: string;
  interval: Timeframe;
}> {
  const mRes = validateMarket(input.market, 'market', 'L1_SYNTAX');
  if (!mRes.ok) return mRes;

  const sRes = validateSymbol(input.symbol, 'symbol', 'L1_SYNTAX');
  if (!sRes.ok) return sRes;

  const tfRes = validateTimeframeForMarket(input.interval, mRes.value, 'interval', 'L1_SYNTAX');
  if (!tfRes.ok) return tfRes;

  return okResult(
    {
      market: mRes.value,
      symbol: sRes.value,
      interval: tfRes.value,
    },
    'L3_PERSISTENCE'
  );
}

export function validateSearchQuery(raw: unknown): ValidationResult<string> {
  const strRes = validateString(raw, 'searchQuery', {
    minLength: 0,
    maxLength: 48,
    pattern: /^[a-zA-Z0-9\s/_.-]*$/,
    patternMessage: 'Pencarian hanya boleh berisi huruf, angka, spasi, /, _, - atau .',
  });
  if (!strRes.ok) return strRes;
  return okResult(strRes.value, 'L1_SYNTAX');
}

export function validateExportMultiTfInput(input: {
  symbol: unknown;
  market: unknown;
  timeframes: unknown;
  isExporting?: boolean;
}): ValidationResult<{
  symbol: string;
  market: MarketType;
  timeframes: Timeframe[];
}> {
  if (input.isExporting) {
    return failResult(
      'L2_SEMANTIC',
      'EXPORT_ALREADY_IN_PROGRESS',
      'Proses ekspor PDF multi-timeframe sedang berjalan. Harap tunggu selesai.',
      'export'
    );
  }

  const sRes = validateSymbol(input.symbol, 'symbol');
  if (!sRes.ok) return sRes;

  const mRes = validateMarket(input.market, 'market');
  if (!mRes.ok) return mRes;

  if (!Array.isArray(input.timeframes) || input.timeframes.length === 0) {
    return failResult(
      'L2_SEMANTIC',
      'EMPTY_EXPORT_TIMEFRAMES',
      'Pilih minimal 1 timeframe untuk mengekspor PDF.',
      'timeframes'
    );
  }

  const validSet = new Set<Timeframe>();
  for (let i = 0; i < input.timeframes.length; i++) {
    const tfRes = validateTimeframeForMarket(input.timeframes[i], mRes.value, `timeframes[${i}]`);
    if (!tfRes.ok) return tfRes;
    validSet.add(tfRes.value);
  }

  if (validSet.size > VALID_TIMEFRAMES.length) {
    return failResult(
      'L2_SEMANTIC',
      'TOO_MANY_EXPORT_TIMEFRAMES',
      'Jumlah timeframe ekspor melebihi batas.',
      'timeframes'
    );
  }

  return okResult(
    {
      symbol: sRes.value,
      market: mRes.value,
      timeframes: Array.from(validSet),
    },
    'L4_ACTION_OUTPUT'
  );
}

export function isValidLocalCacheEnvelope(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.symbol === 'string' &&
    (raw.market === 'spot' || raw.market === 'futures') &&
    typeof raw.savedAt === 'number' &&
    Number.isFinite(raw.savedAt)
  );
}

export { DEFAULT_CANDLE_COLORS };
