"""strict.py OUT.tsv.. : the tables of STRICT.md. strict.py OUT.tsv.. bad VARIANT RUN: every harmful answer of a variant."""
import collections, sys
args = sys.argv[1:]
show = args[args.index('bad') + 1:] if 'bad' in args else None
files = args[:args.index('bad')] if show else args
rows = [l.rstrip('\n').split('\t') for f in files for l in open(f)]
bad = ('wrong_overload', 'wrong_value', 'wrong_overload_value')
H = [r for r in rows if r[0] == 'H']
key = lambda r: (r[3], r[5], r[13], r[7])
auto = {key(r): r[9] for r in rows if r[0] == 'A'}
variants = [v for v in ('tuned', 'repaired', 'trusting', 'bare', 'target', 'source', 'linked', 'known', 'forgotten', 'forgotten10', 'nocheck') if any(r[2] == v for r in H)]
applied = lambda r: r[9] == 'exact' or r[9].startswith('wrong')
pct = lambda a, b: f'{100 * a / b:.1f}%' if b else '-'
exact = lambda S: sum(r[9] == 'exact' for r in S)
if show:
    for r in H:
        if r[2] == show[0] and r[1] == show[1] and r[9] in bad: print('\t'.join([r[3].split('/')[-1], r[5], r[7], 'is ' + r[8], r[9], r[10], r[11], r[16], r[17]]))
    sys.exit()
def harm(S):
    ap = [r for r in S if applied(r)]; w = sum(r[9] in bad for r in ap)
    return f'{1000 * w / max(1, len(ap)):.1f} ({w}/{len(ap)})'
def beyond(S):
    no = [r for r in S if auto.get(key(r)) != 'exact']
    return f'{pct(exact(no), len(no))} ({exact(no)}/{len(no)})'
def table(title, line):
    print(f'\n{title}\n| | ' + ' | '.join(variants) + ' |\n|---|' + '--:|' * len(variants))
    for name, f in line: print(f'| {name} | ' + ' | '.join(f(v) for v in variants) + ' |')
def sel(v, run, test=lambda r: True): return [r for r in H if r[2] == v and r[1] == run and test(r)]
internal = lambda r: (r[5], r[6]) != ('param', 'other')
words = lambda r: r[5] != 'literal'
def differ(v): return f"{sum(r[11] != '0' for r in rows if r[0] == 'F' and r[2] == v)}/{sum(r[0] == 'F' and r[2] == v for r in rows)}"
def median(v, run):
    ms = sorted(float(r[7]) for r in rows if r[0] == 'F' and r[1] == run and r[2] == v)
    return f'{ms[len(ms) // 2]:.2f} ({sum(m > 16 for m in ms)} over 16)' if ms else '-'
has = {r[1] for r in H}
lines = [('sets with a different order', differ)]
if '1' in has:
    lines += [('harmful in 1,000, run 1', lambda v: harm(sel(v, '1'))), ('  without exported parameters', lambda v: harm(sel(v, '1', internal))),
              ('  and without literals', lambda v: harm(sel(v, '1', lambda r: internal(r) and words(r)))),
              ('beyond auto filled, run 1', lambda v: beyond(sel(v, '1'))), ('  without exported parameters', lambda v: beyond(sel(v, '1', internal))),
              ('  and without literals', lambda v: beyond(sel(v, '1', lambda r: internal(r) and words(r))))]
if '2' in has: lines += [('harmful, run 2', lambda v: harm(sel(v, '2'))), ('locals exact, run 2', lambda v: pct(exact(sel(v, '2')), len(sel(v, '2')))), ('  locals beyond auto', lambda v: beyond(sel(v, '2'))), ('median ms, run 2', lambda v: median(v, '2'))]
if '3' in has:
    P = lambda v: sel(v, '3', lambda r: r[5] == 'param')
    lines += [('harmful, run 3', lambda v: harm(sel(v, '3'))), ('  without literals', lambda v: harm(sel(v, '3', words))), ('parameters exact, run 3', lambda v: f'{pct(exact(P(v)), len(P(v)))} ({exact(P(v))}/{len(P(v))})'),
              ('beyond auto filled, run 3', lambda v: beyond(sel(v, '3'))), ('  without literals', lambda v: beyond(sel(v, '3', words))), ('median ms, run 3', lambda v: median(v, '3'))]
table('Stop criteria', lines)
for run, what in (('1', 'one hole at a time'), ('3', 'everything at once')):
    if run in has:
        kinds = [('local', lambda r: r[5] == 'local'), ('parameter, internal', lambda r: (r[5], r[6]) == ('param', 'internal')), ('parameter, exported', lambda r: (r[5], r[6]) == ('param', 'other')), ('grab', lambda r: r[5] == 'pin'),
                 ('literal', lambda r: r[5] == 'literal'), ('template argument of a call', lambda r: r[5] == 'targ'), ('of a type', lambda r: r[5] == 'type_targ')]
        table(f'Exact by kind, run {run}, {what}', [(f'{n} ({len(sel(variants[0], run, t))})', lambda v, t=t: pct(exact(sel(v, run, t)), len(sel(v, run, t)))) for n, t in kinds if sel(variants[0], run, t)])
names = {'4': 'locals, grabs and number types at once', '5': 'locals and grabs at once, plain numbers'}
for run in '45':
    if run not in has: continue
    def share(kind, test): return lambda v: (lambda S: f'{pct(sum(test(r) for r in S), len(S))} ({sum(test(r) for r in S)})')(sel(v, run, kind))
    out = []
    for n, k in (('local', lambda r: r[5] == 'local'), ('grab', lambda r: r[5] == 'pin'), ('literal', lambda r: r[5] == 'literal')):
        if not sel(variants[0], run, k): continue
        out += [(f'{n}: exact', share(k, lambda r: r[9] == 'exact')), (f'{n}: open, right one offered', share(k, lambda r: r[9] == 'several_with_truth')),
                (f'{n}: open otherwise', share(k, lambda r: not applied(r) and r[9] != 'several_with_truth')), (f'{n}: wrong, harmless', share(k, lambda r: r[9] in ('wrong_same', 'wrong_rejected'))), (f'{n}: wrong, harmful', share(k, lambda r: r[9] in bad))]
    def whole(v):
        g = collections.defaultdict(list)
        for r in sel(v, run): g[r[3]].append(r[9] == 'exact')
        return f'{pct(sum(all(x) for x in g.values()), len(g))} ({sum(all(x) for x in g.values())}/{len(g)})'
    table(f'Drawn by hand, run {run}: {names[run]}', out + [('locals and grabs beyond auto', lambda v: beyond(sel(v, run, words))), ('functions filled completely', whole)])
if 'bare' in variants:
    print('\nWhy the rest is open, bare, without literals and exported parameters')
    for run in sorted(has):
        S = [r for r in sel('bare', run, lambda r: internal(r) and words(r)) if not applied(r)]
        print(f'  run {run}: {len(S)}:', dict(collections.Counter(r[14] for r in S).most_common()))
    print('\nHarmful answers and the strict check: would the wrong program have the same markers?')
    for v in variants: print(f'  {v}:', {run: dict(collections.Counter(r[16] for r in sel(v, run) if r[9] in bad)) for run in sorted(has)})
for v in ('target', 'source'):
    if v in variants and '1' in has:
        told = {key(r) for r in sel(v, '1') if r[15] == 'named'}
        for name, S in (('told', [r for r in sel(v, '1') if key(r) in told]), ('not told', [r for r in sel(v, '1') if key(r) not in told])):
            base = {key(r): r for r in sel('bare', '1')}
            print(f'  {v}, {name}: {len(S)} holes, exact {pct(exact(S), len(S))}, the same holes in bare {pct(sum(base[key(r)][9] == "exact" for r in S if key(r) in base), len(S))}')
ref = {(r[1],) + key(r): r[9:11] for r in H if r[2] == 'bare'}
old = {(r[1],) + key(r): r[9:11] for r in H if r[2] == 'repaired'}
for v, base, name in (('linked', ref, 'bare'), ('known', old, 'repaired'), ('nocheck', ref, 'bare')):
    if v in variants and base: print(f'  {v} differs from {name} in', sum((r[1],) + key(r) in base and base[(r[1],) + key(r)] != r[9:11] for r in H if r[2] == v), 'of', sum(r[2] == v for r in H), 'answers')
K = [r for r in rows if r[0] == 'K']
for run in '67':
    S = [r for r in K if r[1] == run]
    if not S: continue
    print(f'\nOne marker forgotten, run {run} ({names[str(int(run) - 2)]}): {len(S)} mistakes')
    groups = [('both types known', lambda r: r[6] == 'known'), ('a hole next to it', lambda r: r[6] != 'known' and r[7] != '-'), ('depends on a hole elsewhere', lambda r: r[6] != 'known' and r[7] == '-')]
    print('| | ' + ' | '.join(n for n, _ in groups) + ' | all |\n|---|--:|--:|--:|--:|')
    outcome = [('reported at the place', lambda r: r[8] == 'at the place'), ('reported at the variable', lambda r: r[8] == 'at the variable'), ('reported somewhere else', lambda r: r[8] == 'elsewhere'),
               ('silent, a wrong type filled, harmful', lambda r: r[8] == 'no report' and r[9] == 'harmful'), ('silent, a wrong type filled, same program', lambda r: r[8] == 'no report' and r[9] == 'harmless'),
               ('silent, no wrong type', lambda r: r[8] == 'no report' and r[9] == 'none wrong')]
    for n, t in [('mistakes', lambda r: True)] + outcome:
        cells = []
        for _, g in groups + [('', lambda r: True)]:
            G = [r for r in S if g(r)]; cells.append(str(len(G)) if n == 'mistakes' else f'{sum(t(r) for r in G)} ({pct(sum(t(r) for r in G), len(G))})')
        print(f'| {n} | ' + ' | '.join(cells) + ' |')
    print('  reported, and still a wrong type:', sum(r[8] != 'no report' and r[9] != 'none wrong' for r in S), 'of these harmful', sum(r[8] != 'no report' and r[9] == 'harmful' for r in S))
print('\nfunctions', len({r[1] for r in rows if r[0] == 'G'}), 'crashed', sum(r[0] == 'C' for r in rows), 'order rows', sum(r[0] == 'D' for r in rows))
