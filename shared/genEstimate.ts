/**
 * What a run is expected to cost on a model that only says so once it has run. wiro's price
 * list then holds a sum in a small language of its own: named values, and parts that add
 * up, each a rate times a quantity for the settings it applies to. Read here, never run as
 * code: numbers, settings, `+ - * /`, comparisons, `and`, `or`, `??` and five functions.
 */

/** A number, a sum ("duration + in.video"), or one looked up by a setting's value. */
export type EstimateTerm = number | string | { by: string; table: Record<string, EstimateTerm> };

export interface GenEstimate {
  values?: Record<string, EstimateTerm>;
  parts: { when?: string; rate: EstimateTerm; quantity: EstimateTerm }[];
  /** What stands in for something nobody knows before the run. */
  typical?: Record<string, EstimateTerm>;
}

/** What is known of a run, by the provider's own names. */
export interface EstimateRun {
  /** Its settings as they are sent. */
  fields: Record<string, unknown>;
  /** How many files each field has. */
  files: Record<string, number>;
  /** How long the clips (`video`) and sounds (`audio`) are together; undefined where that is not known. */
  seconds: Record<string, number | undefined>;
}

type Value = number | string | boolean | undefined;

const num = (v: Value): number | undefined => {
  if (typeof v === 'boolean' || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = { min: Math.min, max: Math.max, round: Math.round, ceil: Math.ceil, floor: Math.floor };
const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|"([^"]*)"|([A-Za-z_][\w.]*)|(\?\?|[=!<>]=|[-+*/<>(),]))/y;

interface Token {
  kind: 'number' | 'text' | 'name' | 'sign';
  text: string;
}

function tokensOf(source: string): Token[] {
  const out: Token[] = [];
  const text = source.trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const m = TOKEN.exec(text);
    if (!m) throw new Error(`not a sum: ${source}`);
    const kind = m[1] !== undefined ? 'number' : m[2] !== undefined ? 'text' : m[3] !== undefined ? 'name' : 'sign';
    out.push({ kind, text: m[1] ?? m[2] ?? m[3] ?? m[4] });
  }
  return out;
}

/** The value of one sum. Whatever is worked out from something unknown is unknown too. */
function evaluate(source: string, valueOf: (name: string) => Value): Value {
  const tokens = tokensOf(source);
  let at = 0;
  const next = (...texts: string[]) => {
    const t = tokens[at];
    return t && t.kind !== 'text' && texts.includes(t.text) ? tokens[at++].text : null;
  };
  const expect = (text: string) => {
    if (!next(text)) throw new Error(`${text} is missing in: ${source}`);
  };
  const both = (a: Value, b: Value, of: (a: number, b: number) => number): Value => {
    const [x, y] = [num(a), num(b)];
    return x === undefined || y === undefined ? undefined : of(x, y);
  };

  const one = (): Value => {
    if (next('(')) {
      const v = or();
      expect(')');
      return v;
    }
    if (next('-')) return both(0, one(), (a, b) => a - b);
    const t = tokens[at++];
    if (!t || t.kind === 'sign') throw new Error(`not a sum: ${source}`);
    if (t.kind === 'number') return Number(t.text);
    if (t.kind === 'text') return t.text;
    if (!next('(')) return valueOf(t.text);
    const args = [or()];
    while (next(',')) args.push(or());
    expect(')');
    const known = args.map(num);
    if (!Object.hasOwn(FUNCTIONS, t.text)) throw new Error(`no such function: ${t.text}`);
    return known.includes(undefined) ? undefined : FUNCTIONS[t.text](...(known as number[]));
  };
  const product = (): Value => {
    let v = one();
    for (let sign = next('*', '/'); sign; sign = next('*', '/')) v = both(v, one(), sign === '*' ? (a, b) => a * b : (a, b) => a / b);
    return v;
  };
  const sum = (): Value => {
    let v = product();
    for (let sign = next('+', '-'); sign; sign = next('+', '-')) v = both(v, product(), sign === '+' ? (a, b) => a + b : (a, b) => a - b);
    return v;
  };
  const known = (): Value => {
    let v = sum();
    while (next('??')) {
      const other = sum();
      v ??= other;
    }
    return v;
  };
  const compared = (): Value => {
    const a = known();
    const sign = next('==', '!=', '>=', '<=', '>', '<');
    if (!sign) return a;
    const b = known();
    if (sign === '==') return String(a) === String(b);
    if (sign === '!=') return String(a) !== String(b);
    const [x, y] = [num(a), num(b)];
    if (x === undefined || y === undefined) return false;
    return sign === '>' ? x > y : sign === '<' ? x < y : sign === '>=' ? x >= y : x <= y;
  };
  const and = (): Value => {
    let v = compared();
    while (next('and')) v = [v, compared()].every(Boolean);
    return v;
  };
  const or = (): Value => {
    let v = and();
    while (next('or')) v = [v, and()].some(Boolean);
    return v;
  };

  const v = or();
  if (at < tokens.length) throw new Error(`not a sum: ${source}`);
  return v;
}

/** What `run` would cost, in USD; null when the list does not say. */
export function estimateUsd(list: GenEstimate, run: EstimateRun): number | null {
  const reading = new Set<string>();
  const term = (t: EstimateTerm | undefined): Value => {
    if (t === undefined || typeof t === 'number') return t;
    if (typeof t === 'string') return evaluate(t, valueOf);
    const key = String(valueOf(t.by));
    return term(Object.hasOwn(t.table, key) ? t.table[key] : t.table['*']);
  };
  function valueOf(name: string): Value {
    if (name.startsWith('n.')) return run.files[name.slice(2)] ?? 0;
    // A value that is worked out from itself is nobody's.
    if (reading.has(name)) return undefined;
    reading.add(name);
    try {
      const said = name.startsWith('in.') ? run.seconds[name.slice(3)] : run.fields[name];
      if (typeof said === 'number' || typeof said === 'boolean' || (typeof said === 'string' && said !== '')) return said;
      return term(list.values?.[name]) ?? term(list.typical?.[name]);
    } finally {
      reading.delete(name);
    }
  }
  try {
    let total: number | null = null;
    for (const part of list.parts) {
      if (part.when !== undefined && term(part.when) !== true) continue;
      const [rate, quantity] = [num(term(part.rate)), num(term(part.quantity))];
      if (rate !== undefined && quantity !== undefined) total = (total ?? 0) + rate * Math.max(0, quantity);
    }
    return total;
  } catch {
    return null;
  }
}
