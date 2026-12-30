"""policy.py OUT.tsv.. : run 1 again, if only some of the answers were applied and the rest offered. One hole at a time, so no answer
depends on another and the rows can be filtered. Also what `auto` alone would do to the locals."""
import sys, collections
rows = [l.rstrip('\n').split('\t') for f in sys.argv[1:] for l in open(f)]
bad = ('wrong_overload', 'wrong_value', 'wrong_overload_value')
number = {'bool', 'char', 'signed char', 'unsigned char', 'short', 'unsigned short', 'int', 'unsigned int', 'long', 'unsigned long', 'long long',
          'unsigned long long', 'float', 'double', 'long double', 'wchar_t', 'char8_t', 'char16_t', 'char32_t'}
strong = {'initialiser', 'initialiser over uses', 'use', 'constant'}
init = {'initialiser', 'initialiser over uses', 'constant'}
policies = [('everything', lambda r: True), ('initialisers and uses', lambda r: r[11] in strong),
            ('the same, no number type from a use', lambda r: r[11] in init or r[11] == 'use' and r[10] not in number),
            ('initialisers only', lambda r: r[11] in init)]
auto = {(r[3], r[5], r[13], r[7]): r[9] for r in rows if r[0] == 'A'}
for rules, exported in (('design', True), ('tuned', True), ('tuned', False)):
    H = [r for r in rows if r[0] == 'H' and r[1] == '1' and r[2] == rules and r[5] != 'literal' and (exported or (r[5], r[6]) != ('param', 'other'))]
    if not H: continue
    no = [r for r in H if auto.get((r[3], r[5], r[13], r[7])) != 'exact']
    print(f'{rules}: {len(H)} holes without literals{"" if exported else " and parameters of exported functions"}, {len(no)} that auto cannot fill')
    for name, keep in policies:
        ap = [r for r in H if (r[9] == 'exact' or r[9].startswith('wrong')) and keep(r)]
        w = sum(r[9] in bad for r in ap)
        ex = sum(r[9] == 'exact' for r in ap)
        print(f'  {name:38} applied {len(ap):5}  exact {ex:5}  harmful {w:4} = {1000 * w / max(1, len(ap)):6.1f} in 1,000  filled of no-auto {100 * sum(r[9] == "exact" and keep(r) for r in no) / len(no):5.1f}%')
A = collections.Counter(r[9] for r in rows if r[0] == 'A' and r[5] == 'local')
ok = A['exact'] + A['wrong_same'] + sum(A[b] for b in bad)
print(f'auto on locals: {dict(A)}; harmful {sum(A[b] for b in bad)} of {ok} that compile = {1000 * sum(A[b] for b in bad) / max(1, ok):.1f} in 1,000')
