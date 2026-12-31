/**
 * Numbers of atto: the exact ones in the text, and the ones of a finished type.
 *
 * Exact numbers
 * -------------
 * A number in the text is a fraction of two whole numbers and has no type yet. `point` says that a
 * part of it was written with a point or an exponent, or came from `/`; such a number never becomes a whole type.
 * `divided` says that there was a `/`, for the text of an error.
 * Both halves are limited to 4096 bits.
 *
 * Rounding
 * --------
 * `toFraction` rounds an exact number once, to nearest, ties to even. It is written with whole
 * numbers only, so that no step is rounded by the machine first. Everything that turns something
 * into an f32 goes through it, except arithmetic on two f32: there the result of one f64 operation
 * rounded to f32 is the correct f32 result for + - * /.
 *
 * Text of a fraction
 * ------------------
 * `showFraction` gives the fewest digits that read back as the same value of the same type, laid
 * out as JavaScript does it. The generated C++ has the same function in rt/atto.h.
 *
 * language.md 3, 11.3, 11.5.
 */

export interface Exact { n: bigint; d: bigint; point: boolean; divided?: boolean }

/** The operators that take two numbers of one type and give that type. */
export const ARITH = ['+', '-', '*', '/', 'div', '%'];

export const WHOLE = ['s8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64'];
export const FRACTION = ['f32', 'f64'];
export const isWhole = (t: string) => WHOLE.includes(t);
export const isFraction = (t: string) => FRACTION.includes(t);
export const isNumber = (t: string) => isWhole(t) || isFraction(t);
export const bits = (t: string) => Number(t.slice(1));

const LIMIT = 1n << 4096n;
const abs = (x: bigint) => x < 0n ? -x : x;

function gcd(a: bigint, b: bigint): bigint {
  while (b) [a, b] = [b, a % b];
  return a;
}

function exact(n: bigint, d: bigint, point: boolean): Exact | 'large' {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(abs(n), d) || 1n;
  n /= g;
  d /= g;
  return abs(n) >= LIMIT || d >= LIMIT ? 'large' : { n, d, point };
}

export function readNumber(text: string): Exact | 'large' {
  if (/^0[xX]/.test(text)) return exact(BigInt(text), 1n, false);
  const [, whole, part = '', power = '0'] = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)!;
  const e = Number(power) - part.length;
  if (Math.abs(e) > 2000 || whole.length + part.length > 1300) return 'large';
  const n = BigInt(whole + part), point = /[.eE]/.test(text);
  return e >= 0 ? exact(n * 10n ** BigInt(e), 1n, point) : exact(n, 10n ** BigInt(-e), point);
}

export function compute(op: string, a: Exact, b: Exact): Exact | 'large' | 'zero' | 'whole' {
  const x = operate(op, a, b);
  return typeof x === 'string' || !(op === '/' || a.divided || b.divided) ? x : { ...x, divided: true };
}

function operate(op: string, a: Exact, b: Exact): Exact | 'large' | 'zero' | 'whole' {
  const point = a.point || b.point;
  switch (op) {
    case '+': return exact(a.n * b.d + b.n * a.d, a.d * b.d, point);
    case '-': return exact(a.n * b.d - b.n * a.d, a.d * b.d, point);
    case '*': return exact(a.n * b.n, a.d * b.d, point);
    case '/': return b.n === 0n ? 'zero' : exact(a.n * b.d, a.d * b.n, true);
    default:
      if (a.d !== 1n || b.d !== 1n || point) return 'whole';
      return b.n === 0n ? 'zero' : exact(op === '%' ? a.n % b.n : a.n / b.n, 1n, false);
  }
}

export function range(t: string): [bigint, bigint] {
  const b = BigInt(bits(t));
  return t[0] === 'u' ? [0n, (1n << b) - 1n] : [-(1n << (b - 1n)), (1n << (b - 1n)) - 1n];
}

/** Whether `to` can lose something of a value: a whole number that does not fit, or digits of a fraction. */
export function loses(from: string, to: string): boolean {
  if (from === to) return false;
  if (isFraction(from)) return !(from === 'f32' && to === 'f64');
  const [low, high] = range(from), most = -low > high ? -low : high;
  if (isFraction(to)) return most >= 1n << (to === 'f32' ? 24n : 53n) && bits(from) > (to === 'f32' ? 24 : 53);
  const [least, top] = range(to);
  return low < least || high > top;
}

const length = (x: bigint) => x.toString(2).length;

/** Nearest value of f32 or f64, ties to even; Infinity if it is too large. */
export function toFraction(x: { n: bigint; d: bigint }, t: string): number {
  if (x.n === 0n) return 0;
  const [p, low, high] = t === 'f32' ? [24, -149, 128] : [53, -1074, 1024];
  const n = abs(x.n), sign = x.n < 0n ? -1 : 1;
  let e = length(n) - length(x.d) - p;
  const cut = (e: number): [bigint, bigint] =>
    e >= 0 ? [n, x.d << BigInt(e)] : [n << BigInt(-e), x.d];
  let [a, b] = cut(e);
  if (a / b >= 1n << BigInt(p)) e++;
  if (a / b < 1n << BigInt(p - 1)) e--;
  if (e < low) e = low;
  [a, b] = cut(e);
  let q = a / b;
  const twice = (a % b) * 2n;
  if (twice > b || (twice === b && q & 1n)) q++;
  if (length(q) + e > high) return sign * Infinity;
  return sign * Number(q) * 2 ** e;
}

export function fits(x: Exact, t: string): boolean {
  if (isWhole(t)) {
    const [low, high] = range(t);
    return !x.point && x.d === 1n && x.n >= low && x.n <= high;
  }
  if (!isFraction(t)) return false;
  const near = toFraction(x, t);
  if (!Number.isFinite(near)) return false;
  return x.point || x.d !== 1n || BigInt(near) === x.n;
}

export function showExact(x: Exact): string {
  if (x.d === 1n) return `${x.n}${x.point ? '.0' : ''}`;
  let d = x.d;
  while (d % 10n === 0n) d /= 10n;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  if (d !== 1n || length(x.d) > 60) return `${x.n}/${x.d}`;
  let places = 0;
  while (10n ** BigInt(places) % x.d) places++;
  const digits = (abs(x.n) * 10n ** BigInt(places) / x.d).toString().padStart(places + 1, '0');
  return `${x.n < 0n ? '-' : ''}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export function exactOf(x: number): { n: bigint; d: bigint } {
  let e = 0;
  while (!Number.isInteger(x)) {
    x *= 2;
    e++;
  }
  return { n: BigInt(x), d: 1n << BigInt(e) };
}

function decimal(digits: string, power: number): { n: bigint; d: bigint } {
  const e = power - digits.length + 1, n = BigInt(digits);
  return e >= 0 ? { n: n * 10n ** BigInt(e), d: 1n } : { n, d: 10n ** BigInt(-e) };
}

/** Fewest digits that read back as `x`, and the power of ten of the first one. */
export function shortest(x: number, t: string): [string, number] {
  if (t === 'f64') {
    const [m, e] = x.toExponential().split('e');
    return [m.replace('.', ''), Number(e)];
  }
  const want = exactOf(x);
  for (let k = 0; k < 9; k++) {
    const [m, e] = x.toExponential(k).split('e');
    const middle = BigInt(m.replace('.', ''));
    let best: [string, number] | null = null, gap: { n: bigint; d: bigint } | null = null;
    for (const near of [middle, middle - 1n, middle + 1n]) {
      const text = near.toString();
      if (text.length !== k + 1) continue;
      const v = decimal(text, Number(e));
      if (toFraction(v, 'f32') !== x) continue;
      const off = { n: abs(v.n * want.d - want.n * v.d), d: v.d * want.d };
      const less = gap ? off.n * gap.d - gap.n * off.d : -1n;
      if (less < 0n || less === 0n && !(near & 1n)) [best, gap] = [[text, Number(e)], off];
    }
    if (best) return best;
  }
  throw new Error('f32 has no short text');
}

export function showFraction(x: number, t: string): string {
  if (Number.isNaN(x)) return 'nan';
  const sign = x < 0 || Object.is(x, -0) ? '-' : '';
  x = Math.abs(x);
  if (x === Infinity) return sign + 'inf';
  if (x === 0) return sign + '0';
  const [digits, e] = shortest(x, t), k = digits.length;
  if (e >= 0 && e < 21) return sign + (k <= e + 1 ? digits.padEnd(e + 1, '0') : `${digits.slice(0, e + 1)}.${digits.slice(e + 1)}`);
  if (e < 0 && e >= -6) return `${sign}0.${'0'.repeat(-e - 1)}${digits}`;
  return `${sign}${digits[0]}${k > 1 ? '.' + digits.slice(1) : ''}e${e < 0 ? '-' : '+'}${Math.abs(e)}`;
}
