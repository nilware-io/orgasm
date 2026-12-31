/**
 * Printing and converting fractions: random bit patterns and the edges, interpreter against
 * rt/atto.h. Random programs meet few of these values.
 *
 *   node tests/fractions.ts <count> <folder>      needs CLANG or clang++, and GXX or g++
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { convert, show } from '../src/run.ts';
import { Random } from '../src/solve.ts';

const count = Number(process.argv[2] ?? 20000), dir = process.argv[3] ?? 'out', r = new Random(1);
const WHOLES = ['s8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64'], view = new DataView(new ArrayBuffer(8));
const word = () => Math.floor(r.next() * 2 ** 32);
const inputs: string[] = [], expected: string[] = [];

function add(high: number, low: number): void {
  inputs.push(`${high} ${low}`);
  view.setUint32(0, high);
  view.setUint32(4, low);
  const single = view.getFloat32(0), double = view.getFloat64(0), whole = view.getBigUint64(0);
  expected.push(show(single, 'f32'), show(double, 'f64'), show(convert(double, 'f64', 'f32'), 'f32'));
  for (const t of WHOLES) expected.push(show(convert(single, 'f32', t), t), show(convert(double, 'f64', t), t));
  for (const t of ['s64', 'u64']) for (const f of ['f32', 'f64']) expected.push(show(convert(convert(whole, 'u64', t), t, f), f));
}

for (let e = 0; e < 2048; e++) for (const low of [0, 1, 0xffffffff]) add((e << 20 | (low === 1 ? 0 : low & 0xfffff)) >>> 0, low);
for (let e = 0; e < 256; e++) for (const m of [0, 1, 2, 0x7fffff, 0x400000]) add((e << 23 | m) >>> 0, 0);
for (let b = 0; b < 64; b++) for (const d of [-1n, 0n, 1n]) {
  view.setFloat64(0, Number((1n << BigInt(b)) + d));
  add(view.getUint32(0), view.getUint32(4));
  view.setFloat32(0, Number((1n << BigInt(b)) + d));
  add(view.getUint32(0), 0);
}
for (let i = 0; i < count; i++) {
  add(word(), word());
  view.setFloat64(0, (r.next() - 0.5) * 2 ** r.int(70));
  add(view.getUint32(0), view.getUint32(4));
  view.setFloat32(0, (r.next() - 0.5) * 2 ** r.int(70));
  add(view.getUint32(0), word());
}

mkdirSync(dir, { recursive: true });
const convertLines = ['int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t']
  .map(t => `        atto::print(atto::to_int<std::${t}>(f));\n        atto::print(atto::to_int<std::${t}>(d));`).join('\n');
writeFileSync(join(dir, 'fractions.cpp'), `#include "atto.h"
#include <bit>
int main() {
    unsigned long high = 0, low = 0;
    while (std::scanf("%lu %lu", &high, &low) == 2) {
        const std::uint64_t w = std::uint64_t{high} << 32 | std::uint64_t{low};
        const float f = std::bit_cast<float>(static_cast<std::uint32_t>(high));
        const double d = std::bit_cast<double>(w);
        atto::print(f);
        atto::print(d);
        atto::print(static_cast<float>(d));
${convertLines}
        atto::print(static_cast<float>(static_cast<std::int64_t>(w)));
        atto::print(static_cast<double>(static_cast<std::int64_t>(w)));
        atto::print(static_cast<float>(w));
        atto::print(static_cast<double>(w));
    }
}
`);
const want = expected.join('\n') + '\n';
for (const tool of [process.env.CLANG ?? 'clang++', process.env.GXX ?? 'g++']) {
  const exe = join(dir, 'fractions');
  const made = spawnSync(tool, ['-std=c++20', '-O2', '-ffp-contract=off', '-I', fileURLToPath(new URL('../rt', import.meta.url)), join(dir, 'fractions.cpp'), '-o', exe], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(made.stderr);
  const got = spawnSync(exe, [], { input: inputs.join('\n'), encoding: 'utf8', maxBuffer: 1 << 30 }).stdout;
  const x = got.split('\n'), y = want.split('\n'), at = x.findIndex((l, i) => l !== y[i]);
  console.log(`${tool.split('/').pop()}: ${inputs.length} values, ${expected.length} lines, ${got === want ? 'same' : `${x.filter((l, i) => l !== y[i]).length} differ, first ${x[at]} for ${y[at]}, value ${inputs[Math.floor(at / 23)]}, line ${at % 23}`}`);
  if (got !== want) process.exitCode = 1;
}
