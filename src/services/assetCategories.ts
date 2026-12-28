import type { MarketType, SymbolAsset } from '../types/market';

export type AssetCategoryId =
  | 'ALL'
  | 'MAJOR'
  | 'LAYER1'
  | 'DEFI_L2'
  | 'AI_GAMING'
  | 'MEME'
  | 'STABLE_FX'
  | 'ALT_OTHER';

export interface AssetCategoryMeta {
  id: AssetCategoryId;
  label: string;
  shortLabel: string;
}

export const ASSET_CATEGORIES: ReadonlyArray<AssetCategoryMeta> = [
  { id: 'ALL', label: 'Semua Jenis', shortLabel: 'Semua' },
  { id: 'MAJOR', label: 'Mayor (BTC/ETH)', shortLabel: 'Mayor' },
  { id: 'LAYER1', label: 'Layer-1', shortLabel: 'Layer-1' },
  { id: 'DEFI_L2', label: 'DeFi & Layer-2', shortLabel: 'DeFi/L2' },
  { id: 'AI_GAMING', label: 'AI & Gaming', shortLabel: 'AI/Game' },
  { id: 'MEME', label: 'Meme', shortLabel: 'Meme' },
  { id: 'STABLE_FX', label: 'Stable, Emas & Fiat', shortLabel: 'Stable/FX' },
  { id: 'ALT_OTHER', label: 'Altcoin Lainnya', shortLabel: 'Lainnya' },
] as const;

const SPECIFIC_CATEGORIES = ASSET_CATEGORIES.filter((c) => c.id !== 'ALL');

const MAJOR_BASES = new Set([
  'BTC',
  'ETH',
  'WBTC',
  'WETH',
  'STETH',
  'BETH',
  'CBETH',
  'BTCST',
  'RENBTC',
]);

const STABLE_FX_BASES = new Set([
  'USDT',
  'USDC',
  'FDUSD',
  'TUSD',
  'BUSD',
  'DAI',
  'USDP',
  'USDD',
  'USDE',
  'USD1',
  'USDJ',
  'RLUSD',
  'EUR',
  'EURI',
  'AEUR',
  'GBP',
  'AUD',
  'TRY',
  'BRL',
  'JPY',
  'ARS',
  'ZAR',
  'UAH',
  'PLN',
  'RON',
  'PAXG',
  'XAUT',
  'XAU',
  'XAG',
]);

const MEME_BASES = new Set([
  'DOGE',
  'SHIB',
  'PEPE',
  'WIF',
  'BONK',
  'FLOKI',
  'BOME',
  'MEME',
  'TRUMP',
  'MELANIA',
  'PNUT',
  'ACT',
  'NEIRO',
  'TURBO',
  'PEOPLE',
  'PENGU',
  'POPCAT',
  'FARTCOIN',
  'SPX',
  'BRETT',
  'MOG',
  'BABYDOGE',
  '1000SATS',
  'ORDI',
  'RATS',
  '1000PEPE',
  '1000SHIB',
  '1000BONK',
  '1000FLOKI',
  '1000CHEEMS',
  '1000CAT',
  '1000WHY',
  '1MBABYDOGE',
  'DOGS',
  'NOT',
  'HMSTR',
  'CATI',
  'TST',
  'MUBARAK',
  'BROCCOLI',
  'BANANAS31',
  'MEW',
  'PONKE',
  'MYRO',
  'MOODENG',
  'DEGEN',
  'TOSHI',
  'CHILLGUY',
  'ANIME',
  'VINE',
  'GIGGLE',
]);

const AI_GAMING_BASES = new Set([
  'FET',
  'RENDER',
  'RNDR',
  'WLD',
  'ARKM',
  'TAO',
  'AI',
  'NFP',
  'NMR',
  'GRT',
  'OCEAN',
  'VIRTUAL',
  'AIXBT',
  'IO',
  'CGPT',
  'COOKIE',
  'AI16Z',
  'GRIFFAIN',
  'SWARMS',
  'ARC',
  'KAITO',
  'PROMPT',
  'SAHARA',
  'AXS',
  'SAND',
  'MANA',
  'GALA',
  'ENJ',
  'BEAMX',
  'IMX',
  'ILV',
  'PIXEL',
  'PORTAL',
  'ACE',
  'XAI',
  'YGG',
  'SUPER',
  'RONIN',
  'BIGTIME',
  'VOXEL',
  'ALICE',
  'TLM',
  'SLP',
  'CHR',
  'DAR',
  'HIGH',
  'COMBO',
  'MBOX',
  'MAGIC',
  'NXPC',
  'GUN',
  'ANIME',
]);

const DEFI_L2_BASES = new Set([
  'ARB',
  'OP',
  'POL',
  'MATIC',
  'STRK',
  'ZK',
  'MNT',
  'IMX',
  'METIS',
  'MANTA',
  'SCR',
  'LINEA',
  'ZRO',
  'W',
  'STG',
  'UNI',
  'AAVE',
  'LINK',
  'MKR',
  'SKY',
  'LDO',
  'CRV',
  'SNX',
  'COMP',
  'SUSHI',
  '1INCH',
  'DYDX',
  'GMX',
  'PENDLE',
  'ENA',
  'ETHFI',
  'EIGEN',
  'JUP',
  'RAY',
  'CAKE',
  'RUNE',
  'PYTH',
  'TRB',
  'BAND',
  'API3',
  'AERO',
  'MORPHO',
  'ONDO',
  'RSR',
  'LRC',
  'CVX',
  'YFI',
  'BAL',
  'FXS',
  'ANKR',
  'SSV',
  'RPL',
  'JTO',
  'KMNO',
  'DRIFT',
  'COW',
  'SAFE',
  'KERNEL',
  'HYPER',
  'SYRUP',
  'HYPE',
  'VELODROME',
  'THE',
  'ORCA',
  'CETUS',
  'LISTA',
  'BB',
  'REZ',
  'PUFFER',
  'PUMP',
  'ETHW',
  'LAYER',
  'SIGN',
  'RESOLV',
  'HOME',
]);

const LAYER1_BASES = new Set([
  'SOL',
  'BNB',
  'XRP',
  'ADA',
  'AVAX',
  'DOT',
  'TRX',
  'TON',
  'SUI',
  'APT',
  'NEAR',
  'ATOM',
  'ALGO',
  'HBAR',
  'ICP',
  'FIL',
  'TIA',
  'SEI',
  'INJ',
  'KAS',
  'FTM',
  'S',
  'EGLD',
  'ETC',
  'LTC',
  'BCH',
  'XLM',
  'VET',
  'THETA',
  'FLOW',
  'MINA',
  'KAVA',
  'XTZ',
  'EOS',
  'A',
  'NEO',
  'QTUM',
  'IOTA',
  'ZIL',
  'ONE',
  'ROSE',
  'CELO',
  'MOVR',
  'GLMR',
  'CFX',
  'ASTR',
  'KSM',
  'ZEC',
  'DASH',
  'XMR',
  'BSV',
  'OM',
  'IP',
  'BERA',
  'KAIA',
  'MOVE',
  'INIT',
  'SIGN',
  'PL',
  'BGB',
  'OKB',
  'CRO',
  'KCS',
  'HNT',
  'AR',
  'STORJ',
  'RVN',
  'ZEN',
  'DGB',
  'ICX',
  'ONT',
  'WAVES',
  'LSK',
  'SC',
  'ZRX',
  'KDA',
  'CORE',
  'CHZ',
  'BTT',
  'WIN',
  'XEC',
  'CKB',
  'FLUX',
  'SYS',
  'WAN',
  'STX',
  'SAGA',
  'DYM',
  'ALT',
  'OMNI',
  'BB',
  'SOMI',
  'LINEA',
  'XPL',
  'WLFI',
  'ASTER',
  'ZKC',
]);

export function classifyAssetCategory(baseAsset: string): Exclude<AssetCategoryId, 'ALL'> {
  const raw = baseAsset.trim().toUpperCase();
  // Normalize 1000-prefixed perpetual contracts (e.g. 1000PEPE, 1000SHIB)
  const norm = raw.startsWith('1000') && raw.length > 4 ? raw.slice(4) : raw;

  if (MAJOR_BASES.has(raw) || MAJOR_BASES.has(norm)) return 'MAJOR';
  if (STABLE_FX_BASES.has(raw) || STABLE_FX_BASES.has(norm)) return 'STABLE_FX';
  if (MEME_BASES.has(raw) || MEME_BASES.has(norm)) return 'MEME';
  if (AI_GAMING_BASES.has(raw) || AI_GAMING_BASES.has(norm)) return 'AI_GAMING';
  if (DEFI_L2_BASES.has(raw) || DEFI_L2_BASES.has(norm)) return 'DEFI_L2';
  if (LAYER1_BASES.has(raw) || LAYER1_BASES.has(norm)) return 'LAYER1';
  return 'ALT_OTHER';
}

const USD_STABLE_QUOTES = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'USDP', 'DAI', 'USD1']);

/**
 * Converts quote-denominated turnover to an estimated USD value using only
 * Binance reference pairs from the same market. Returns 0 when conversion
 * evidence is unavailable; raw BTC/BNB/ETH quote units are never mislabeled USD.
 */
export function estimateQuoteVolumeUsd(
  quoteAsset: string,
  quoteVolume: number,
  market: MarketType,
  pricesByMarketSymbol: ReadonlyMap<string, number>,
): number {
  if (!Number.isFinite(quoteVolume) || quoteVolume <= 0) return 0;
  const quote = quoteAsset.trim().toUpperCase();
  if (USD_STABLE_QUOTES.has(quote)) return quoteVolume;
  const price = (symbol: string) => pricesByMarketSymbol.get(`${market}:${symbol}`) ?? 0;
  const directUsdt = price(`${quote}USDT`);
  if (directUsdt > 0) return quoteVolume * directUsdt;
  const directUsdc = price(`${quote}USDC`);
  if (directUsdc > 0) return quoteVolume * directUsdc;
  const inverseUsdt = price(`USDT${quote}`);
  if (inverseUsdt > 0) return quoteVolume / inverseUsdt;
  const inverseUsdc = price(`USDC${quote}`);
  if (inverseUsdc > 0) return quoteVolume / inverseUsdc;
  const quoteBtc = price(`${quote}BTC`);
  const btcUsdt = price('BTCUSDT');
  if (quoteBtc > 0 && btcUsdt > 0) return quoteVolume * quoteBtc * btcUsdt;
  return 0;
}

export function getAssetUsdVolume(asset: SymbolAsset): number {
  return Number.isFinite(asset.quoteVolumeUsd) && (asset.quoteVolumeUsd ?? 0) > 0
    ? asset.quoteVolumeUsd!
    : 0;
}

export interface CategoryVolumeStat {
  id: Exclude<AssetCategoryId, 'ALL'>;
  label: string;
  shortLabel: string;
  count: number;
  volumeUsd: number;
  sharePct: number;
}

export interface MarketVolumeBreakdown {
  totalCount: number;
  totalVolumeUsd: number;
  spotCount: number;
  spotVolumeUsd: number;
  futuresCount: number;
  futuresVolumeUsd: number;
  categories: CategoryVolumeStat[];
}

export function computeMarketVolumeBreakdown(
  assets: ReadonlyArray<SymbolAsset>,
  marketFilter: MarketType | 'all' = 'all',
): MarketVolumeBreakdown {
  const counts = new Map<Exclude<AssetCategoryId, 'ALL'>, number>();
  const volumes = new Map<Exclude<AssetCategoryId, 'ALL'>, number>();

  for (const c of SPECIFIC_CATEGORIES) {
    const id = c.id as Exclude<AssetCategoryId, 'ALL'>;
    counts.set(id, 0);
    volumes.set(id, 0);
  }

  let totalCount = 0;
  let totalVolumeUsd = 0;
  let spotCount = 0;
  let spotVolumeUsd = 0;
  let futuresCount = 0;
  let futuresVolumeUsd = 0;

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    const volUsd = getAssetUsdVolume(asset);
    if (asset.market === 'spot') {
      spotCount += 1;
      spotVolumeUsd += volUsd;
    } else {
      futuresCount += 1;
      futuresVolumeUsd += volUsd;
    }

    if (marketFilter !== 'all' && asset.market !== marketFilter) {
      continue;
    }

    totalCount += 1;
    totalVolumeUsd += volUsd;

    const catId = classifyAssetCategory(asset.baseAsset);
    counts.set(catId, (counts.get(catId) ?? 0) + 1);
    volumes.set(catId, (volumes.get(catId) ?? 0) + volUsd);
  }

  const categories: CategoryVolumeStat[] = SPECIFIC_CATEGORIES.map((meta) => {
    const id = meta.id as Exclude<AssetCategoryId, 'ALL'>;
    const vol = volumes.get(id) ?? 0;
    const count = counts.get(id) ?? 0;
    return {
      id,
      label: meta.label,
      shortLabel: meta.shortLabel,
      count,
      volumeUsd: vol,
      sharePct: totalVolumeUsd > 0 ? (vol / totalVolumeUsd) * 100 : 0,
    };
  });

  return {
    totalCount,
    totalVolumeUsd,
    spotCount,
    spotVolumeUsd,
    futuresCount,
    futuresVolumeUsd,
    categories,
  };
}
