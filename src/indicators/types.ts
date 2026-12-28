import type { UTCTimestamp } from 'lightweight-charts';
import type {
  BackgroundLayerSettings,
  BackgroundPoint,
  CoreSettings,
  DualPoint,
  DualSettings,
  FullColorSettings,
  FullLayerSettings,
  FullPoint,
  MomentumTone,
  OHLC,
  SqzPivot,
  SqzPivotKind,
  SqzPivotTag,
  SqzStructureEvent,
  SqzStructureKind,
  SqzStructureLine,
  SqzStructureResult,
  SqzTrend,
  SqueezeState as DualSqueezeState,
  TrmArrayEnginePoint,
} from './Dual_SQZ_Full_and_Background';

export type IndicatorId =
  | 'squeeze_momentum'
  | 'trm_array'
  | 'bb_4smma'
  | 'stochastic'
  | 'market_structure_smc'
  | 'volume_profile'
  | 'vwap'
  // Institutional quant overlays
  | 'ema_ribbon'
  | 'supertrend'
  | 'psar'
  | 'ichimoku'
  | 'donchian'
  | 'keltner'
  | 'regression_channel'
  | 'pivot_points'
  // Institutional quant panes
  | 'rsi'
  | 'macd'
  | 'adx_dmi'
  | 'atr'
  | 'cci'
  | 'williams_r'
  | 'stoch_rsi'
  | 'roc'
  | 'awesome_oscillator'
  | 'ultimate_oscillator'
  | 'tsi'
  | 'mfi'
  | 'obv'
  | 'cmf'
  | 'adl'
  | 'z_score'
  | 'hurst'
  | 'hist_volatility'
  // core & extended quant overlays
  | 'sma'
  | 'ema'
  | 'dema'
  | 'tema'
  | 'hma'
  | 'vwma'
  | 'kama'
  | 't3'
  | 'chandelier_exit'
  | 'bb'
  | 'envelope'
  // core & extended quant panes
  | 'volume_bars'
  | 'momentum'
  | 'trix'
  | 'dpo'
  | 'aroon'
  | 'vortex'
  | 'kst'
  | 'fisher'
  | 'coppock'
  | 'choppiness'
  | 'ulcer'
  | 'stddev'
  | 'cmo'
  | 'ppo'
  | 'pvo'
  | 'force_index'
  | 'elder_ray'
  | 'rvi'
  | 'bb_percent'
  | 'schaff_trend_cycle'
  | 'chaikin_oscillator'
  | 'ease_of_movement'
  | 'price_volume_trend'
  // garis horizontal manual dengan input level angka
  | 'horizontal_lines';

export type VwapAnchorPeriod = 'session' | 'week' | 'month';

export type IndicatorCategory = 'overlay' | 'pane';

export type StochasticPriceField = 'low_high' | 'close_close';
export type StochasticMaMethod = 'sma' | 'ema' | 'smma' | 'lwma';

export type PriceSource =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'hl2'
  | 'hlc3'
  | 'ohlc4'
  | 'hlcc4';

export interface IndicatorDefinition {
  id: IndicatorId;
  name: string;
  shortName: string;
  category: IndicatorCategory;
  description: string;
  allowMultiple: boolean;
  defaultParams: Record<string, number | boolean | string>;
}

export interface IndicatorInstance {
  instanceId: string;
  id: IndicatorId;
  name: string;
  visible: boolean;
  params: Record<string, number | boolean | string>;
}

export interface LineValuePoint {
  time: UTCTimestamp;
  value: number;
}

export type SqueezeState = 'sqz_on' | 'sqz_off' | 'no_sqz';

export interface DualSqueezeOutput {
  points: DualPoint[];
  settings: DualSettings;
  fullColors: Required<FullColorSettings>;
  bgColors: Record<MomentumTone, string>;
  latest: DualPoint | null;
  structure?: SqzStructureResult;
}

/**
 * Output of the independent TRM Array indicator: its own engine, own settings
 * and own tone palette — fully separate from the TRM Candles pane indicator.
 */
export interface TrmArrayOutput {
  points: TrmArrayEnginePoint[];
  settings: BackgroundLayerSettings;
  colors: Record<MomentumTone, string>;
  latest: TrmArrayEnginePoint | null;
}

export type {
  BackgroundLayerSettings,
  BackgroundPoint,
  CoreSettings,
  DualPoint,
  DualSettings,
  DualSqueezeState,
  FullColorSettings,
  FullLayerSettings,
  FullPoint,
  MomentumTone,
  OHLC,
  SqzPivot,
  SqzPivotKind,
  SqzPivotTag,
  SqzStructureEvent,
  SqzStructureKind,
  SqzStructureLine,
  SqzStructureResult,
  SqzTrend,
  TrmArrayEnginePoint,
};

export interface Bb4SmmaOutput {
  bbUpperSeries: LineValuePoint[];
  bbBasisSeries: LineValuePoint[];
  bbLowerSeries: LineValuePoint[];
  smma21Series: LineValuePoint[];
  smma50Series: LineValuePoint[];
  smma100Series: LineValuePoint[];
  smma200Series: LineValuePoint[];
}

export interface StochasticPoint {
  time: UTCTimestamp;
  k: number | null;
  d: number | null;
}

export interface StochasticOutput {
  kSeries: LineValuePoint[];
  dSeries: LineValuePoint[];
  levels: number[];
  latest: StochasticPoint | null;
}

export interface VwapPoint {
  time: UTCTimestamp;
  sessionId: number;
  vwap: number;
  stdev: number;
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
  upper3: number;
  lower3: number;
}

export interface VwapOutput {
  vwapSeries: LineValuePoint[];
  upper1Series: LineValuePoint[];
  lower1Series: LineValuePoint[];
  upper2Series: LineValuePoint[];
  lower2Series: LineValuePoint[];
  upper3Series: LineValuePoint[];
  lower3Series: LineValuePoint[];
  points: VwapPoint[];
  latest: VwapPoint | null;
}

export type {
  ConfirmedPivot,
  Direction as SmcDirection,
  IndicatorConfig as MarketStructureSmcConfig,
  IndicatorDiagnostics as MarketStructureSmcDiagnostics,
  IndicatorResult as MarketStructureSmcOutput,
  IndicatorSignal as SmcIndicatorSignal,
  MarketTrend as SmcMarketTrend,
  OHLCVBar,
  PriceZone,
  SignalKind as SmcSignalKind,
  StructureEvent,
  StructureKind as SmcStructureKind,
  StructureLine,
  StructureLineKind as SmcStructureLineKind,
  ZoneKind as SmcZoneKind,
  ZoneStatus as SmcZoneStatus,
} from './marketStructureSmc';
