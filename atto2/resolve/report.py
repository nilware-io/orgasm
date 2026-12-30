"""report.py OUT.tsv [RULES] : the tables of RESULTS.md. report.py OUT.tsv RULES bad [RUN]: every wrong answer, one per line."""
import sys, collections
rows = [l.rstrip('\n').split('\t') for l in open(sys.argv[1])]
rules = sys.argv[2] if len(sys.argv) > 2 else 'design'
H = [r for r in rows if r[0] == 'H' and r[2] == rules]
A = {(r[3], r[5], r[13]) + (r[7],): r for r in rows if r[0] == 'A'}
bad = ('wrong_overload', 'wrong_value', 'wrong_overload_value')
key = lambda r: (r[3], r[5], r[13], r[7])
auto = lambda r: A[key(r)][9] if key(r) in A else 'no'
if len(sys.argv) > 3:
    want = sys.argv[4] if len(sys.argv) > 4 else '1'
    pick = {'bad': lambda r: r[9] in bad + ('wrong_same',), 'open': lambda r: not (r[9].startswith('wrong') or r[9] == 'exact')}[sys.argv[3]]
    for r in H:
        if r[1] == want and pick(r): print('\t'.join([r[3].split('/')[-1], r[5], r[6], r[7], 'is ' + r[8], r[9], r[10], r[11], r[12], 'auto ' + auto(r)]))
    sys.exit()
pct = lambda a, b: f'{100 * a / b:5.1f}%' if b else '    - '
own_name = {r[1] for r in rows if r[0] == 'G' and r[-1] == 'recursive'}
def is_constructor(name):
    q = [x.split('<')[0] for x in name.split('::')]
    return len(q) > 1 and q[-1] == q[-2]
names = ['exact', 'several_with_truth', 'several', 'open', 'any_type', 'conflict', 'wrong_rejected', 'wrong_same', 'wrong_value', 'wrong_overload', 'wrong_overload_value']
short = ['exact', 'offered', 'other', 'open', 'any', 'confl', 'w.rej', 'w.same', 'w.val', 'w.ovl', 'w.both']
for run in '123':
    R = [r for r in H if r[1] == run]
    if not R: continue
    print(f'run {run}: {len(R)} holes, rules {rules}')
    print(f'  {"kind":16}{"n":>6}' + ''.join(f'{x:>8}' for x in short) + f'{"exact":>9}{"auto":>8}{"no-auto":>9}{"filled":>8}')
    kinds = ['local', 'param internal', 'param other', 'pin', 'literal', 'targ', 'type_targ', 'value_targ']
    for k in kinds + ['all', 'all but literals']:
        S = [r for r in R if (k == 'all' or k == 'all but literals' and r[5] != 'literal' or r[5] == k or k == r[5] + ' ' + r[6])]
        if not S: continue
        c = collections.Counter(r[9] for r in S); no = [r for r in S if auto(r) != 'exact']
        print(f'  {k:16}{len(S):6}' + ''.join(f'{c[x]:8}' for x in names) + f'{pct(c["exact"], len(S)):>9}{pct(len(S) - len(no), len(S)):>8}{len(no):9}{pct(sum(r[9] == "exact" for r in no), len(no)):>8}')
    ap = [r for r in R if r[9] == 'exact' or r[9].startswith('wrong')]; w = [r for r in ap if r[9] in bad]
    print(f'  applied {len(ap)}, of these compiling and changing an overload or a value: {len(w)} = {1000 * len(w) / max(1, len(ap)):.1f} in 1,000;'
          f' the same without literals {1000 * sum(r[5] != "literal" for r in w) / max(1, sum(r[5] != "literal" for r in ap)):.1f}')
    def part(name, S):
        ap = [r for r in S if r[9] == 'exact' or r[9].startswith('wrong')]; no = [r for r in S if auto(r) != 'exact']
        w = sum(r[9] in bad for r in ap); hit = sum(r[9] == 'exact' for r in no)
        print(f'  {name}: harmful {w} of {len(ap)} = {1000 * w / max(1, len(ap)):.1f} in 1,000; no-auto filled {hit} of {len(no)} = {pct(hit, len(no)).strip()}')
    if run == '1':
        part('without parameters of exported functions', [r for r in R if (r[5], r[6]) != ('param', 'other')])
        part('the same without literals', [r for r in R if (r[5], r[6]) != ('param', 'other') and r[5] != 'literal'])
    P = [r for r in R if (r[5], r[6]) == ('param', 'internal')]
    for name, S in (('without constructors', [r for r in P if not is_constructor(r[4])]), ('without functions that name themselves', [r for r in P if r[3] not in own_name])):
        if P: print(f'  internal parameters {name}: exact {sum(r[9] == "exact" for r in S)} of {len(S)} = {pct(sum(r[9] == "exact" for r in S), len(S)).strip()}')
    by = collections.Counter((r[11], 'bad' if r[9] in bad else 'exact' if r[9] == 'exact' else 'harmless') for r in ap if r[5] != 'literal')
    print('  by source (no literals): ' + '; '.join(f'{s}: {by[(s, "exact")]} exact, {by[(s, "harmless")]} harmless, {by[(s, "bad")]} bad' for s in sorted({x for x, _ in by})))
    aw = [r for r in R if auto(r) in bad and r[5] == 'local']
    print(f'  locals where auto compiles and changes something: {len(aw)}; of these exact here: {sum(r[9] == "exact" for r in aw)}, left open: {sum(not r[9].startswith("wrong") and r[9] != "exact" for r in aw)}')
    F = [r for r in rows if r[0] == 'F' and r[1] == run and r[2] == rules]
    ms = sorted(float(r[7]) for r in F)
    if ms: print(f'  time per {"hole" if run == "1" else "function"}: median {ms[len(ms) // 2]:.2f} ms, 90% {ms[int(len(ms) * .9)]:.2f}, worst {ms[-1]:.1f}; over 16 ms {sum(m > 16 for m in ms)} of {len(ms)}; sets with a different shuffle: {sum(r[11] != "0" for r in F)}; complete {sum(r[5] == r[6] for r in F)}')
fn = [r for r in rows if r[0] == 'G']; N = collections.Counter(r[3] for r in rows if r[0] == 'N')
print(f'functions probed {len(fn)}, not probed: {dict(N)}')
print('sites left out:', dict(sum((collections.Counter({r[2]: int(r[3])}) for r in rows if r[0] == 'E'), collections.Counter())), 'probe changes the program:', dict(collections.Counter(r[4] for r in rows if r[0] == 'X' and r[1] == '1' and r[2] == rules)))
print('crashed:', [r[2:] for r in rows if r[0] == 'C'][:12], sum(r[0] == 'C' for r in rows))
