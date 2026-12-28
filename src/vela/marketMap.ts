/**
 * Deddy ST — pemetaan pasar antara state terminal (symbol/market/timeframe)
 * dan market Vela (@luxalgo/vela).
 *
 * Aturan Vela (diverifikasi dari bundle @luxalgo/vela):
 * - Sub-menit detik: '1S', '5S', '10S', '15S', '30S'
 * - Menit/jam angka polos (menit): '1', '2', '3', '5', '10', '15', '30', '60', '90', '120', '180', '240', '360', '480', '720'
 * - Hari/minggu/bulan/tahun: 'D', '2880' (2d), '4320' (3d), '7200' (5d), 'W', '20160' (14d), '21600' (15d), 'M', '3M', 'Y'
 */

import { findFinInstrument, type FinInstrument, type FinSourceId } from '../services/financialSources';
import { isSubMinuteTf } from '../services/subMinuteAggregator';
import { type MarketType, type Timeframe } from '../types/market';

/** Prefix routing chart Vela untuk instrument dari perpustakaan finansial terminal. */
export const DEDDY_PROVIDER_PREFIX = 'DEDDY';
/** Nama registrasi provider finansial Deddy pada chart Vela. */
export const DEDDY_PROVIDER_NAME = 'deddy';

/** Timeframe terminal (30 interval) → timeframe Vela kanonis tanpa downgrade. */
const TF_TO_VELA: Record<Timeframe, string> = {
  '1s': '1S',
  '5s': '5S',
  '10s': '10S',
  '15s': '15S',
  '30s': '30S',
  '1m': '1',
  '2m': '2',
  '3m': '3',
  '5m': '5',
  '10m': '10',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '90m': '90',
  '2h': '120',
  '3h': '180',
  '4h': '240',
  '6h': '360',
  '8h': '480',
  '12h': '720',
  '1d': 'D',
  '2d': '2880',
  '3d': '4320',
  '5d': '7200',
  '1w': 'W',
  '14d': '20160',
  '15d': '21600',
  '1M': 'M',
  '3M': '3M',
  '1Y': 'Y',
};

/** Timeframe Vela → timeframe terminal. */
const VELA_TO_TF: Record<string, Timeframe> = (() => {
  const out: Record<string, Timeframe> = {};
  (Object.keys(TF_TO_VELA) as Timeframe[]).forEach((tf) => {
    const vela = TF_TO_VELA[tf];
    if (out[vela] == null) out[vela] = tf;
  });
  // Alias umum Vela (huruf besar/kecil)
  out['1s'] = '1s';
  out['5s'] = '5s';
  out['10s'] = '10s';
  out['15s'] = '15s';
  out['30s'] = '30s';
  out['1h'] = '1h';
  out['1H'] = '1h';
  out['2h'] = '2h';
  out['3h'] = '3h';
  out['4h'] = '4h';
  out['4H'] = '4h';
  out['1d'] = '1d';
  out['1D'] = '1d';
  out['1440'] = '1d';
  out['1w'] = '1w';
  out['1W'] = '1w';
  out['10080'] = '1w';
  out['1M'] = '1M';
  out['43200'] = '1M';
  out['129600'] = '3M';
  out['1Y'] = '1Y';
  out['12M'] = '1Y';
  out['525600'] = '1Y';
  return out;
})();

export function terminalTfToVela(tf: Timeframe): string {
  return TF_TO_VELA[tf] ?? '15';
}

export function velaTfToTerminal(velaTf: string): Timeframe {
  const raw = String(velaTf).trim();
  if (VELA_TO_TF[raw]) return VELA_TO_TF[raw];

  const upper = raw.toUpperCase();
  if (VELA_TO_TF[upper]) return VELA_TO_TF[upper];

  // Format detik Vela: "1S", "5S", "10S", "15S", "30S"
  const secMatch = /^(\d+)S$/.exec(upper);
  if (secMatch) {
    const secs = parseInt(secMatch[1]!, 10);
    if (secs <= 1) return '1s';
    if (secs <= 5) return '5s';
    if (secs <= 10) return '10s';
    if (secs <= 15) return '15s';
    if (secs <= 30) return '30s';
    return '1m';
  }

  // Format menit angka polos
  if (/^\d+$/.test(raw)) {
    const minutes = parseInt(raw, 10);
    if (minutes <= 1) return '1m';
    if (minutes <= 2) return '2m';
    if (minutes <= 3) return '3m';
    if (minutes <= 5) return '5m';
    if (minutes <= 10) return '10m';
    if (minutes <= 15) return '15m';
    if (minutes <= 30) return '30m';
    if (minutes <= 60) return '1h';
    if (minutes <= 90) return '90m';
    if (minutes <= 120) return '2h';
    if (minutes <= 180) return '3h';
    if (minutes <= 240) return '4h';
    if (minutes <= 360) return '6h';
    if (minutes <= 480) return '8h';
    if (minutes <= 720) return '12h';
    if (minutes <= 1440) return '1d';
    if (minutes <= 2880) return '2d';
    if (minutes <= 4320) return '3d';
    if (minutes <= 7200) return '5d';
    if (minutes <= 10080) return '1w';
    if (minutes <= 20160) return '14d';
    if (minutes <= 21600) return '15d';
    if (minutes <= 43200) return '1M';
    if (minutes <= 129600) return '3M';
    return '1Y';
  }

  if (upper === 'D' || upper === '1D') return '1d';
  if (upper === 'W' || upper === '1W') return '1w';
  if (upper === '3M') return '3M';
  if (upper === 'M' || upper === '1M') return '1M';
  if (upper === 'Y' || upper === '1Y' || upper === '12M') return '1Y';
  return '15m';
}

export function getAllVelaSupportedTimeframes(): string[] {
  return [...new Set(Object.values(TF_TO_VELA))];
}

/**
 * State terminal → market Vela.
 * - Crypto spot   : `BTCUSDT` (provider binance bawaan)
 * - Crypto perp   : `BTCUSDT.P` (futures Binance bawaan)
 * - Coinbase std  : `COINBASE:<native>` (provider Coinbase bawaan, kecuali sub-menit / kustom)
 * - Semua lainnya : `DEDDY:<sourceId>.<native>` (provider finansial Deddy — semua 20 API non-Binance)
 */
export function toVelaMarket(
  symbol: string,
  market: MarketType,
  finInstrument: FinInstrument | null,
  timeframe?: Timeframe,
): { symbol: string; timeframe?: string } {
  if (finInstrument) {
    const useDeddyForCoinbase =
      finInstrument.sourceId === 'coinbase' &&
      (finInstrument.isCustom || (timeframe != null && isSubMinuteTf(timeframe)));
    if (finInstrument.sourceId === 'coinbase' && !useDeddyForCoinbase) {
      return { symbol: `COINBASE:${finInstrument.native}` };
    }
    return {
      symbol: `${DEDDY_PROVIDER_PREFIX}:${finInstrument.sourceId}.${finInstrument.native}`,
    };
  }
  const clean = symbol.trim().toUpperCase();
  return market === 'futures' ? { symbol: `${clean}.P` } : { symbol: clean };
}

export interface TerminalMarketRef {
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  finInstrument: FinInstrument | null;
}

/** Market Vela → state terminal (sinkronisasi balik saat user pindah simbol di chart). */
export function fromVelaMarket(velaSymbol: string): TerminalMarketRef | null {
  const raw = String(velaSymbol || '').trim();
  if (!raw) return null;

  const colonIdx = raw.indexOf(':');
  const prefix = colonIdx > 0 ? raw.slice(0, colonIdx).toUpperCase() : '';
  const rest = colonIdx > 0 ? raw.slice(colonIdx + 1) : raw;

  if (prefix === DEDDY_PROVIDER_PREFIX) {
    const dotIdx = rest.indexOf('.');
    if (dotIdx > 0) {
      const sourceId = rest.slice(0, dotIdx) as FinSourceId;
      const native = rest.slice(dotIdx + 1);
      const inst = findFinInstrument(sourceId, native);
      if (inst) {
        return { symbol: inst.symbol, market: 'spot', timeframe: '15m', finInstrument: inst };
      }
    }
    return null;
  }

  if (prefix === 'COINBASE') {
    const inst = findFinInstrument('coinbase', rest);
    if (inst) {
      return { symbol: inst.symbol, market: 'spot', timeframe: '15m', finInstrument: inst };
    }
    return null;
  }

  // Binance: BINANCE:BTCUSDT.P / BTCUSDT.P / BTCUSDT
  let ticker = rest;
  if (ticker.toUpperCase().startsWith('BINANCE:')) ticker = ticker.slice('BINANCE:'.length);
  const isPerp = ticker.toUpperCase().endsWith('.P');
  if (isPerp) ticker = ticker.slice(0, -2);
  ticker = ticker.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!ticker) return null;
  return { symbol: ticker, market: isPerp ? 'futures' : 'spot', timeframe: '15m', finInstrument: null };
}
