export type ValidationLayer =
  | 'L1_SYNTAX'
  | 'L2_SEMANTIC'
  | 'L3_PERSISTENCE'
  | 'L4_ACTION_OUTPUT';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  layer: ValidationLayer;
  code: string;
  field?: string;
  message: string;
  severity?: ValidationSeverity;
}

export type ValidationResult<T> =
  | {
      ok: true;
      value: T;
      layer: ValidationLayer;
      warnings?: ValidationIssue[];
    }
  | {
      ok: false;
      error: string;
      code: string;
      layer: ValidationLayer;
      issues: ValidationIssue[];
    };

export const VALID_MARKETS = ['spot', 'futures'] as const;

export const VALID_TIMEFRAMES = [
  '1s',
  '5s',
  '10s',
  '15s',
  '30s',
  '1m',
  '2m',
  '3m',
  '5m',
  '10m',
  '15m',
  '30m',
  '1h',
  '90m',
  '2h',
  '3h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '2d',
  '3d',
  '5d',
  '1w',
  '14d',
  '15d',
  '1M',
  '3M',
  '1Y',
] as const;

export const BINANCE_NATIVE_TIMEFRAMES = [
  '1s',
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
] as const;

export const SUB_MINUTE_AGG_TIMEFRAMES = ['5s', '10s', '15s', '30s'] as const;

export const FUTURES_UNSUPPORTED_TIMEFRAMES = new Set<string>(['1s']);

export function isTimeframeSupportedForMarket(
  timeframe: (typeof VALID_TIMEFRAMES)[number],
  market: (typeof VALID_MARKETS)[number]
): boolean {
  if (market === 'futures' && FUTURES_UNSUPPORTED_TIMEFRAMES.has(timeframe)) {
    return false;
  }
  return true;
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const STRICT_SYMBOL_RE = /^[A-Z0-9]{3,24}$/;

export function okResult<T>(
  value: T,
  layer: ValidationLayer = 'L4_ACTION_OUTPUT',
  warnings?: ValidationIssue[]
): ValidationResult<T> {
  return warnings && warnings.length > 0
    ? { ok: true, value, layer, warnings }
    : { ok: true, value, layer };
}

export function failResult<T = never>(
  layer: ValidationLayer,
  code: string,
  message: string,
  field?: string,
  extraIssues: ValidationIssue[] = []
): ValidationResult<T> {
  const primary: ValidationIssue = { layer, code, field, message, severity: 'error' };
  const issues = extraIssues.length > 0 ? [primary, ...extraIssues] : [primary];
  return {
    ok: false,
    error: message,
    code,
    layer,
    issues,
  };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function hasUnsafeKeys(value: unknown, depth = 0): boolean {
  if (depth > 12 || typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasUnsafeKeys(value[i], depth + 1)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) return true;
    if (hasUnsafeKeys((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

export function stripUnsafeKeys<T>(value: T, depth = 0): T {
  if (depth > 12 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUnsafeKeys(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (UNSAFE_OBJECT_KEYS.has(k)) continue;
    clean[k] = stripUnsafeKeys(v, depth + 1);
  }
  return clean as T;
}

export function validatePlainObject(
  value: unknown,
  field = 'payload',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<Record<string, unknown>> {
  if (!isPlainObject(value)) {
    return failResult(
      layer,
      'INVALID_OBJECT',
      `${field} harus berupa objek JSON yang valid.`,
      field
    );
  }
  if (hasUnsafeKeys(value)) {
    return failResult(
      'L1_SYNTAX',
      'UNSAFE_PROTOTYPE_KEY',
      `${field} mengandung kunci properti terlarang.`,
      field
    );
  }
  return okResult(value, layer);
}

export function validateFiniteNumber(
  raw: unknown,
  field: string,
  options: {
    min?: number;
    max?: number;
    exclusiveMin?: number;
    integer?: boolean;
    layer?: ValidationLayer;
  } = {}
): ValidationResult<number> {
  const layer = options.layer ?? 'L1_SYNTAX';
  let num: number;
  if (typeof raw === 'number') {
    num = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    num = Number(raw.trim());
  } else {
    return failResult(layer, 'INVALID_NUMBER', `${field} harus berupa angka valid.`, field);
  }

  if (!Number.isFinite(num)) {
    return failResult(layer, 'NON_FINITE_NUMBER', `${field} tidak boleh NaN atau Infinity.`, field);
  }

  if (options.integer && !Number.isInteger(num)) {
    return failResult(layer, 'EXPECTED_INTEGER', `${field} harus berupa bilangan bulat.`, field);
  }

  if (options.exclusiveMin !== undefined && !(num > options.exclusiveMin)) {
    return failResult(
      layer,
      'NUMBER_TOO_SMALL',
      `${field} harus lebih besar dari ${options.exclusiveMin}.`,
      field
    );
  }

  if (options.min !== undefined && num < options.min) {
    return failResult(
      layer,
      'NUMBER_BELOW_MIN',
      `${field} minimal adalah ${options.min}.`,
      field
    );
  }

  if (options.max !== undefined && num > options.max) {
    return failResult(
      layer,
      'NUMBER_ABOVE_MAX',
      `${field} maksimal adalah ${options.max}.`,
      field
    );
  }

  return okResult(num, layer);
}

export function validateBoolean(
  raw: unknown,
  field: string,
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<boolean> {
  if (typeof raw === 'boolean') return okResult(raw, layer);
  return failResult(layer, 'INVALID_BOOLEAN', `${field} harus bernilai boolean.`, field);
}

export function validateString(
  raw: unknown,
  field: string,
  options: {
    minLength?: number;
    maxLength?: number;
    pattern?: RegExp;
    patternMessage?: string;
    trim?: boolean;
    allowControlChars?: boolean;
    layer?: ValidationLayer;
  } = {}
): ValidationResult<string> {
  const layer = options.layer ?? 'L1_SYNTAX';
  if (typeof raw !== 'string') {
    return failResult(layer, 'INVALID_STRING', `${field} harus berupa teks.`, field);
  }

  const val = options.trim === false ? raw : raw.trim();
  if (!options.allowControlChars && CONTROL_CHAR_RE.test(val)) {
    return failResult(
      layer,
      'UNSAFE_CONTROL_CHARS',
      `${field} mengandung karakter kontrol tidak valid.`,
      field
    );
  }

  if (options.minLength !== undefined && val.length < options.minLength) {
    return failResult(
      layer,
      'STRING_TOO_SHORT',
      `${field} minimal ${options.minLength} karakter.`,
      field
    );
  }

  if (options.maxLength !== undefined && val.length > options.maxLength) {
    return failResult(
      layer,
      'STRING_TOO_LONG',
      `${field} maksimal ${options.maxLength} karakter.`,
      field
    );
  }

  if (options.pattern && !options.pattern.test(val)) {
    return failResult(
      layer,
      'STRING_PATTERN_MISMATCH',
      options.patternMessage ?? `Format ${field} tidak valid.`,
      field
    );
  }

  return okResult(val, layer);
}

export function validateEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  field: string,
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<T> {
  if (typeof raw !== 'string' || !allowed.includes(raw as T)) {
    return failResult(
      layer,
      'INVALID_ENUM',
      `${field} harus salah satu dari: ${allowed.join(', ')}.`,
      field
    );
  }
  return okResult(raw as T, layer);
}

export function validateHexColor(
  raw: unknown,
  field = 'color',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return failResult(layer, 'INVALID_HEX_COLOR', `${field} harus berupa string warna hex.`, field);
  }
  const trimmed = raw.trim();
  if (!STRICT_HEX_COLOR_RE.test(trimmed)) {
    return failResult(
      layer,
      'INVALID_HEX_COLOR',
      `${field} harus berformat hex #RRGGBB yang valid (contoh: #10B981).`,
      field
    );
  }
  return okResult(trimmed.toUpperCase(), layer);
}

export function validateSymbol(
  raw: unknown,
  field = 'symbol',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return failResult(layer, 'INVALID_SYMBOL', `${field} harus berupa teks pasangan kripto.`, field);
  }
  const norm = raw.trim().toUpperCase();
  if (!STRICT_SYMBOL_RE.test(norm)) {
    return failResult(
      layer,
      'INVALID_SYMBOL',
      `${field} harus terdiri dari 3-24 karakter alfanumerik huruf besar (contoh: BTCUSDT).`,
      field
    );
  }
  return okResult(norm, layer);
}

export function validateMarket(
  raw: unknown,
  field = 'market',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<(typeof VALID_MARKETS)[number]> {
  return validateEnum(raw, VALID_MARKETS, field, layer);
}

export function validateTimeframe(
  raw: unknown,
  field = 'timeframe',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<(typeof VALID_TIMEFRAMES)[number]> {
  return validateEnum(raw, VALID_TIMEFRAMES, field, layer);
}

export function validateTimeframeForMarket(
  raw: unknown,
  market: (typeof VALID_MARKETS)[number],
  field = 'timeframe',
  layer: ValidationLayer = 'L1_SYNTAX'
): ValidationResult<(typeof VALID_TIMEFRAMES)[number]> {
  const tfRes = validateTimeframe(raw, field, layer);
  if (!tfRes.ok) return tfRes;
  if (!isTimeframeSupportedForMarket(tfRes.value, market)) {
    return failResult(
      'L2_SEMANTIC',
      'UNSUPPORTED_MARKET_TIMEFRAME',
      `Timeframe "${tfRes.value}" tidak didukung pada pasar ${market}.`,
      field
    );
  }
  return tfRes;
}

export function safeJsonParse<T = unknown>(
  raw: string,
  field = 'json',
  maxBytes = 256_000
): ValidationResult<T> {
  if (typeof raw !== 'string') {
    return failResult('L1_SYNTAX', 'INVALID_JSON_INPUT', `${field} bukan string JSON.`, field);
  }
  if (raw.length > maxBytes) {
    return failResult(
      'L1_SYNTAX',
      'JSON_PAYLOAD_TOO_LARGE',
      `${field} melebihi batas ukuran ${maxBytes} karakter.`,
      field
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return failResult('L1_SYNTAX', 'MALFORMED_JSON', `${field} berisi JSON tidak valid.`, field);
  }
  if (hasUnsafeKeys(parsed)) {
    return failResult(
      'L1_SYNTAX',
      'UNSAFE_PROTOTYPE_KEY',
      `${field} mengandung kunci properti terlarang.`,
      field
    );
  }
  return okResult(parsed as T, 'L1_SYNTAX');
}
