"""corpus.py TOOL OUT.tsv ROOT [options for resolve] -- FILES.. -- CLANG_ARGS : the erasure runs over a code base.
Functions of a header are taken from the first file that includes it. One that only a later file sees, because of an #ifdef,
is not run but reported. Exits 1 if a file does not compile."""
import subprocess, sys, os, time
tool, out, root = sys.argv[1:4]
rest = sys.argv[4:]
i = rest.index('--'); j = rest.index('--', i + 1)
options, files, args = rest[:i], rest[i + 1:j], rest[j + 1:]
if os.path.exists(out): os.remove(out)
done, functions, refused, start = set(), set(), 0, time.time()
log = open(out + '.log', 'w')
for f in files:
    f = os.path.abspath(f)
    a = args + (['-x', 'c++'] if f.endswith('.h') else []) + [f]
    l = subprocess.run([tool, 'list', root, '--', *a], capture_output=True, text=True)
    if l.returncode:
        err = [x for x in l.stderr.splitlines() if 'error' in x][:1]
        print('does not compile:', os.path.relpath(f, root), *err); log.write(f'refused\t{f}\t{err}\n'); refused += 1; continue
    seen = {x.split('\t')[0] for x in l.stdout.splitlines()}
    skip = done & seen
    here = {tuple(x.split('\t')[i] for i in (0, 1, 3)) for x in l.stdout.splitlines()}
    for x in sorted(here - functions):
        if x[0] in skip: print('not run, only seen by a later file:', *x); log.write('late\t' + '\t'.join(x) + '\n')
    functions |= here
    t = time.time()
    r = subprocess.run([tool, 'run', *options, '--out', out, '--skip-files', ','.join(skip) or 'none', root, '--', *a], capture_output=True, text=True)
    done |= seen
    log.write(f'ok\t{f}\t{r.returncode}\t{r.stderr[:200]}\n')
    print(f'{os.path.relpath(f, root)}: {time.time() - t:.0f} s', flush=True)
print(f'{len(files)} files, {time.time() - start:.0f} s')
sys.exit(refused > 0)
