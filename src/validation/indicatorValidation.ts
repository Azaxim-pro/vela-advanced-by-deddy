import type {
  IndicatorId,
  IndicatorInstance,
  PriceSource,
  StochasticMaMethod,
  StochasticPriceField,
  VwapAnchorPeriod,
} from '../indicators/types.ts';
import { INDICATOR_HISTORY_LIMIT } from '../indicators/history.ts';
import type { Candle } from '../types/market.ts';
import {
  failResult,
  okResult,
  validateBoolean,
  validateEnum,
  validateFiniteNumber,
  validateHexColor,
  validatePlainObject,
  validateString,
  type ValidationResult,
} from './core.ts';
import { sanitizeCandleSeries } from './marketValidation.ts';

export const VALID_INDICATOR_IDS: readonly IndicatorId[] = [
  'squeeze_momentum',
  'trm_array',
  'bb_4smma',
  'stochastic',
  'market_structure_smc',
  'volume_profile',
  'vwap',
  'ema_ribbon',
  'supertrend',
  'psar',
  'ichimoku',
  'donchian',
  'keltner',
  'regression_channel',
  'pivot_points',
  'rsi',
  'macd',
  'adx_dmi',
  'atr',
  'cci',
  'williams_r',
  'stoch_rsi',
  'roc',
  'awesome_oscillator',
  'ultimate_oscillator',
  'tsi',
  'mfi',
  'obv',
  'cmf',
  'adl',
  'z_score',
  'hurst',
  'hist_volatility',
  // core & extended library
  'sma',
  'ema',
  'dema',
  'tema',
  'hma',
  'vwma',
  'kama',
  't3',
  'chandelier_exit',
  'bb',
  'envelope',
  'volume_bars',
  'momentum',
  'trix',
  'dpo',
  'aroon',
  'vortex',
  'kst',
  'fisher',
  'coppock',
  'choppiness',
  'ulcer',
  'stddev',
  'cmo', 'ppo', 'pvo', 'force_index', 'elder_ray', 'rvi', 'bb_percent',
  'schaff_trend_cycle', 'chaikin_oscillator', 'ease_of_movement', 'price_volume_trend',
  // garis horizontal manual dengan input level angka
  'horizontal_lines',
] as const;

export const VALID_VWAP_ANCHORS: readonly VwapAnchorPeriod[] = [
  'session',
  'week',
  'month',
] as const;

export const VALID_PRICE_SOURCES: readonly PriceSource[] = [
  'close',
  'open',
  'high',
  'low',
  'hl2',
  'hlc3',
  'ohlc4',
  'hlcc4',
] as const;

export const VALID_STOCH_PRICE_FIELDS: readonly StochasticPriceField[] = [
  'low_high',
  'close_close',
] as const;

export const VALID_STOCH_MA_METHODS: readonly StochasticMaMethod[] = [
  'sma',
  'ema',
  'smma',
  'lwma',
] as const;

export const VALID_PIVOT_TYPES: readonly string[] = ['classic', 'fibonacci', 'camarilla'] as const;

export type IndicatorParamSpec =
  | { kind: 'enum'; allowed: readonly string[]; defaultValue: string }
  | { kind: 'int'; min: number; max: number; defaultValue: number }
  | { kind: 'float'; min: number; max: number; defaultValue: number }
  | { kind: 'boolean'; defaultValue: boolean }
  | { kind: 'color'; defaultValue: string }
  | { kind: 'levels'; defaultValue: string }
  | { kind: 'levelsAny'; defaultValue: string }
  | { kind: 'ranges'; defaultValue: string };

export const INDICATOR_PARAM_SPECS: Record<string, IndicatorParamSpec> = {
  // True Range Momentum — TRM Candles (panel momentum) & TRM Array (Liquid Glass)
  // adalah dua indikator independen dengan setelan terpisah penuh.
  sqzAEnabled: { kind: 'boolean', defaultValue: true },
  sqzALength: { kind: 'int', min: 2, max: 350, defaultValue: 20 },
  sqzABbMult: { kind: 'float', min: 0.1, max: 20, defaultValue: 2.0 },
  sqzAKcMult: { kind: 'float', min: 0.1, max: 20, defaultValue: 1.5 },
  sqzAMaLength: { kind: 'int', min: 1, max: 350, defaultValue: 9 },
  sqzAStepAtrFactor: { kind: 'float', min: 0.001, max: 5, defaultValue: 0.05 },
  sqzAShowMomentumCandles: { kind: 'boolean', defaultValue: true },
  sqzACandleWickFactor: { kind: 'float', min: 0, max: 1, defaultValue: 0.22 },
  sqzAMinimumWickFactor: { kind: 'float', min: 0, max: 0.5, defaultValue: 0.08 },
  sqzACandleBodyTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 12 },
  sqzACandleWickTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 0 },
  sqzACandleBorderTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 0 },
  sqzAShowStepLine: { kind: 'boolean', defaultValue: true },
  sqzAShowMA: { kind: 'boolean', defaultValue: true },
  sqzAShowSqueezeDots: { kind: 'boolean', defaultValue: true },
  sqzAShowZigZag: { kind: 'boolean', defaultValue: true },
  sqzAShowMarketStructure: { kind: 'boolean', defaultValue: true },
  sqzABullStrongColor: { kind: 'color', defaultValue: '#00E6B2' },
  sqzABullWeakColor: { kind: 'color', defaultValue: '#8AF7E1' },
  sqzABearStrongColor: { kind: 'color', defaultValue: '#FF527A' },
  sqzABearRecoveryColor: { kind: 'color', defaultValue: '#FFB86B' },
  sqzANeutralColor: { kind: 'color', defaultValue: '#A9BCE0' },
  sqzASqueezeOnColor: { kind: 'color', defaultValue: '#FF527A' },
  sqzASqueezeOffColor: { kind: 'color', defaultValue: '#00E6B2' },
  sqzASqueezeNeutralColor: { kind: 'color', defaultValue: '#A9BCE0' },
  sqzAStepColor: { kind: 'color', defaultValue: '#55E8F2' },
  sqzAMaColor: { kind: 'color', defaultValue: '#FFD889' },
  sqzAZigZagColor: { kind: 'color', defaultValue: '#D4C4FF' },
  sqzASwingHighColor: { kind: 'color', defaultValue: '#FF6688' },
  sqzASwingLowColor: { kind: 'color', defaultValue: '#28E0B5' },
  sqzAZigZagWidth: { kind: 'float', min: 0.5, max: 5, defaultValue: 1.8 },
  sqzAStepLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  sqzAMaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  // TRM Array — indikator independen dengan kalkulasi & visual sendiri
  trmEnabled: { kind: 'boolean', defaultValue: true },
  trmLength: { kind: 'int', min: 2, max: 350, defaultValue: 20 },
  trmBbMult: { kind: 'float', min: 0.1, max: 20, defaultValue: 2.0 },
  trmKcMult: { kind: 'float', min: 0.1, max: 20, defaultValue: 1.5 },
  trmHeightAtr: { kind: 'float', min: 0.05, max: 1.5, defaultValue: 0.6 },
  trmOpacity: { kind: 'float', min: 0, max: 0.9, defaultValue: 0.68 },
  trmSmoothing: { kind: 'int', min: 1, max: 20, defaultValue: 3 },
  trmSensitivity: { kind: 'float', min: 0.5, max: 12, defaultValue: 4 },
  trmMinimumStrength: { kind: 'float', min: 0, max: 0.75, defaultValue: 0.25 },
  trmShowHighlights: { kind: 'boolean', defaultValue: true },
  trmHighlightColor: { kind: 'color', defaultValue: '#E9FCFF' },
  trmHighlightOpacity: { kind: 'float', min: 0, max: 0.9, defaultValue: 0.48 },
  trmShowGlow: { kind: 'boolean', defaultValue: true },
  trmBullStrongColor: { kind: 'color', defaultValue: '#00E6B2' },
  trmBullWeakColor: { kind: 'color', defaultValue: '#8AF7E1' },
  trmBearStrongColor: { kind: 'color', defaultValue: '#FF527A' },
  trmBearRecoveryColor: { kind: 'color', defaultValue: '#FFB86B' },
  trmNeutralColor: { kind: 'color', defaultValue: '#A9BCE0' },
  bbSource: { kind: 'enum', allowed: VALID_PRICE_SOURCES, defaultValue: 'close' },
  bbLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  bbMult: { kind: 'float', min: 0.1, max: 20, defaultValue: 2.0 },
  showBB: { kind: 'boolean', defaultValue: true },
  showBBUpper: { kind: 'boolean', defaultValue: true },
  showBBBasis: { kind: 'boolean', defaultValue: true },
  showBBLower: { kind: 'boolean', defaultValue: true },
  bbUpperColor: { kind: 'color', defaultValue: '#2196F3' },
  bbBasisColor: { kind: 'color', defaultValue: '#FF9800' },
  bbLowerColor: { kind: 'color', defaultValue: '#2196F3' },
  bbLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbUpperWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbBasisWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbLowerWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  smmaSource: { kind: 'enum', allowed: VALID_PRICE_SOURCES, defaultValue: 'close' },
  showSMMA21: { kind: 'boolean', defaultValue: true },
  smma21Length: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  smma21Color: { kind: 'color', defaultValue: '#FFEB3B' },
  smma21Width: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  showSMMA50: { kind: 'boolean', defaultValue: true },
  smma50Length: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 50 },
  smma50Color: { kind: 'color', defaultValue: '#2196F3' },
  smma50Width: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  showSMMA100: { kind: 'boolean', defaultValue: true },
  smma100Length: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 100 },
  smma100Color: { kind: 'color', defaultValue: '#FF9800' },
  smma100Width: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  showSMMA200: { kind: 'boolean', defaultValue: true },
  smma200Length: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 200 },
  smma200Color: { kind: 'color', defaultValue: '#FF5252' },
  smma200Width: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stochKPeriod: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 35 },
  stochDPeriod: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 2 },
  stochSlowing: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 2 },
  stochPriceField: { kind: 'enum', allowed: VALID_STOCH_PRICE_FIELDS, defaultValue: 'low_high' },
  stochMaMethod: { kind: 'enum', allowed: VALID_STOCH_MA_METHODS, defaultValue: 'sma' },
  stochShowMain: { kind: 'boolean', defaultValue: true },
  stochShowSignal: { kind: 'boolean', defaultValue: true },
  stochMainColor: { kind: 'color', defaultValue: '#26A69A' },
  stochMainWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stochSignalColor: { kind: 'color', defaultValue: '#EF4444' },
  stochSignalWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stochLevels: { kind: 'levels', defaultValue: '20, 80, 50' },
  stochLevelsWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  swingLeft: { kind: 'int', min: 1, max: 30, defaultValue: 3 },
  swingRight: { kind: 'int', min: 1, max: 30, defaultValue: 3 },
  atrPeriod: { kind: 'int', min: 1, max: 200, defaultValue: 14 },
  breakBufferAtr: { kind: 'float', min: 0, max: 5, defaultValue: 0.05 },
  displacementAtr: { kind: 'float', min: 0.1, max: 10, defaultValue: 1.25 },
  minBodyFraction: { kind: 'float', min: 0, max: 1, defaultValue: 0.60 },
  obLookback: { kind: 'int', min: 1, max: 200, defaultValue: 30 },
  obMaxDisplacementBars: { kind: 'int', min: 1, max: 20, defaultValue: 5 },
  baseMinBars: { kind: 'int', min: 1, max: 12, defaultValue: 2 },
  baseMaxBars: { kind: 'int', min: 2, max: 20, defaultValue: 6 },
  baseRangeAtr: { kind: 'float', min: 0.1, max: 10, defaultValue: 1.25 },
  baseMaxAvgBodyFraction: { kind: 'float', min: 0, max: 1, defaultValue: 0.55 },
  zoneInvalidationBufferAtr: { kind: 'float', min: 0, max: 5, defaultValue: 0.05 },
  mitigationDepth: { kind: 'float', min: 0, max: 1, defaultValue: 0.50 },
  maxZoneAge: { kind: 'int', min: 10, max: 349, defaultValue: 349 },
  maxZones: { kind: 'int', min: 30, max: 100, defaultValue: 80 },
  volumeMode: { kind: 'enum', allowed: ['Unknown', 'Trade Volume', 'Tick Volume', 'No Volume'], defaultValue: 'Unknown' },
  visualPadding: { kind: 'float', min: 0, max: 1, defaultValue: 0.40 },
  dedupeOverlap: { kind: 'float', min: 0, max: 1, defaultValue: 0.65 },
  showOrderBlocks: { kind: 'boolean', defaultValue: true },
  showBreakerBlocks: { kind: 'boolean', defaultValue: true },
  showSupplyDemand: { kind: 'boolean', defaultValue: true },
  // ketebalan garis struktur & zona, transparansi isi zona SMC
  // SMC PRO Liquid Glass v17.2: full Pine-aligned lifecycle and display schema.
  minimumZoneQuality: { kind: 'float', min: 0, max: 100, defaultValue: 0 },
  maxFvgZones: { kind: 'int', min: 5, max: 60, defaultValue: 30 },
  minimumFvgAtr: { kind: 'float', min: 0, max: 2, defaultValue: 0.05 },
  maxLiquidityPoolAge: { kind: 'int', min: 10, max: 349, defaultValue: 150 },
  maxPivotPairDistance: { kind: 'int', min: 1, max: 349, defaultValue: 150 },
  equalLevelToleranceAtr: { kind: 'float', min: 0.01, max: 1, defaultValue: 0.10 },
  liquiditySweepBufferAtr: { kind: 'float', min: 0, max: 1, defaultValue: 0.03 },
  internalSwingLeft: { kind: 'int', min: 1, max: 15, defaultValue: 2 },
  internalSwingRight: { kind: 'int', min: 1, max: 15, defaultValue: 2 },
  showFvg: { kind: 'boolean', defaultValue: true },
  showInternalStructure: { kind: 'boolean', defaultValue: true },
  showLiquidityLevels: { kind: 'boolean', defaultValue: true },
  showStructureLevels: { kind: 'boolean', defaultValue: true },
  anchorSwingLinesAtPivot: { kind: 'boolean', defaultValue: false },
  retainedStructureLines: { kind: 'int', min: 40, max: 125, defaultValue: 120 },
  zoneFillTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 80 },
  zoneBorderTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 58 },
  structureLineTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 40 },
  liquidityLineTransparency: { kind: 'int', min: 0, max: 85, defaultValue: 45 },
  zoneBorderWidth: { kind: 'int', min: 1, max: 4, defaultValue: 1 },
  bullishObBaseColor: { kind: 'color', defaultValue: '#1E88A8' },
  bearishObBaseColor: { kind: 'color', defaultValue: '#B03A6E' },
  bullishBreakerBaseColor: { kind: 'color', defaultValue: '#3A5FB0' },
  bearishBreakerBaseColor: { kind: 'color', defaultValue: '#B8782E' },
  demandBaseColor: { kind: 'color', defaultValue: '#1FA38F' },
  supplyBaseColor: { kind: 'color', defaultValue: '#7B4FB5' },
  bullishFvgBaseColor: { kind: 'color', defaultValue: '#3A8FBF' },
  bearishFvgBaseColor: { kind: 'color', defaultValue: '#B5506A' },
  bullishObStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  bearishObStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  bullishBbStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  bearishBbStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  demandStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  supplyStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  bullishFvgStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  bearishFvgStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  swingHighStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  swingLowStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  structureHighBaseColor: { kind: 'color', defaultValue: '#A03C8C' },
  structureLowBaseColor: { kind: 'color', defaultValue: '#2AA89C' },
  structureLineWidth: { kind: 'int', min: 1, max: 3, defaultValue: 1 },
  liquidityHighBaseColor: { kind: 'color', defaultValue: '#B8963F' },
  liquidityLowBaseColor: { kind: 'color', defaultValue: '#2FA88C' },
  liquidityHighStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  liquidityLowStrength: { kind: 'float', min: 70, max: 130, defaultValue: 100 },
  liquidityLineWidth: { kind: 'int', min: 1, max: 4, defaultValue: 2 },
  vpLookback: { kind: 'int', min: 20, max: 300, defaultValue: 140 },
  vpBinCount: { kind: 'int', min: 14, max: 112, defaultValue: 56 },
  vpLevelCount: { kind: 'int', min: 1, max: 12, defaultValue: 7 },
  vpShowHistogram: { kind: 'boolean', defaultValue: true },
  vpShowLevels: { kind: 'boolean', defaultValue: true },
  vpShowPoc: { kind: 'boolean', defaultValue: true },
  vpShowNodes: { kind: 'boolean', defaultValue: true },
  vpShowLevelLabels: { kind: 'boolean', defaultValue: true },
  vpPocColor: { kind: 'color', defaultValue: '#E8C67D' },
  vpNodeColor: { kind: 'color', defaultValue: '#84CFC3' },
  vpHistogramColor: { kind: 'color', defaultValue: '#7EB6C4' },
  // ketebalan garis POC/Node & transparansi histogram Volume Profile
  vpPocLineWidth: { kind: 'float', min: 0.5, max: 6, defaultValue: 2.4 },
  vpNodeLineWidth: { kind: 'float', min: 0.5, max: 6, defaultValue: 1.8 },
  vpHistogramOpacity: { kind: 'float', min: 0.05, max: 1, defaultValue: 0.42 },
  vpProfileWidthRatio: { kind: 'float', min: 0.1, max: 0.38, defaultValue: 0.21 },
  vpProfileMaxWidthRatio: { kind: 'float', min: 0.15, max: 0.6, defaultValue: 0.38 },
  vpProfileMinWidth: { kind: 'int', min: 40, max: 100, defaultValue: 72 },
  vpProfileMaxWidth: { kind: 'int', min: 72, max: 300, defaultValue: 126 },
  vpRightPadding: { kind: 'int', min: 0, max: 24, defaultValue: 4 },
  vpPanelOpacity: { kind: 'float', min: 0, max: 0.9, defaultValue: 0.44 },
  vpBorderOpacity: { kind: 'float', min: 0, max: 0.9, defaultValue: 0.26 },
  vpLabelFontSize: { kind: 'float', min: 7, max: 16, defaultValue: 8.5 },
  vpMinNodeDistance: { kind: 'int', min: 1, max: 12, defaultValue: 2 },
  vpRelaxNodeDistance: { kind: 'boolean', defaultValue: true },
  vwapAnchor: { kind: 'enum', allowed: VALID_VWAP_ANCHORS, defaultValue: 'session' },
  vwapSource: { kind: 'enum', allowed: VALID_PRICE_SOURCES, defaultValue: 'hlc3' },
  vwapMult1: { kind: 'float', min: 0.1, max: 10, defaultValue: 1.0 },
  vwapMult2: { kind: 'float', min: 0.1, max: 10, defaultValue: 2.0 },
  vwapMult3: { kind: 'float', min: 0.1, max: 10, defaultValue: 3.0 },
  vwapShowCenter: { kind: 'boolean', defaultValue: true },
  vwapShowBand1: { kind: 'boolean', defaultValue: true },
  vwapShowBand1Upper: { kind: 'boolean', defaultValue: true },
  vwapShowBand1Lower: { kind: 'boolean', defaultValue: true },
  vwapShowBand2: { kind: 'boolean', defaultValue: true },
  vwapShowBand2Upper: { kind: 'boolean', defaultValue: true },
  vwapShowBand2Lower: { kind: 'boolean', defaultValue: true },
  vwapShowBand3: { kind: 'boolean', defaultValue: true },
  vwapShowBand3Upper: { kind: 'boolean', defaultValue: true },
  vwapShowBand3Lower: { kind: 'boolean', defaultValue: true },
  vwapShowFill: { kind: 'boolean', defaultValue: true },
  vwapShowPriceLabels: { kind: 'boolean', defaultValue: true },
  vwapLineWidth: { kind: 'int', min: 1, max: 4, defaultValue: 1 },
  vwapBand1LineWidth: { kind: 'int', min: 1, max: 4, defaultValue: 1 },
  vwapBand2LineWidth: { kind: 'int', min: 1, max: 4, defaultValue: 1 },
  vwapBand3LineWidth: { kind: 'int', min: 1, max: 4, defaultValue: 1 },
  // transparansi arsiran pita VWAP
  vwapFillOpacity: { kind: 'float', min: 0, max: 0.5, defaultValue: 0.1 },
  vwapColor: { kind: 'color', defaultValue: '#FFD166' },
  vwapBand1Color: { kind: 'color', defaultValue: '#00E6B2' },
  vwapBand2Color: { kind: 'color', defaultValue: '#8AF7E1' },
  vwapBand3Color: { kind: 'color', defaultValue: '#FF527A' },
  emaSource: { kind: 'enum', allowed: VALID_PRICE_SOURCES, defaultValue: 'close' },
  showEma9: { kind: 'boolean', defaultValue: true },
  ema9Length: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 9 },
  ema9Color: { kind: 'color', defaultValue: '#F3C969' },
  ema9Width: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  showEma21: { kind: 'boolean', defaultValue: true },
  ema21Length: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  ema21Color: { kind: 'color', defaultValue: '#7CD7C4' },
  ema21Width: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  showEma50: { kind: 'boolean', defaultValue: true },
  ema50Length: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 50 },
  ema50Color: { kind: 'color', defaultValue: '#5B9BD5' },
  ema50Width: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  showEma100: { kind: 'boolean', defaultValue: true },
  ema100Length: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 100 },
  ema100Color: { kind: 'color', defaultValue: '#B48EF0' },
  ema100Width: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  showEma200: { kind: 'boolean', defaultValue: true },
  ema200Length: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 200 },
  ema200Color: { kind: 'color', defaultValue: '#F06B72' },
  ema200Width: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  stPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 10 },
  stMultiplier: { kind: 'float', min: 0.1, max: 20, defaultValue: 3.0 },
  stBullColor: { kind: 'color', defaultValue: '#26A69A' },
  stBearColor: { kind: 'color', defaultValue: '#EF5350' },
  stLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stBullWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stBearWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  psarStep: { kind: 'float', min: 0.001, max: 1, defaultValue: 0.02 },
  psarMax: { kind: 'float', min: 0.01, max: 5, defaultValue: 0.2 },
  psarUpColor: { kind: 'color', defaultValue: '#F3C969' },
  psarDownColor: { kind: 'color', defaultValue: '#5B9BD5' },
  psarUpWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  psarDownWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiTenkan: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  ichiKijun: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 26 },
  ichiSenkou: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 52 },
  ichiDisp: { kind: 'int', min: 1, max: 200, defaultValue: 26 },
  ichiShowChikou: { kind: 'boolean', defaultValue: true },
  ichiTenkanColor: { kind: 'color', defaultValue: '#F3C969' },
  ichiKijunColor: { kind: 'color', defaultValue: '#F06B72' },
  ichiSenkouAColor: { kind: 'color', defaultValue: '#26A69A' },
  ichiSenkouBColor: { kind: 'color', defaultValue: '#EF5350' },
  ichiChikouColor: { kind: 'color', defaultValue: '#B48EF0' },
  ichiLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiTenkanWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiKijunWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiSenkouAWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiSenkouBWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ichiChikouWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  dcLength: { kind: 'int', min: 2, max: 300, defaultValue: 20 },
  dcShowBasis: { kind: 'boolean', defaultValue: true },
  dcUpperColor: { kind: 'color', defaultValue: '#26A69A' },
  dcLowerColor: { kind: 'color', defaultValue: '#EF5350' },
  dcBasisColor: { kind: 'color', defaultValue: '#8994A7' },
  dcLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  dcUpperLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  dcLowerLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  dcBasisLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  kcLength: { kind: 'int', min: 2, max: 300, defaultValue: 20 },
  kcAtrPeriod: { kind: 'int', min: 1, max: 200, defaultValue: 14 },
  kcMultiplier: { kind: 'float', min: 0.1, max: 20, defaultValue: 2.0 },
  kcBasisColor: { kind: 'color', defaultValue: '#F3C969' },
  kcUpperColor: { kind: 'color', defaultValue: '#26A69A' },
  kcLowerColor: { kind: 'color', defaultValue: '#26A69A' },
  kcLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  kcBasisLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  kcUpperLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  kcLowerLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rcLength: { kind: 'int', min: 10, max: INDICATOR_HISTORY_LIMIT, defaultValue: 100 },
  rcMultiplier: { kind: 'float', min: 0.1, max: 10, defaultValue: 2.0 },
  rcMidColor: { kind: 'color', defaultValue: '#F3C969' },
  rcBandColor: { kind: 'color', defaultValue: '#26A69A' },
  rcLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rcMidLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rcUpperLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rcLowerLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppType: { kind: 'enum', allowed: VALID_PIVOT_TYPES, defaultValue: 'classic' },
  ppPColor: { kind: 'color', defaultValue: '#E8C67D' },
  ppRColor: { kind: 'color', defaultValue: '#F27D86' },
  ppSColor: { kind: 'color', defaultValue: '#6EB5FF' },
  ppShowCpr: { kind: 'boolean', defaultValue: true },
  ppShowP: { kind: 'boolean', defaultValue: true },
  ppShowR1: { kind: 'boolean', defaultValue: true }, ppShowR2: { kind: 'boolean', defaultValue: true }, ppShowR3: { kind: 'boolean', defaultValue: true }, ppShowR4: { kind: 'boolean', defaultValue: true },
  ppShowS1: { kind: 'boolean', defaultValue: true }, ppShowS2: { kind: 'boolean', defaultValue: true }, ppShowS3: { kind: 'boolean', defaultValue: true }, ppShowS4: { kind: 'boolean', defaultValue: true },
  ppShowBC: { kind: 'boolean', defaultValue: true }, ppShowTC: { kind: 'boolean', defaultValue: true },
  ppCprColor: { kind: 'color', defaultValue: '#B48EF0' },
  // ketebalan garis level pivot (P / R / S / CPR)
  ppLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppPivotWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppResistanceWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppSupportWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppCprWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rsiPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  rsiMaLength: { kind: 'int', min: 0, max: 200, defaultValue: 0 },
  rsiColor: { kind: 'color', defaultValue: '#B48EF0' },
  rsiMaColor: { kind: 'color', defaultValue: '#F3C969' },
  rsiLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  rsiMaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rsiLevels: { kind: 'levelsAny', defaultValue: '30, 70' },
  macdFast: { kind: 'int', min: 2, max: 200, defaultValue: 12 },
  macdSlow: { kind: 'int', min: 3, max: INDICATOR_HISTORY_LIMIT, defaultValue: 26 },
  macdSignal: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  macdLineColor: { kind: 'color', defaultValue: '#5B9BD5' },
  macdSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  macdLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  adxPeriod: { kind: 'int', min: 2, max: 100, defaultValue: 14 },
  adxSmoothPeriod: { kind: 'int', min: 2, max: 100, defaultValue: 14 },
  adxColor: { kind: 'color', defaultValue: '#F3C969' },
  diPlusColor: { kind: 'color', defaultValue: '#26A69A' },
  diMinusColor: { kind: 'color', defaultValue: '#EF5350' },
  adxLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  atrPanePeriod: { kind: 'int', min: 1, max: 200, defaultValue: 14 },
  atrColor: { kind: 'color', defaultValue: '#F3C969' },
  atrLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  cciPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 20 },
  cciColor: { kind: 'color', defaultValue: '#5B9BD5' },
  cciLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  cciLevels: { kind: 'levelsAny', defaultValue: '-100, 100' },
  wrPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  wrColor: { kind: 'color', defaultValue: '#B48EF0' },
  wrLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  wrLevels: { kind: 'levelsAny', defaultValue: '-80, -20' },
  rsrRsiPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  rsrStochPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  rsrKPeriod: { kind: 'int', min: 1, max: 50, defaultValue: 3 },
  rsrDPeriod: { kind: 'int', min: 1, max: 50, defaultValue: 3 },
  rsrKColor: { kind: 'color', defaultValue: '#26A69A' },
  rsrDColor: { kind: 'color', defaultValue: '#EF5350' },
  rsrLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  rsrLevels: { kind: 'levelsAny', defaultValue: '20, 80' },
  rocPeriod: { kind: 'int', min: 1, max: 200, defaultValue: 12 },
  rocColor: { kind: 'color', defaultValue: '#7CD7C4' },
  rocLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  aoFast: { kind: 'int', min: 2, max: 100, defaultValue: 5 },
  aoSlow: { kind: 'int', min: 3, max: 200, defaultValue: 34 },
  aoBullColor: { kind: 'color', defaultValue: '#26A69A' },
  aoBearColor: { kind: 'color', defaultValue: '#EF5350' },
  uoFast: { kind: 'int', min: 2, max: 100, defaultValue: 7 },
  uoMid: { kind: 'int', min: 3, max: 150, defaultValue: 14 },
  uoSlow: { kind: 'int', min: 4, max: 300, defaultValue: 28 },
  uoColor: { kind: 'color', defaultValue: '#B48EF0' },
  uoLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  uoLevels: { kind: 'levelsAny', defaultValue: '30, 70' },
  tsiLong: { kind: 'int', min: 2, max: 200, defaultValue: 25 },
  tsiShort: { kind: 'int', min: 1, max: 100, defaultValue: 13 },
  tsiSignal: { kind: 'int', min: 1, max: 100, defaultValue: 13 },
  tsiColor: { kind: 'color', defaultValue: '#5B9BD5' },
  tsiSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  tsiLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  mfiPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  mfiColor: { kind: 'color', defaultValue: '#7CD7C4' },
  mfiLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  mfiLevels: { kind: 'levelsAny', defaultValue: '20, 80' },
  obvColor: { kind: 'color', defaultValue: '#F3C969' },
  obvLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  cmfPeriod: { kind: 'int', min: 2, max: 200, defaultValue: 20 },
  cmfColor: { kind: 'color', defaultValue: '#7CD7C4' },
  cmfLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  adlColor: { kind: 'color', defaultValue: '#B48EF0' },
  adlLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  zPeriod: { kind: 'int', min: 2, max: 300, defaultValue: 20 },
  zColor: { kind: 'color', defaultValue: '#F3C969' },
  zLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  zLevels: { kind: 'levelsAny', defaultValue: '-2, 2' },
  huWindow: { kind: 'int', min: 64, max: INDICATOR_HISTORY_LIMIT, defaultValue: 128 },
  huColor: { kind: 'color', defaultValue: '#B48EF0' },
  huLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  hvPeriod: { kind: 'int', min: 2, max: 300, defaultValue: 20 },
  // core & extended library
  smaLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  smaColor: { kind: 'color', defaultValue: '#F3C969' },
  smaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  emaLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  emaColor: { kind: 'color', defaultValue: '#7CD7C4' },
  emaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  demaLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  demaColor: { kind: 'color', defaultValue: '#5B9BD5' },
  demaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  temaLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  temaColor: { kind: 'color', defaultValue: '#B48EF0' },
  temaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  hmaLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  hmaColor: { kind: 'color', defaultValue: '#F3C969' },
  hmaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  vwmaLength: { kind: 'int', min: 1, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  vwmaColor: { kind: 'color', defaultValue: '#26A69A' },
  vwmaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  kamaLength: { kind: 'int', min: 2, max: 300, defaultValue: 10 },
  kamaFast: { kind: 'int', min: 1, max: 50, defaultValue: 2 },
  kamaSlow: { kind: 'int', min: 3, max: INDICATOR_HISTORY_LIMIT, defaultValue: 30 },
  kamaColor: { kind: 'color', defaultValue: '#E8C67D' },
  kamaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  t3Length: { kind: 'int', min: 1, max: 300, defaultValue: 10 },
  t3VolumeFactor: { kind: 'float', min: 0, max: 1, defaultValue: 0.7 },
  t3Color: { kind: 'color', defaultValue: '#A78BFA' },
  t3LineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  chaLength: { kind: 'int', min: 2, max: 300, defaultValue: 22 },
  chaAtrMultiplier: { kind: 'float', min: 0.1, max: 20, defaultValue: 3 },
  chaShowLong: { kind: 'boolean', defaultValue: true },
  chaShowShort: { kind: 'boolean', defaultValue: true },
  chaLongColor: { kind: 'color', defaultValue: '#26A69A' },
  chaShortColor: { kind: 'color', defaultValue: '#EF5350' },
  chaLongLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  chaShortLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  bbxLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  bbxStdDev: { kind: 'float', min: 0.1, max: 10, defaultValue: 2.0 },
  bbxMidColor: { kind: 'color', defaultValue: '#8994A7' },
  bbxUpperColor: { kind: 'color', defaultValue: '#26A69A' },
  bbxLowerColor: { kind: 'color', defaultValue: '#26A69A' },
  bbxLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbxMidWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbxUpperWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  bbxLowerWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  envLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  envPercent: { kind: 'float', min: 0.1, max: 50, defaultValue: 2.5 },
  envBasisColor: { kind: 'color', defaultValue: '#F3C969' },
  envBandColor: { kind: 'color', defaultValue: '#26A69A' },
  envLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  envBasisLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  envUpperLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  envLowerLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  volShowMa: { kind: 'boolean', defaultValue: true },
  volMaLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  volUpColor: { kind: 'color', defaultValue: '#26A69A' },
  volDownColor: { kind: 'color', defaultValue: '#EF5350' },
  volMaColor: { kind: 'color', defaultValue: '#F3C969' },
  momLength: { kind: 'int', min: 1, max: 200, defaultValue: 10 },
  momColor: { kind: 'color', defaultValue: '#B48EF0' },
  momLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  momLevels: { kind: 'levelsAny', defaultValue: '0' },
  trixLength: { kind: 'int', min: 1, max: 200, defaultValue: 15 },
  trixSignal: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  trixColor: { kind: 'color', defaultValue: '#5B9BD5' },
  trixSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  trixLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  trixLevels: { kind: 'levelsAny', defaultValue: '0' },
  dpoLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 21 },
  dpoColor: { kind: 'color', defaultValue: '#7CD7C4' },
  dpoLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  dpoLevels: { kind: 'levelsAny', defaultValue: '0' },
  aroonLength: { kind: 'int', min: 2, max: 300, defaultValue: 25 },
  aroonUpColor: { kind: 'color', defaultValue: '#26A69A' },
  aroonDownColor: { kind: 'color', defaultValue: '#EF5350' },
  aroonLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  aroonLevels: { kind: 'levelsAny', defaultValue: '30, 70' },
  viLength: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  viPlusColor: { kind: 'color', defaultValue: '#26A69A' },
  viMinusColor: { kind: 'color', defaultValue: '#EF5350' },
  viLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  viLevels: { kind: 'levelsAny', defaultValue: '1' },
  kstSignal: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  kstColor: { kind: 'color', defaultValue: '#5B9BD5' },
  kstSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  kstLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  kstLevels: { kind: 'levelsAny', defaultValue: '0' },
  fisherLength: { kind: 'int', min: 2, max: 200, defaultValue: 9 },
  fisherColor: { kind: 'color', defaultValue: '#F3C969' },
  fisherLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  fisherLevels: { kind: 'levelsAny', defaultValue: '-1.5, 1.5' },
  coppockRocLong: { kind: 'int', min: 2, max: 100, defaultValue: 14 },
  coppockRocShort: { kind: 'int', min: 2, max: 100, defaultValue: 11 },
  coppockWmaLength: { kind: 'int', min: 2, max: 100, defaultValue: 10 },
  coppockColor: { kind: 'color', defaultValue: '#B48EF0' },
  coppockLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  coppockLevels: { kind: 'levelsAny', defaultValue: '0' },
  chopLength: { kind: 'int', min: 2, max: 200, defaultValue: 14 },
  chopColor: { kind: 'color', defaultValue: '#8994A7' },
  chopLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  chopLevels: { kind: 'levelsAny', defaultValue: '38.2, 61.8' },
  ulcerLength: { kind: 'int', min: 2, max: 300, defaultValue: 14 },
  ulcerColor: { kind: 'color', defaultValue: '#EF5350' },
  ulcerLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  ulcerLevels: { kind: 'levelsAny', defaultValue: '5' },
  sdLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  sdColor: { kind: 'color', defaultValue: '#7CD7C4' },
  sdLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  // ketebalan garis level fixed indikator panel (levelsWidth)
  levelsWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  // warna garis level indikator panel (levelsColor)
  levelsColor: { kind: 'color', defaultValue: '#94B2D6' },
  // level angka yang sebelumnya hardcoded kini bisa diinput pengguna
  macdLevels: { kind: 'levelsAny', defaultValue: '0' },
  macdHistUpColor: { kind: 'color', defaultValue: '#26A69A' },
  macdHistDownColor: { kind: 'color', defaultValue: '#EF5350' },
  adxLevels: { kind: 'levelsAny', defaultValue: '25' },
  diLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rocLevels: { kind: 'levelsAny', defaultValue: '0' },
  aoLevels: { kind: 'levelsAny', defaultValue: '0' },
  tsiLevels: { kind: 'levelsAny', defaultValue: '0' },
  cmfLevels: { kind: 'levelsAny', defaultValue: '0' },
  huLevels: { kind: 'levelsAny', defaultValue: '0.5' },
  stochLevelsColor: { kind: 'color', defaultValue: '#F8FAFC' },
  volMaLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  // garis horizontal manual (level angka bebas)
  hlLevels: { kind: 'levelsAny', defaultValue: '' },
  hlLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  hlColor: { kind: 'color', defaultValue: '#38BDF8' },
  hlOpacity: { kind: 'float', min: 0.05, max: 1, defaultValue: 1 },
  hlShowLines: { kind: 'boolean', defaultValue: true },
  hlShowLabels: { kind: 'boolean', defaultValue: true },
  // transparansi isi zona/pita overlay band & awan ichimoku
  bbxFillOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.12 },
  envFillOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.1 },
  dcFillOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.1 },
  kcFillOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.1 },
  rcFillOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.1 },
  ichiCloudOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.12 },
  ichiShowCloud: { kind: 'boolean', defaultValue: true },
  ichiCloudColor: { kind: 'color', defaultValue: '#26A69A' },
  ichiCloudBearColor: { kind: 'color', defaultValue: '#EF5350' },
  bbxShowFill: { kind: 'boolean', defaultValue: true },
  bbxFillColor: { kind: 'color', defaultValue: '#8994A7' },
  envShowFill: { kind: 'boolean', defaultValue: true },
  envFillColor: { kind: 'color', defaultValue: '#26A69A' },
  dcShowFill: { kind: 'boolean', defaultValue: true },
  dcFillColor: { kind: 'color', defaultValue: '#26A69A' },
  kcShowFill: { kind: 'boolean', defaultValue: true },
  kcFillColor: { kind: 'color', defaultValue: '#26A69A' },
  rcShowFill: { kind: 'boolean', defaultValue: true },
  rcFillColor: { kind: 'color', defaultValue: '#26A69A' },
  // Per-series controls for indicators with multiple plotted lines.
  macdSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  diPlusLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  diMinusLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rsrKLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  rsrDLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  tsiSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  trixSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  aroonUpLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  aroonDownLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  viPlusLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  viMinusLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  kstSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  // Shared visual settings for quant indicators.
  showValueLabels: { kind: 'boolean', defaultValue: false },
  showLevelLabels: { kind: 'boolean', defaultValue: true },
  showLevelLines: { kind: 'boolean', defaultValue: true },
  seriesOpacity: { kind: 'float', min: 0.05, max: 1, defaultValue: 1 },
  histogramOpacity: { kind: 'float', min: 0.05, max: 1, defaultValue: 0.85 },
  levelZoneEnabled: { kind: 'boolean', defaultValue: false },
  levelZoneRanges: { kind: 'ranges', defaultValue: '' },
  levelZoneColor: { kind: 'color', defaultValue: '#38BDF8' },
  levelZoneOpacity: { kind: 'float', min: 0, max: 0.6, defaultValue: 0.10 },
  cmoPeriod: { kind: 'int', min: 2, max: 300, defaultValue: 14 },
  cmoColor: { kind: 'color', defaultValue: '#B48EF0' },
  cmoLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  cmoLevels: { kind: 'levelsAny', defaultValue: '-50, 0, 50' },
  ppoFast: { kind: 'int', min: 2, max: 200, defaultValue: 12 },
  ppoSlow: { kind: 'int', min: 3, max: INDICATOR_HISTORY_LIMIT, defaultValue: 26 },
  ppoSignal: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  ppoColor: { kind: 'color', defaultValue: '#5B9BD5' },
  ppoSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  ppoLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  ppoSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  ppoHistUpColor: { kind: 'color', defaultValue: '#26A69A' },
  ppoHistDownColor: { kind: 'color', defaultValue: '#EF5350' },
  ppoLevels: { kind: 'levelsAny', defaultValue: '0' },
  pvoFast: { kind: 'int', min: 2, max: 200, defaultValue: 12 },
  pvoSlow: { kind: 'int', min: 3, max: INDICATOR_HISTORY_LIMIT, defaultValue: 26 },
  pvoSignal: { kind: 'int', min: 1, max: 200, defaultValue: 9 },
  pvoColor: { kind: 'color', defaultValue: '#5B9BD5' },
  pvoSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  pvoLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  pvoSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  pvoHistUpColor: { kind: 'color', defaultValue: '#26A69A' },
  pvoHistDownColor: { kind: 'color', defaultValue: '#EF5350' },
  pvoLevels: { kind: 'levelsAny', defaultValue: '0' },
  fiPeriod: { kind: 'int', min: 1, max: 300, defaultValue: 13 },
  fiColor: { kind: 'color', defaultValue: '#F3C969' },
  fiLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  fiLevels: { kind: 'levelsAny', defaultValue: '0' },
  erLength: { kind: 'int', min: 2, max: 300, defaultValue: 13 },
  erBullColor: { kind: 'color', defaultValue: '#26A69A' },
  erBearColor: { kind: 'color', defaultValue: '#EF5350' },
  erBullLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  erBearLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  erLevels: { kind: 'levelsAny', defaultValue: '0' },
  rviLength: { kind: 'int', min: 2, max: 200, defaultValue: 10 },
  rviSignalLength: { kind: 'int', min: 1, max: 100, defaultValue: 4 },
  rviColor: { kind: 'color', defaultValue: '#5B9BD5' },
  rviSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  rviLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  rviSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  rviLevels: { kind: 'levelsAny', defaultValue: '0' },
  bbpLength: { kind: 'int', min: 2, max: INDICATOR_HISTORY_LIMIT, defaultValue: 20 },
  bbpStdDev: { kind: 'float', min: 0.1, max: 10, defaultValue: 2 },
  bbpColor: { kind: 'color', defaultValue: '#7CD7C4' },
  bbpLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  bbpLevels: { kind: 'levelsAny', defaultValue: '0, 0.5, 1' },
  stcFast: { kind: 'int', min: 2, max: 100, defaultValue: 23 },
  stcSlow: { kind: 'int', min: 3, max: 300, defaultValue: 50 },
  stcCycle: { kind: 'int', min: 2, max: 100, defaultValue: 10 },
  stcSmooth: { kind: 'int', min: 1, max: 50, defaultValue: 3 },
  stcColor: { kind: 'color', defaultValue: '#A78BFA' },
  stcLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  stcLevels: { kind: 'levelsAny', defaultValue: '25, 75' },
  chOscFast: { kind: 'int', min: 2, max: 100, defaultValue: 3 },
  chOscSlow: { kind: 'int', min: 3, max: 200, defaultValue: 10 },
  chOscColor: { kind: 'color', defaultValue: '#5B9BD5' },
  chOscLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  chOscLevels: { kind: 'levelsAny', defaultValue: '0' },
  eomLength: { kind: 'int', min: 1, max: 200, defaultValue: 14 },
  eomVolumeScale: { kind: 'float', min: 1, max: 100000000000, defaultValue: 100000000 },
  eomColor: { kind: 'color', defaultValue: '#F3C969' },
  eomLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  eomLevels: { kind: 'levelsAny', defaultValue: '0' },
  pvtSignalLength: { kind: 'int', min: 1, max: 200, defaultValue: 21 },
  pvtColor: { kind: 'color', defaultValue: '#26A69A' },
  pvtSignalColor: { kind: 'color', defaultValue: '#F06B72' },
  pvtLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
  pvtSignalLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 1 },
  pvtLevels: { kind: 'levelsAny', defaultValue: '0' },
  hvAnnualization: { kind: 'int', min: 1, max: 8760, defaultValue: 365 },
  hvColor: { kind: 'color', defaultValue: '#F06B72' },
  hvLineWidth: { kind: 'int', min: 1, max: 5, defaultValue: 2 },
};

const SQZ_KEYS: ReadonlyArray<string> = [
  'sqzAEnabled', 'sqzALength', 'sqzABbMult', 'sqzAKcMult', 'sqzAMaLength', 'sqzAStepAtrFactor',
  'sqzAShowMomentumCandles', 'sqzACandleWickFactor', 'sqzAMinimumWickFactor',
  'sqzACandleBodyTransparency', 'sqzACandleWickTransparency', 'sqzACandleBorderTransparency',
  'sqzAShowStepLine', 'sqzAShowMA', 'sqzAShowSqueezeDots', 'sqzAShowZigZag', 'sqzAShowMarketStructure',
  'sqzABullStrongColor', 'sqzABullWeakColor', 'sqzABearStrongColor', 'sqzABearRecoveryColor',
  'sqzANeutralColor', 'sqzASqueezeOnColor', 'sqzASqueezeOffColor', 'sqzASqueezeNeutralColor',
  'sqzAStepColor', 'sqzAMaColor', 'sqzAZigZagColor', 'sqzASwingHighColor', 'sqzASwingLowColor',
  'sqzAZigZagWidth', 'sqzAStepLineWidth', 'sqzAMaLineWidth',
];

// TRM Array — indikator independen, setelannya sepenuhnya terpisah dari TRM Candles.
const TRM_ARRAY_KEYS: ReadonlyArray<string> = [
  'trmEnabled', 'trmLength', 'trmBbMult', 'trmKcMult',
  'trmHeightAtr', 'trmOpacity', 'trmSmoothing', 'trmSensitivity', 'trmMinimumStrength',
  'trmShowHighlights', 'trmHighlightColor', 'trmHighlightOpacity', 'trmShowGlow',
  'trmBullStrongColor', 'trmBullWeakColor', 'trmBearStrongColor', 'trmBearRecoveryColor',
  'trmNeutralColor',
];

const BB_SMMA_KEYS: ReadonlyArray<string> = [
  'bbSource',
  'bbLength',
  'bbMult',
  'showBB',
  'showBBUpper',
  'showBBBasis',
  'showBBLower',
  'bbUpperColor',
  'bbBasisColor',
  'bbLowerColor',
  'bbLineWidth',
  'bbUpperWidth',
  'bbBasisWidth',
  'bbLowerWidth',
  'smmaSource',
  'showSMMA21',
  'smma21Length',
  'smma21Color',
  'smma21Width',
  'showSMMA50',
  'smma50Length',
  'smma50Color',
  'smma50Width',
  'showSMMA100',
  'smma100Length',
  'smma100Color',
  'smma100Width',
  'showSMMA200',
  'smma200Length',
  'smma200Color',
  'smma200Width',
];

const STOCH_KEYS: ReadonlyArray<string> = [
  'stochKPeriod',
  'stochDPeriod',
  'stochSlowing',
  'stochPriceField',
  'stochMaMethod',
  'stochShowMain',
  'stochShowSignal',
  'stochMainColor',
  'stochMainWidth',
  'stochSignalColor',
  'stochSignalWidth',
  'stochLevels',
  'stochLevelsWidth',
  'stochLevelsColor',
  'showLevelLabels',
  'showLevelLines',
  'levelZoneEnabled',
  'levelZoneRanges',
  'levelZoneColor',
  'levelZoneOpacity',
  'showValueLabels',
  'seriesOpacity',
];

const SMC_KEYS: ReadonlyArray<string> = [
  'swingLeft', 'swingRight', 'atrPeriod', 'breakBufferAtr', 'displacementAtr', 'minBodyFraction',
  'obLookback', 'obMaxDisplacementBars', 'baseMinBars', 'baseMaxBars', 'baseRangeAtr',
  'baseMaxAvgBodyFraction', 'zoneInvalidationBufferAtr', 'mitigationDepth', 'maxZoneAge',
  'maxZones', 'dedupeOverlap', 'volumeMode', 'visualPadding', 'minimumZoneQuality',
  'maxFvgZones', 'minimumFvgAtr', 'maxLiquidityPoolAge', 'maxPivotPairDistance',
  'equalLevelToleranceAtr', 'liquiditySweepBufferAtr', 'internalSwingLeft', 'internalSwingRight',
  'showFvg', 'showInternalStructure', 'showLiquidityLevels', 'showStructureLevels',
  'anchorSwingLinesAtPivot', 'retainedStructureLines', 'zoneFillTransparency',
  'zoneBorderTransparency', 'structureLineTransparency', 'liquidityLineTransparency',
  'zoneBorderWidth', 'showOrderBlocks', 'showBreakerBlocks', 'showSupplyDemand',
  'bullishObBaseColor', 'bearishObBaseColor', 'bullishBreakerBaseColor', 'bearishBreakerBaseColor',
  'demandBaseColor', 'supplyBaseColor', 'bullishFvgBaseColor', 'bearishFvgBaseColor',
  'bullishObStrength', 'bearishObStrength', 'bullishBbStrength', 'bearishBbStrength',
  'demandStrength', 'supplyStrength', 'bullishFvgStrength', 'bearishFvgStrength',
  'swingHighStrength', 'swingLowStrength', 'structureHighBaseColor', 'structureLowBaseColor',
  'structureLineWidth', 'liquidityHighBaseColor', 'liquidityLowBaseColor',
  'liquidityHighStrength', 'liquidityLowStrength', 'liquidityLineWidth',
  // Compatibility aliases for existing locally saved parameter objects.
];

const VP_KEYS: ReadonlyArray<string> = [
  'vpLookback',
  'vpBinCount',
  'vpLevelCount',
  'vpShowHistogram',
  'vpShowLevels',
  'vpShowPoc',
  'vpShowNodes',
  'vpShowLevelLabels',
  'vpPocColor',
  'vpNodeColor',
  'vpHistogramColor',
  // ketebalan garis POC/Node & transparansi histogram
  'vpPocLineWidth',
  'vpNodeLineWidth',
  'vpHistogramOpacity',
  'vpProfileWidthRatio',
  'vpProfileMaxWidthRatio',
  'vpProfileMinWidth',
  'vpProfileMaxWidth',
  'vpRightPadding',
  'vpPanelOpacity',
  'vpBorderOpacity',
  'vpLabelFontSize',
  'vpMinNodeDistance',
  'vpRelaxNodeDistance',
];

const VWAP_KEYS: ReadonlyArray<string> = [
  'vwapAnchor',
  'vwapSource',
  'vwapMult1',
  'vwapMult2',
  'vwapMult3',
  'vwapShowCenter',
  'vwapShowBand1',
  'vwapShowBand1Upper',
  'vwapShowBand1Lower',
  'vwapShowBand2',
  'vwapShowBand2Upper',
  'vwapShowBand2Lower',
  'vwapShowBand3',
  'vwapShowBand3Upper',
  'vwapShowBand3Lower',
  'vwapShowFill',
  'vwapShowPriceLabels',
  'vwapLineWidth',
  'vwapBand1LineWidth',
  'vwapBand2LineWidth',
  'vwapBand3LineWidth',
  'vwapFillOpacity',
  'vwapColor',
  'vwapBand1Color',
  'vwapBand2Color',
  'vwapBand3Color',
];

const EMA_RIBBON_KEYS: ReadonlyArray<string> = [
  'emaSource',
  'showEma9',
  'ema9Length',
  'ema9Color',
  'ema9Width',
  'showEma21',
  'ema21Length',
  'ema21Color',
  'ema21Width',
  'showEma50',
  'ema50Length',
  'ema50Color',
  'ema50Width',
  'showEma100',
  'ema100Length',
  'ema100Color',
  'ema100Width',
  'showEma200',
  'ema200Length',
  'ema200Color',
  'ema200Width',
];

const SUPERTREND_KEYS: ReadonlyArray<string> = [
  'stPeriod',
  'stMultiplier',
  'stBullColor',
  'stBearColor',
  'stLineWidth',
  'stBullWidth',
  'stBearWidth',
];

const PSAR_KEYS: ReadonlyArray<string> = [
  'psarStep',
  'psarMax',
  'psarUpColor',
  'psarDownColor',
  'psarUpWidth',
  'psarDownWidth',
];

const ICHIMOKU_KEYS: ReadonlyArray<string> = [
  'ichiTenkan',
  'ichiKijun',
  'ichiSenkou',
  'ichiDisp',
  'ichiShowChikou',
  'ichiTenkanColor',
  'ichiKijunColor',
  'ichiSenkouAColor',
  'ichiSenkouBColor',
  'ichiChikouColor',
  'ichiLineWidth',
  'ichiTenkanWidth', 'ichiKijunWidth', 'ichiSenkouAWidth', 'ichiSenkouBWidth', 'ichiChikouWidth',
  'ichiCloudOpacity', 'ichiShowCloud', 'ichiCloudColor', 'ichiCloudBearColor',
];

const DONCHIAN_KEYS: ReadonlyArray<string> = [
  'dcLength',
  'dcShowBasis',
  'dcUpperColor',
  'dcLowerColor',
  'dcBasisColor',
  'dcLineWidth',
  'dcUpperLineWidth', 'dcLowerLineWidth', 'dcBasisLineWidth',
  'dcFillOpacity', 'dcShowFill', 'dcFillColor',
];

const KELTNER_KEYS: ReadonlyArray<string> = [
  'kcLength',
  'kcAtrPeriod',
  'kcMultiplier',
  'kcBasisColor',
  'kcUpperColor',
  'kcLowerColor',
  'kcLineWidth',
  'kcBasisLineWidth', 'kcUpperLineWidth', 'kcLowerLineWidth',
  'kcFillOpacity', 'kcShowFill', 'kcFillColor',
];

const REGRESSION_CHANNEL_KEYS: ReadonlyArray<string> = [
  'rcLength',
  'rcMultiplier',
  'rcMidColor',
  'rcBandColor',
  'rcLineWidth',
  'rcMidLineWidth', 'rcUpperLineWidth', 'rcLowerLineWidth',
  'rcFillOpacity', 'rcShowFill', 'rcFillColor',
];

const PIVOT_POINTS_KEYS: ReadonlyArray<string> = [
  'ppType',
  'ppPColor',
  'ppRColor',
  'ppSColor',
  'ppShowCpr',
  'ppShowP', 'ppShowR1', 'ppShowR2', 'ppShowR3', 'ppShowR4',
  'ppShowS1', 'ppShowS2', 'ppShowS3', 'ppShowS4', 'ppShowBC', 'ppShowTC',
  'ppCprColor',
  // ketebalan garis level pivot
  'ppLineWidth', 'ppPivotWidth', 'ppResistanceWidth', 'ppSupportWidth', 'ppCprWidth',
];

const RSI_KEYS: ReadonlyArray<string> = [
  'rsiPeriod',
  'rsiMaLength',
  'rsiColor',
  'rsiMaColor',
  'rsiLineWidth',
  'rsiMaLineWidth',
  'rsiLevels',
  'levelsWidth',
  'levelsColor',
];

const MACD_KEYS: ReadonlyArray<string> = [
  'macdFast',
  'macdSlow',
  'macdSignal',
  'macdLineColor',
  'macdSignalColor',
  'macdHistUpColor',
  'macdHistDownColor',
  'macdLineWidth',
  'macdSignalLineWidth',
  'macdLevels',
  'levelsWidth',
  'levelsColor',
];

const ADX_DMI_KEYS: ReadonlyArray<string> = [
  'adxPeriod',
  'adxSmoothPeriod',
  'adxColor',
  'diPlusColor',
  'diMinusColor',
  'adxLineWidth',
  'diLineWidth',
  'diPlusLineWidth',
  'diMinusLineWidth',
  'adxLevels',
  'levelsWidth',
  'levelsColor',
];

const ATR_KEYS: ReadonlyArray<string> = [
  'atrPanePeriod',
  'atrColor',
  'atrLineWidth',
];

const CCI_KEYS: ReadonlyArray<string> = [
  'cciPeriod',
  'cciColor',
  'cciLineWidth',
  'cciLevels',
  'levelsWidth',
  'levelsColor',
];

const WILLIAMS_R_KEYS: ReadonlyArray<string> = [
  'wrPeriod',
  'wrColor',
  'wrLineWidth',
  'wrLevels',
  'levelsWidth',
  'levelsColor',
];

const STOCH_RSI_KEYS: ReadonlyArray<string> = [
  'rsrRsiPeriod',
  'rsrStochPeriod',
  'rsrKPeriod',
  'rsrDPeriod',
  'rsrKColor',
  'rsrDColor',
  'rsrLineWidth',
  'rsrKLineWidth',
  'rsrDLineWidth',
  'rsrLevels',
  'levelsWidth',
  'levelsColor',
];

const ROC_KEYS: ReadonlyArray<string> = [
  'rocPeriod',
  'rocColor',
  'rocLineWidth',
  'rocLevels',
  'levelsWidth',
  'levelsColor',
];

const AWESOME_OSCILLATOR_KEYS: ReadonlyArray<string> = [
  'aoFast',
  'aoSlow',
  'aoBullColor',
  'aoBearColor',
  'aoLevels',
  'levelsWidth',
  'levelsColor',
];

const ULTIMATE_OSCILLATOR_KEYS: ReadonlyArray<string> = [
  'uoFast',
  'uoMid',
  'uoSlow',
  'uoColor',
  'uoLineWidth',
  'uoLevels',
  'levelsWidth',
  'levelsColor',
];

const TSI_KEYS: ReadonlyArray<string> = [
  'tsiLong',
  'tsiShort',
  'tsiSignal',
  'tsiColor',
  'tsiSignalColor',
  'tsiLineWidth',
  'tsiSignalLineWidth',
  'tsiLevels',
  'levelsWidth',
  'levelsColor',
];

const MFI_KEYS: ReadonlyArray<string> = [
  'mfiPeriod',
  'mfiColor',
  'mfiLineWidth',
  'mfiLevels',
  'levelsWidth',
  'levelsColor',
];

const OBV_KEYS: ReadonlyArray<string> = [
  'obvColor',
  'obvLineWidth',
];

const CMF_KEYS: ReadonlyArray<string> = [
  'cmfPeriod',
  'cmfColor',
  'cmfLineWidth',
  'cmfLevels',
  'levelsWidth',
  'levelsColor',
];

const ADL_KEYS: ReadonlyArray<string> = [
  'adlColor',
  'adlLineWidth',
];

const Z_SCORE_KEYS: ReadonlyArray<string> = [
  'zPeriod',
  'zColor',
  'zLineWidth',
  'zLevels',
  'levelsWidth',
  'levelsColor',
];

const HURST_KEYS: ReadonlyArray<string> = [
  'huWindow',
  'huColor',
  'huLineWidth',
  'huLevels',
  'levelsWidth',
  'levelsColor',
];

const HIST_VOLATILITY_KEYS: ReadonlyArray<string> = [
  'hvPeriod',
  'hvAnnualization',
  'hvColor',
  'hvLineWidth',
  'levelsColor',
];

// ---- core & extended library ----
const SMA_KEYS: ReadonlyArray<string> = ['smaLength', 'smaColor', 'smaLineWidth'];
const EMA_KEYS: ReadonlyArray<string> = ['emaLength', 'emaColor', 'emaLineWidth'];
const DEMA_KEYS: ReadonlyArray<string> = ['demaLength', 'demaColor', 'demaLineWidth'];
const TEMA_KEYS: ReadonlyArray<string> = ['temaLength', 'temaColor', 'temaLineWidth'];
const HMA_KEYS: ReadonlyArray<string> = ['hmaLength', 'hmaColor', 'hmaLineWidth'];
const VWMA_KEYS: ReadonlyArray<string> = ['vwmaLength', 'vwmaColor', 'vwmaLineWidth'];
const KAMA_KEYS: ReadonlyArray<string> = ['kamaLength', 'kamaFast', 'kamaSlow', 'kamaColor', 'kamaLineWidth'];
const T3_KEYS: ReadonlyArray<string> = ['t3Length', 't3VolumeFactor', 't3Color', 't3LineWidth'];
const CHANDELIER_KEYS: ReadonlyArray<string> = ['chaLength', 'chaAtrMultiplier', 'chaShowLong', 'chaShowShort', 'chaLongColor', 'chaShortColor', 'chaLongLineWidth', 'chaShortLineWidth'];
const BBX_KEYS: ReadonlyArray<string> = ['bbxLength', 'bbxStdDev', 'bbxMidColor', 'bbxUpperColor', 'bbxLowerColor', 'bbxLineWidth', 'bbxMidWidth', 'bbxUpperWidth', 'bbxLowerWidth', 'bbxFillOpacity', 'bbxShowFill', 'bbxFillColor'];
const ENVELOPE_KEYS: ReadonlyArray<string> = ['envLength', 'envPercent', 'envBasisColor', 'envBandColor', 'envLineWidth', 'envBasisLineWidth', 'envUpperLineWidth', 'envLowerLineWidth', 'envFillOpacity', 'envShowFill', 'envFillColor'];
const VOLUME_BARS_KEYS: ReadonlyArray<string> = ['volShowMa', 'volMaLength', 'volUpColor', 'volDownColor', 'volMaColor', 'volMaLineWidth'];
const MOMENTUM_KEYS: ReadonlyArray<string> = ['momLength', 'momColor', 'momLineWidth', 'momLevels', 'levelsWidth', 'levelsColor'];
const TRIX_KEYS: ReadonlyArray<string> = ['trixLength', 'trixSignal', 'trixColor', 'trixSignalColor', 'trixLineWidth', 'trixSignalLineWidth', 'trixLevels', 'levelsWidth', 'levelsColor'];
const DPO_KEYS: ReadonlyArray<string> = ['dpoLength', 'dpoColor', 'dpoLineWidth', 'dpoLevels', 'levelsWidth', 'levelsColor'];
const AROON_KEYS: ReadonlyArray<string> = ['aroonLength', 'aroonUpColor', 'aroonDownColor', 'aroonLineWidth', 'aroonUpLineWidth', 'aroonDownLineWidth', 'aroonLevels', 'levelsWidth', 'levelsColor'];
const VORTEX_KEYS: ReadonlyArray<string> = ['viLength', 'viPlusColor', 'viMinusColor', 'viLineWidth', 'viPlusLineWidth', 'viMinusLineWidth', 'viLevels', 'levelsWidth', 'levelsColor'];
const KST_KEYS: ReadonlyArray<string> = ['kstSignal', 'kstColor', 'kstSignalColor', 'kstLineWidth', 'kstSignalLineWidth', 'kstLevels', 'levelsWidth', 'levelsColor'];
const FISHER_KEYS: ReadonlyArray<string> = ['fisherLength', 'fisherColor', 'fisherLineWidth', 'fisherLevels', 'levelsWidth', 'levelsColor'];
const COPPOCK_KEYS: ReadonlyArray<string> = ['coppockRocLong', 'coppockRocShort', 'coppockWmaLength', 'coppockColor', 'coppockLineWidth', 'coppockLevels', 'levelsWidth', 'levelsColor'];
const CHOPPINESS_KEYS: ReadonlyArray<string> = ['chopLength', 'chopColor', 'chopLineWidth', 'chopLevels', 'levelsWidth', 'levelsColor'];
const ULCER_KEYS: ReadonlyArray<string> = ['ulcerLength', 'ulcerColor', 'ulcerLineWidth', 'ulcerLevels', 'levelsWidth', 'levelsColor'];
const STDDEV_KEYS: ReadonlyArray<string> = ['sdLength', 'sdColor', 'sdLineWidth'];
const CMO_KEYS: ReadonlyArray<string> = ['cmoPeriod', 'cmoColor', 'cmoLineWidth', 'cmoLevels', 'levelsWidth', 'levelsColor'];
const PPO_KEYS: ReadonlyArray<string> = ['ppoFast', 'ppoSlow', 'ppoSignal', 'ppoColor', 'ppoSignalColor', 'ppoLineWidth', 'ppoSignalLineWidth', 'ppoHistUpColor', 'ppoHistDownColor', 'ppoLevels', 'levelsWidth', 'levelsColor'];
const PVO_KEYS: ReadonlyArray<string> = ['pvoFast', 'pvoSlow', 'pvoSignal', 'pvoColor', 'pvoSignalColor', 'pvoLineWidth', 'pvoSignalLineWidth', 'pvoHistUpColor', 'pvoHistDownColor', 'pvoLevels', 'levelsWidth', 'levelsColor'];
const FORCE_INDEX_KEYS: ReadonlyArray<string> = ['fiPeriod', 'fiColor', 'fiLineWidth', 'fiLevels', 'levelsWidth', 'levelsColor'];
const ELDER_RAY_KEYS: ReadonlyArray<string> = ['erLength', 'erBullColor', 'erBearColor', 'erBullLineWidth', 'erBearLineWidth', 'erLevels', 'levelsWidth', 'levelsColor'];
const RVI_KEYS: ReadonlyArray<string> = ['rviLength', 'rviSignalLength', 'rviColor', 'rviSignalColor', 'rviLineWidth', 'rviSignalLineWidth', 'rviLevels', 'levelsWidth', 'levelsColor'];
const BB_PERCENT_KEYS: ReadonlyArray<string> = ['bbpLength', 'bbpStdDev', 'bbpColor', 'bbpLineWidth', 'bbpLevels', 'levelsWidth', 'levelsColor'];
const STC_KEYS: ReadonlyArray<string> = ['stcFast', 'stcSlow', 'stcCycle', 'stcSmooth', 'stcColor', 'stcLineWidth', 'stcLevels', 'levelsWidth', 'levelsColor'];
const CHAIKIN_OSC_KEYS: ReadonlyArray<string> = ['chOscFast', 'chOscSlow', 'chOscColor', 'chOscLineWidth', 'chOscLevels', 'levelsWidth', 'levelsColor'];
const EOM_KEYS: ReadonlyArray<string> = ['eomLength', 'eomVolumeScale', 'eomColor', 'eomLineWidth', 'eomLevels', 'levelsWidth', 'levelsColor'];
const PVT_KEYS: ReadonlyArray<string> = ['pvtSignalLength', 'pvtColor', 'pvtSignalColor', 'pvtLineWidth', 'pvtSignalLineWidth', 'pvtLevels', 'levelsWidth', 'levelsColor'];
// garis horizontal manual — daftar level angka bebas + gaya garis
const HORIZONTAL_LINES_KEYS: ReadonlyArray<string> = [
  'hlLevels',
  'hlLineWidth',
  'hlColor',
  'hlOpacity',
  'hlShowLines',
  'hlShowLabels',
];

export const INDICATOR_ALLOWED_KEYS: Record<IndicatorId, ReadonlySet<string>> = {
  squeeze_momentum: new Set(SQZ_KEYS),
  trm_array: new Set(TRM_ARRAY_KEYS),
  bb_4smma: new Set(BB_SMMA_KEYS),
  stochastic: new Set(STOCH_KEYS),
  market_structure_smc: new Set(SMC_KEYS),
  volume_profile: new Set(VP_KEYS),
  vwap: new Set(VWAP_KEYS),
  ema_ribbon: new Set(EMA_RIBBON_KEYS),
  supertrend: new Set(SUPERTREND_KEYS),
  psar: new Set(PSAR_KEYS),
  ichimoku: new Set(ICHIMOKU_KEYS),
  donchian: new Set(DONCHIAN_KEYS),
  keltner: new Set(KELTNER_KEYS),
  regression_channel: new Set(REGRESSION_CHANNEL_KEYS),
  pivot_points: new Set(PIVOT_POINTS_KEYS),
  rsi: new Set(RSI_KEYS),
  macd: new Set(MACD_KEYS),
  adx_dmi: new Set(ADX_DMI_KEYS),
  atr: new Set(ATR_KEYS),
  cci: new Set(CCI_KEYS),
  williams_r: new Set(WILLIAMS_R_KEYS),
  stoch_rsi: new Set(STOCH_RSI_KEYS),
  roc: new Set(ROC_KEYS),
  awesome_oscillator: new Set(AWESOME_OSCILLATOR_KEYS),
  ultimate_oscillator: new Set(ULTIMATE_OSCILLATOR_KEYS),
  tsi: new Set(TSI_KEYS),
  mfi: new Set(MFI_KEYS),
  obv: new Set(OBV_KEYS),
  cmf: new Set(CMF_KEYS),
  adl: new Set(ADL_KEYS),
  z_score: new Set(Z_SCORE_KEYS),
  hurst: new Set(HURST_KEYS),
  hist_volatility: new Set(HIST_VOLATILITY_KEYS),
  sma: new Set(SMA_KEYS),
  ema: new Set(EMA_KEYS),
  dema: new Set(DEMA_KEYS),
  tema: new Set(TEMA_KEYS),
  hma: new Set(HMA_KEYS),
  vwma: new Set(VWMA_KEYS),
  kama: new Set(KAMA_KEYS),
  t3: new Set(T3_KEYS),
  chandelier_exit: new Set(CHANDELIER_KEYS),
  bb: new Set(BBX_KEYS),
  envelope: new Set(ENVELOPE_KEYS),
  volume_bars: new Set(VOLUME_BARS_KEYS),
  momentum: new Set(MOMENTUM_KEYS),
  trix: new Set(TRIX_KEYS),
  dpo: new Set(DPO_KEYS),
  aroon: new Set(AROON_KEYS),
  vortex: new Set(VORTEX_KEYS),
  kst: new Set(KST_KEYS),
  fisher: new Set(FISHER_KEYS),
  coppock: new Set(COPPOCK_KEYS),
  choppiness: new Set(CHOPPINESS_KEYS),
  ulcer: new Set(ULCER_KEYS),
  stddev: new Set(STDDEV_KEYS),
  cmo: new Set(CMO_KEYS),
  ppo: new Set(PPO_KEYS),
  pvo: new Set(PVO_KEYS),
  force_index: new Set(FORCE_INDEX_KEYS),
  elder_ray: new Set(ELDER_RAY_KEYS),
  rvi: new Set(RVI_KEYS),
  bb_percent: new Set(BB_PERCENT_KEYS),
  schaff_trend_cycle: new Set(STC_KEYS),
  chaikin_oscillator: new Set(CHAIKIN_OSC_KEYS),
  ease_of_movement: new Set(EOM_KEYS),
  price_volume_trend: new Set(PVT_KEYS),
  horizontal_lines: new Set(HORIZONTAL_LINES_KEYS),
};

const COMMON_QUANT_VISUAL_KEYS = [
  'showValueLabels', 'showLevelLabels', 'showLevelLines', 'seriesOpacity',
  'histogramOpacity', 'levelZoneEnabled', 'levelZoneRanges', 'levelZoneColor', 'levelZoneOpacity',
] as const;

const COMMON_QUANT_VISUAL_IDS: readonly IndicatorId[] = [
  'ema_ribbon', 'supertrend', 'psar', 'ichimoku', 'donchian', 'keltner', 'regression_channel', 'pivot_points',
  'rsi', 'macd', 'adx_dmi', 'atr', 'cci', 'williams_r', 'stoch_rsi', 'roc', 'awesome_oscillator',
  'ultimate_oscillator', 'tsi', 'mfi', 'obv', 'cmf', 'adl', 'z_score', 'hurst', 'hist_volatility',
  'sma', 'ema', 'dema', 'tema', 'hma', 'vwma', 'kama', 't3', 'chandelier_exit', 'bb', 'envelope', 'volume_bars', 'momentum',
  'trix', 'dpo', 'aroon', 'vortex', 'kst',
  'fisher', 'coppock', 'choppiness', 'ulcer', 'stddev', 'cmo', 'ppo', 'pvo', 'force_index', 'elder_ray', 'rvi', 'bb_percent',
  'schaff_trend_cycle', 'chaikin_oscillator', 'ease_of_movement', 'price_volume_trend',
];

for (const id of COMMON_QUANT_VISUAL_IDS) {
  INDICATOR_ALLOWED_KEYS[id] = new Set([...INDICATOR_ALLOWED_KEYS[id], ...COMMON_QUANT_VISUAL_KEYS]);
}

// Setiap keluaran garis dapat dimatikan secara independen tanpa mengubah formula.
// Pemetaan ini diselaraskan dengan key yang benar-benar dikembalikan quant*SeriesSpecs.
export const QUANT_LINE_VISIBILITY: Partial<Record<IndicatorId, readonly string[]>> = {
  supertrend: ['bull', 'bear'],
  psar: ['up', 'down'],
  ichimoku: ['tenkan', 'kijun', 'senkouA', 'senkouB'],
  donchian: ['upper', 'lower'],
  keltner: ['basis', 'upper', 'lower'],
  regression_channel: ['mid', 'upper', 'lower'],
  sma: ['sma'], ema: ['ema'], dema: ['dema'], tema: ['tema'], hma: ['hma'],
  vwma: ['vwma'], kama: ['kama'], t3: ['t3'],
  bb: ['mid', 'upper', 'lower'], envelope: ['basis', 'upper', 'lower'],
  rsi: ['rsi', 'ma'], macd: ['macd', 'signal'], adx_dmi: ['adx', 'diPlus', 'diMinus'],
  atr: ['atr'], cci: ['cci'], williams_r: ['wr'], stoch_rsi: ['k', 'd'], roc: ['roc'],
  ultimate_oscillator: ['uo'], tsi: ['tsi', 'signal'], mfi: ['mfi'], obv: ['obv'],
  cmf: ['cmf'], adl: ['adl'], z_score: ['z'], hurst: ['hurst'], hist_volatility: ['hv'],
  momentum: ['mom'], trix: ['trix', 'signal'], dpo: ['dpo'],
  aroon: ['up', 'down'], vortex: ['plus', 'minus'], kst: ['kst', 'signal'],
  fisher: ['fisher'], coppock: ['coppock'], choppiness: ['chop'], ulcer: ['ulcer'],
  stddev: ['sd'], cmo: ['cmo'], ppo: ['ppo', 'signal'], pvo: ['pvo', 'signal'],
  force_index: ['force'], elder_ray: ['bull', 'bear'], rvi: ['rvi', 'signal'],
  bb_percent: ['percentB'], schaff_trend_cycle: ['stc'], chaikin_oscillator: ['chaikin'],
  ease_of_movement: ['eom'], price_volume_trend: ['pvt', 'signal'],
};

for (const [id, lineKeys] of Object.entries(QUANT_LINE_VISIBILITY) as [IndicatorId, readonly string[]][]) {
  for (const lineKey of lineKeys) {
    const key = `showLine_${lineKey}`;
    INDICATOR_PARAM_SPECS[key] = { kind: 'boolean', defaultValue: true };
    (INDICATOR_ALLOWED_KEYS[id] as Set<string>).add(key);
  }
}

export const QUANT_HISTOGRAM_IDS: readonly IndicatorId[] = ['macd', 'awesome_oscillator', 'volume_bars', 'ppo', 'pvo'];
for (const id of QUANT_HISTOGRAM_IDS) {
  INDICATOR_PARAM_SPECS.showHistogram = { kind: 'boolean', defaultValue: true };
  (INDICATOR_ALLOWED_KEYS[id] as Set<string>).add('showHistogram');
}

export function validateStochLevelsString(
  rawVal: unknown,
  field = 'stochLevels',
): ValidationResult<string> {
  if (typeof rawVal !== 'string') {
    return failResult(
      'L1_SYNTAX',
      'INVALID_STOCH_LEVELS_TYPE',
      'Level Stochastic harus berupa teks angka dipisahkan koma (misal: 20, 80, 50).',
      field,
    );
  }
  if (rawVal.length > 64) {
    return failResult(
      'L1_SYNTAX',
      'STOCH_LEVELS_TOO_LONG',
      'Level Stochastic maksimal 64 karakter.',
      field,
    );
  }

  const trimmed = rawVal.trim();
  if (!trimmed) {
    return okResult('', 'L2_SEMANTIC');
  }
  if (!/^[0-9.,\s]+$/.test(trimmed)) {
    return failResult(
      'L1_SYNTAX',
      'INVALID_STOCH_LEVELS_CHAR',
      'Level Stochastic hanya boleh berisi angka 0–100 dan tanda koma.',
      field,
    );
  }

  const tokens = trimmed.split(',').map((t) => t.trim());
  if (tokens.some((t) => t.length === 0)) {
    return failResult(
      'L2_SEMANTIC',
      'EMPTY_STOCH_LEVEL_TOKEN',
      'Format level Stochastic tidak boleh memiliki koma kosong.',
      field,
    );
  }
  if (tokens.length > 10) {
    return failResult(
      'L2_SEMANTIC',
      'TOO_MANY_STOCH_LEVELS',
      'Maksimal 10 level horizontal pada Stochastic Oscillator.',
      field,
    );
  }

  const normalizedNums: number[] = [];
  const seen = new Set<number>();
  for (const token of tokens) {
    if (!/^\d+(?:\.\d+)?$/.test(token)) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_STOCH_LEVEL_NUMBER',
        `Nilai level "${token}" tidak valid.`,
        field,
      );
    }
    const num = Number(token);
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      return failResult(
        'L2_SEMANTIC',
        'STOCH_LEVEL_OUT_OF_RANGE',
        `Level Stochastic (${token}) harus di antara 0 dan 100.`,
        field,
      );
    }
    const rounded = Number(num.toFixed(2));
    if (!seen.has(rounded)) {
      seen.add(rounded);
      normalizedNums.push(rounded);
    }
  }
  return okResult(normalizedNums.join(', '), 'L2_SEMANTIC');
}

export function validateLevelsAnyString(
  rawVal: unknown,
  field = 'levels',
): ValidationResult<string> {
  if (typeof rawVal !== 'string') {
    return failResult('L1_SYNTAX', 'INVALID_LEVELS_TYPE', 'Level harus berupa teks angka dipisahkan koma.', field);
  }
  if (rawVal.length > 64) {
    return failResult('L1_SYNTAX', 'LEVELS_TOO_LONG', 'Level maksimal 64 karakter.', field);
  }
  const trimmed = rawVal.trim();
  if (!trimmed) return okResult('', 'L2_SEMANTIC');
  if (!/^[0-9.,\s+-]+$/.test(trimmed)) {
    return failResult('L1_SYNTAX', 'INVALID_LEVELS_CHAR', 'Level hanya boleh berisi angka, tanda minus, dan koma.', field);
  }
  const tokens = trimmed.split(',').map((t) => t.trim());
  if (tokens.some((t) => t.length === 0)) {
    return failResult('L2_SEMANTIC', 'EMPTY_LEVEL_TOKEN', 'Format level tidak boleh memiliki koma kosong.', field);
  }
  if (tokens.length > 10) {
    return failResult('L2_SEMANTIC', 'TOO_MANY_LEVELS', 'Maksimal 10 level horizontal.', field);
  }
  const out: number[] = [];
  const seen = new Set<number>();
  for (const token of tokens) {
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(token)) {
      return failResult('L2_SEMANTIC', 'INVALID_LEVEL_NUMBER', `Nilai level "${token}" tidak valid.`, field);
    }
    const num = Number(token);
    if (!Number.isFinite(num) || Math.abs(num) > 1e9) {
      return failResult('L2_SEMANTIC', 'LEVEL_OUT_OF_RANGE', `Level (${token}) di luar jangkauan.`, field);
    }
    const rounded = Number(num.toFixed(4));
    if (!seen.has(rounded)) {
      seen.add(rounded);
      out.push(rounded);
    }
  }
  return okResult(out.join(', '), 'L2_SEMANTIC');
}

export function validateZoneRangesString(rawVal: unknown, field = 'levelZoneRanges'): ValidationResult<string> {
  if (typeof rawVal !== 'string') return failResult('L1_SYNTAX', 'INVALID_ZONE_RANGES_TYPE', 'Rentang zona harus berupa teks.', field);
  if (rawVal.length > 160) return failResult('L1_SYNTAX', 'ZONE_RANGES_TOO_LONG', 'Maksimal 160 karakter untuk rentang zona.', field);
  const raw = rawVal.trim();
  if (!raw) return okResult('', 'L2_SEMANTIC');
  const pairs = raw.split(';').map((item) => item.trim());
  if (pairs.length > 6) return failResult('L2_SEMANTIC', 'TOO_MANY_ZONES', 'Maksimal 6 zona level.', field);
  const clean: string[] = [];
  for (const pair of pairs) {
    const match = /^([+-]?\d+(?:\.\d+)?)\s*:\s*([+-]?\d+(?:\.\d+)?)$/.exec(pair);
    if (!match) return failResult('L1_SYNTAX', 'INVALID_ZONE_RANGE', `Format zona "${pair}" tidak valid. Gunakan bawah:atas;contoh 0:30;70:100.`, field);
    const lower = Number(match[1]);
    const upper = Number(match[2]);
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || Math.abs(lower) > 1e9 || Math.abs(upper) > 1e9 || lower >= upper) {
      return failResult('L2_SEMANTIC', 'INVALID_ZONE_BOUNDS', `Batas zona "${pair}" harus angka dan batas bawah lebih kecil dari batas atas.`, field);
    }
    clean.push(`${Number(lower.toFixed(4))}:${Number(upper.toFixed(4))}`);
  }
  return okResult(clean.join(';'), 'L2_SEMANTIC');
}

export function getDefaultParamsForIndicator(
  id: IndicatorId,
): Record<string, number | boolean | string> {
  const keys = INDICATOR_ALLOWED_KEYS[id];
  const out: Record<string, number | boolean | string> = {};
  for (const key of keys) {
    out[key] = INDICATOR_PARAM_SPECS[key].defaultValue;
  }
  const zoneDefaults: Partial<Record<IndicatorId, string>> = {
    rsi: '0:30;70:100', stochastic: '0:20;80:100', stoch_rsi: '0:20;80:100',
    williams_r: '-100:-80;-20:0', mfi: '0:20;80:100', ultimate_oscillator: '0:30;70:100',
    bb_percent: '0:0.2;0.8:1', schaff_trend_cycle: '0:25;75:100',
    cmo: '-100:-50;50:100',
    cci: '-250:-100;100:250',
    adx_dmi: '0:20;25:100',
    aroon: '0:30;70:100',
    choppiness: '0:38.2;61.8:100',
  };
  const defaultRanges = zoneDefaults[id];
  if (defaultRanges) {
    out.levelZoneEnabled = true;
    out.levelZoneRanges = defaultRanges;
  }
  return out;
}

function validateParamValue(
  key: string,
  val: unknown,
): ValidationResult<number | boolean | string> {
  const spec = INDICATOR_PARAM_SPECS[key];
  if (!spec) {
    return failResult(
      'L1_SYNTAX',
      'UNKNOWN_INDICATOR_PARAM',
      `Parameter indikator "${key}" tidak dikenali.`,
      key,
    );
  }
  if (spec.kind === 'enum') {
    return validateEnum(val, spec.allowed, key, 'L1_SYNTAX');
  }
  if (spec.kind === 'boolean') {
    return validateBoolean(val, key, 'L1_SYNTAX');
  }
  if (spec.kind === 'color') {
    return validateHexColor(val, key, 'L1_SYNTAX');
  }
  if (spec.kind === 'levels') {
    return validateStochLevelsString(val, key);
  }
  if (spec.kind === 'levelsAny') {
    return validateLevelsAnyString(val, key);
  }
  if (spec.kind === 'ranges') {
    return validateZoneRangesString(val, key);
  }
  if (spec.kind === 'int') {
    return validateFiniteNumber(val, key, {
      integer: true,
      min: spec.min,
      max: spec.max,
      layer: 'L2_SEMANTIC',
    });
  }
  return validateFiniteNumber(val, key, {
    min: spec.min,
    max: spec.max,
    layer: 'L2_SEMANTIC',
  });
}

export function validateIndicatorParamPatch(
  indicatorId: IndicatorId,
  rawPatch: unknown,
): ValidationResult<Record<string, number | boolean | string>> {
  const idRes = validateEnum(indicatorId, VALID_INDICATOR_IDS, 'indicatorId', 'L1_SYNTAX');
  if (!idRes.ok) return idRes;

  const objRes = validatePlainObject(rawPatch, 'params', 'L1_SYNTAX');
  if (!objRes.ok) return objRes;

  const entries = Object.entries(objRes.value);
  if (entries.length === 0) {
    return failResult(
      'L2_SEMANTIC',
      'EMPTY_INDICATOR_PATCH',
      'Tidak ada parameter indikator yang diubah.',
      'params',
    );
  }

  const allowedKeys = INDICATOR_ALLOWED_KEYS[idRes.value];
  const sanitizedPatch: Record<string, number | boolean | string> = {};

  for (const [key, val] of entries) {
    if (!allowedKeys.has(key)) {
      return failResult(
        'L2_SEMANTIC',
        'DISALLOWED_PARAM_FOR_INDICATOR',
        `Parameter "${key}" tidak berlaku untuk indikator ${idRes.value}.`,
        key,
      );
    }
    const vRes = validateParamValue(key, val);
    if (!vRes.ok) return vRes;
    sanitizedPatch[key] = vRes.value;
  }

  return okResult(sanitizedPatch, 'L2_SEMANTIC');
}

export function validateIndicatorInstance(
  raw: unknown,
  field = 'indicator',
): ValidationResult<IndicatorInstance> {
  const objRes = validatePlainObject(raw, field, 'L1_SYNTAX');
  if (!objRes.ok) return objRes;
  const o = objRes.value;

  const idRes = validateEnum(o.id, VALID_INDICATOR_IDS, `${field}.id`);
  if (!idRes.ok) return idRes;

  const instIdRes = validateString(o.instanceId, `${field}.instanceId`, {
    minLength: 2,
    maxLength: 80,
    pattern: /^[a-zA-Z0-9_-]{2,80}$/,
  });
  if (!instIdRes.ok) return instIdRes;

  const nameRes = validateString(o.name, `${field}.name`, {
    minLength: 1,
    maxLength: 100,
  });
  if (!nameRes.ok) return nameRes;

  const visRes = validateBoolean(o.visible, `${field}.visible`);
  if (!visRes.ok) return visRes;

  const paramsObjRes = validatePlainObject(o.params, `${field}.params`);
  if (!paramsObjRes.ok) return paramsObjRes;

  const defaults = getDefaultParamsForIndicator(idRes.value);
  const allowedKeys = INDICATOR_ALLOWED_KEYS[idRes.value];
  const validatedParams: Record<string, number | boolean | string> = { ...defaults };

  for (const [key, val] of Object.entries(paramsObjRes.value)) {
    if (!allowedKeys.has(key)) {
      return failResult(
        'L2_SEMANTIC',
        'DISALLOWED_PARAM_FOR_INDICATOR',
        `${field}.params.${key} tidak valid untuk ${idRes.value}.`,
        `${field}.params.${key}`,
      );
    }
    const vRes = validateParamValue(key, val);
    if (!vRes.ok) return vRes;
    validatedParams[key] = vRes.value;
  }

  if (
    idRes.value === 'market_structure_smc' &&
    Number(validatedParams.baseMaxBars) < Number(validatedParams.baseMinBars)
  ) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_SMC_BASE_RANGE',
      'Panjang Maksimal Base (baseMaxBars) harus lebih besar atau sama dengan Panjang Minimal Base (baseMinBars).',
      `${field}.params.baseMaxBars`,
    );
  }

  if (
    idRes.value === 'volume_profile' &&
    String(validatedParams.vpPocColor).toUpperCase() === '#C6A66C' &&
    String(validatedParams.vpNodeColor).toUpperCase() === '#6BA49C' &&
    String(validatedParams.vpHistogramColor).toUpperCase() === '#5B8991'
  ) {
    validatedParams.vpPocColor = '#E8C67D';
    validatedParams.vpNodeColor = '#84CFC3';
    validatedParams.vpHistogramColor = '#7EB6C4';
  }
  return okResult(
    {
      instanceId: instIdRes.value,
      id: idRes.value,
      name: nameRes.value,
      visible: visRes.value,
      params: validatedParams,
    },
    'L3_PERSISTENCE',
  );
}

export function validateAddIndicatorAction(input: {
  indicatorId: unknown;
  existingIndicators: IndicatorInstance[];
  allowMultiple: boolean;
}): ValidationResult<{ indicatorId: IndicatorId }> {
  const idRes = validateEnum(input.indicatorId, VALID_INDICATOR_IDS, 'indicatorId');
  if (!idRes.ok) return idRes;

  if (!input.allowMultiple && input.existingIndicators.some((ind) => ind.id === idRes.value)) {
    return failResult(
      'L2_SEMANTIC',
      'INDICATOR_ALREADY_ACTIVE',
      `Indikator ${idRes.value} sudah aktif pada chart dan hanya mendukung 1 instance.`,
      'indicatorId',
    );
  }

  if (input.existingIndicators.length >= 10) {
    return failResult(
      'L2_SEMANTIC',
      'TOO_MANY_INDICATORS',
      'Maksimal 10 indikator aktif tercapai.',
      'indicators',
    );
  }

  return okResult({ indicatorId: idRes.value }, 'L4_ACTION_OUTPUT');
}

export function validateToggleIndicatorAction(input: {
  instanceId: unknown;
  existingIndicators: IndicatorInstance[];
}): ValidationResult<{ target: IndicatorInstance; nextVisible: boolean }> {
  const idRes = validateString(input.instanceId, 'instanceId', { minLength: 2, maxLength: 80 });
  if (!idRes.ok) return idRes;

  const target = input.existingIndicators.find((ind) => ind.instanceId === idRes.value);
  if (!target) {
    return failResult(
      'L2_SEMANTIC',
      'INDICATOR_NOT_FOUND',
      `Indikator dengan ID "${idRes.value}" tidak ditemukan.`,
      'instanceId',
    );
  }

  return okResult({ target, nextVisible: !target.visible }, 'L4_ACTION_OUTPUT');
}

export function validateRemoveIndicatorAction(input: {
  instanceId: unknown;
  existingIndicators: IndicatorInstance[];
}): ValidationResult<{ target: IndicatorInstance }> {
  const idRes = validateString(input.instanceId, 'instanceId', { minLength: 2, maxLength: 80 });
  if (!idRes.ok) return idRes;

  const target = input.existingIndicators.find((ind) => ind.instanceId === idRes.value);
  if (!target) {
    return failResult(
      'L2_SEMANTIC',
      'INDICATOR_NOT_FOUND',
      `Indikator dengan ID "${idRes.value}" tidak ditemukan untuk dihapus.`,
      'instanceId',
    );
  }

  return okResult({ target }, 'L4_ACTION_OUTPUT');
}

export function validateIndicatorUpdateAction(input: {
  instanceId: unknown;
  rawPatch: unknown;
  existingIndicators: IndicatorInstance[];
}): ValidationResult<{
  target: IndicatorInstance;
  mergedParams: Record<string, number | boolean | string>;
}> {
  const idRes = validateString(input.instanceId, 'instanceId', { minLength: 2, maxLength: 80 });
  if (!idRes.ok) return idRes;

  const target = input.existingIndicators.find((ind) => ind.instanceId === idRes.value);
  if (!target) {
    return failResult(
      'L2_SEMANTIC',
      'INDICATOR_NOT_FOUND',
      `Indikator dengan ID "${idRes.value}" tidak ditemukan.`,
      'instanceId',
    );
  }

  const patchRes = validateIndicatorParamPatch(target.id, input.rawPatch);
  if (!patchRes.ok) return patchRes;

  const mergedParams = {
    ...getDefaultParamsForIndicator(target.id),
    ...target.params,
    ...patchRes.value,
  };

  if (
    (target.id === 'kama' && Number(mergedParams.kamaFast) >= Number(mergedParams.kamaSlow)) ||
    (target.id === 'schaff_trend_cycle' && Number(mergedParams.stcFast) >= Number(mergedParams.stcSlow)) ||
    (target.id === 'chaikin_oscillator' && Number(mergedParams.chOscFast) >= Number(mergedParams.chOscSlow))
  ) {
    return failResult('L2_SEMANTIC', 'FAST_LENGTH_MUST_BE_SHORTER', 'Periode cepat harus lebih kecil daripada periode lambat.', 'fastLength');
  }

  if (
    target.id === 'market_structure_smc' &&
    Number(mergedParams.baseMaxBars) < Number(mergedParams.baseMinBars)
  ) {
    return failResult(
      'L2_SEMANTIC',
      'INVALID_SMC_BASE_RANGE',
      'Panjang Maksimal Base (baseMaxBars) harus lebih besar atau sama dengan Panjang Minimal Base (baseMinBars).',
      'baseMaxBars',
    );
  }

  return okResult(
    {
      target,
      mergedParams,
    },
    'L4_ACTION_OUTPUT',
  );
}

export function validateIndicatorParams(
  indicatorId: IndicatorId,
  rawParams: unknown = {},
): ValidationResult<Record<string, number | boolean | string>> {
  const idRes = validateEnum(indicatorId, VALID_INDICATOR_IDS, 'indicatorId');
  if (!idRes.ok) return idRes;

  const defaults = getDefaultParamsForIndicator(idRes.value);
  if (
    rawParams &&
    typeof rawParams === 'object' &&
    !Array.isArray(rawParams) &&
    Object.keys(rawParams as Record<string, unknown>).length > 0
  ) {
    const objRes = validatePlainObject(rawParams, 'params');
    if (!objRes.ok) return objRes;
    const allowedKeys = INDICATOR_ALLOWED_KEYS[idRes.value];
    const cleanParams: Record<string, number | boolean | string> = { ...defaults };
    for (const [k, v] of Object.entries(objRes.value)) {
      if (!allowedKeys.has(k)) {
        return failResult(
          'L2_SEMANTIC',
          'DISALLOWED_PARAM_FOR_INDICATOR',
          `Parameter "${k}" tidak berlaku untuk indikator ${idRes.value}.`,
          k,
        );
      }
      const pRes = validateParamValue(k, v);
      if (!pRes.ok) return pRes;
      cleanParams[k] = pRes.value;
    }
    // Migrate legacy shared line-width settings into newly independent line controls.
    // Explicit per-line values always win; legacy settings only seed missing fields.
    const legacyWidthMap: Partial<Record<IndicatorId, ReadonlyArray<readonly [string, string]>>> = {
      rsi: [['rsiMaLineWidth', 'rsiLineWidth']],
      macd: [['macdSignalLineWidth', 'macdLineWidth']],
      adx_dmi: [['diPlusLineWidth', 'diLineWidth'], ['diMinusLineWidth', 'diLineWidth']],
      stoch_rsi: [['rsrKLineWidth', 'rsrLineWidth'], ['rsrDLineWidth', 'rsrLineWidth']],
      tsi: [['tsiSignalLineWidth', 'tsiLineWidth']],
      trix: [['trixSignalLineWidth', 'trixLineWidth']],
      aroon: [['aroonUpLineWidth', 'aroonLineWidth'], ['aroonDownLineWidth', 'aroonLineWidth']],
      vortex: [['viPlusLineWidth', 'viLineWidth'], ['viMinusLineWidth', 'viLineWidth']],
      kst: [['kstSignalLineWidth', 'kstLineWidth']],
      supertrend: [['stBullWidth', 'stLineWidth'], ['stBearWidth', 'stLineWidth']],
      ichimoku: [['ichiTenkanWidth', 'ichiLineWidth'], ['ichiKijunWidth', 'ichiLineWidth'], ['ichiSenkouAWidth', 'ichiLineWidth'], ['ichiSenkouBWidth', 'ichiLineWidth'], ['ichiChikouWidth', 'ichiLineWidth']],
      donchian: [['dcUpperLineWidth', 'dcLineWidth'], ['dcLowerLineWidth', 'dcLineWidth'], ['dcBasisLineWidth', 'dcLineWidth']],
      keltner: [['kcBasisLineWidth', 'kcLineWidth'], ['kcUpperLineWidth', 'kcLineWidth'], ['kcLowerLineWidth', 'kcLineWidth']],
      regression_channel: [['rcMidLineWidth', 'rcLineWidth'], ['rcUpperLineWidth', 'rcLineWidth'], ['rcLowerLineWidth', 'rcLineWidth']],
      pivot_points: [['ppPivotWidth', 'ppLineWidth'], ['ppResistanceWidth', 'ppLineWidth'], ['ppSupportWidth', 'ppLineWidth'], ['ppCprWidth', 'ppLineWidth']],
      bb: [['bbxMidWidth', 'bbxLineWidth'], ['bbxUpperWidth', 'bbxLineWidth'], ['bbxLowerWidth', 'bbxLineWidth']],
      envelope: [['envBasisLineWidth', 'envLineWidth'], ['envUpperLineWidth', 'envLineWidth'], ['envLowerLineWidth', 'envLineWidth']],
      bb_4smma: [['bbUpperWidth', 'bbLineWidth'], ['bbBasisWidth', 'bbLineWidth'], ['bbLowerWidth', 'bbLineWidth']],
      vwap: [['vwapBand1LineWidth', 'vwapLineWidth'], ['vwapBand2LineWidth', 'vwapLineWidth'], ['vwapBand3LineWidth', 'vwapLineWidth']],
    };
    for (const [newKey, oldKey] of legacyWidthMap[idRes.value] ?? []) {
      if (!Object.prototype.hasOwnProperty.call(objRes.value, newKey) && Object.prototype.hasOwnProperty.call(objRes.value, oldKey)) {
        cleanParams[newKey] = cleanParams[oldKey];
      }
    }

    if (
      (idRes.value === 'kama' && Number(cleanParams.kamaFast) >= Number(cleanParams.kamaSlow)) ||
      (idRes.value === 'schaff_trend_cycle' && Number(cleanParams.stcFast) >= Number(cleanParams.stcSlow)) ||
      (idRes.value === 'chaikin_oscillator' && Number(cleanParams.chOscFast) >= Number(cleanParams.chOscSlow))
    ) {
      return failResult('L2_SEMANTIC', 'FAST_LENGTH_MUST_BE_SHORTER', 'Periode cepat harus lebih kecil daripada periode lambat.', 'fastLength');
    }
    if (
      idRes.value === 'market_structure_smc' &&
      Number(cleanParams.baseMaxBars) < Number(cleanParams.baseMinBars)
    ) {
      return failResult(
        'L2_SEMANTIC',
        'INVALID_SMC_BASE_RANGE',
        'Panjang Maksimal Base (baseMaxBars) harus lebih besar atau sama dengan Panjang Minimal Base (baseMinBars).',
        'baseMaxBars',
      );
    }
    return okResult(cleanParams, 'L2_SEMANTIC');
  }

  return okResult(defaults, 'L2_SEMANTIC');
}

export function validateIndicatorComputeInput(
  rawCandles: unknown,
  indicatorId: IndicatorId,
  rawParams: unknown = {},
): ValidationResult<{
  candles: Candle[];
  params: Record<string, number | boolean | string>;
}> {
  const seriesRes = sanitizeCandleSeries(rawCandles, { requireNonEmpty: false });
  if (!seriesRes.ok) return seriesRes;

  const paramsRes = validateIndicatorParams(indicatorId, rawParams);
  if (!paramsRes.ok) return paramsRes;

  return okResult(
    { candles: seriesRes.value, params: paramsRes.value },
    'L2_SEMANTIC',
    seriesRes.warnings,
  );
}
