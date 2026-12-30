#!/usr/bin/env python3
"""Compiles source files and the C++ generated from their kernels, and compares the object files byte for byte.

    compare_objects.py --atto ATTO --compiler CXX [--sample 30] [--seed 1] RESULT.json...

RESULT.json comes from corpus.py --result: it holds the files that keep the laws, with their flags. Both versions are
compiled under the same file name, so __FILE__ is equal. Line numbers are not: the generated file has another layout.
If the objects differ, both are compiled again with __LINE__ constant, then with __builtin_LINE() constant too, and
the outcomes are counted apart.
"""
import argparse, collections, concurrent.futures, json, os, random, subprocess, sys, tempfile

SOURCES = ('.cpp', '.cc', '.cxx')
SAME_LINE = ['-D__LINE__=1', '-Wno-builtin-macro-redefined']
# assert of newer C libraries takes the line from here. Nothing reaches std::source_location in g++, nor the positions of
# lambdas that Clang writes into __PRETTY_FUNCTION__: those files are reported as different and need a look.
SAME_BUILTIN_LINE = ['-D__builtin_LINE()=1']


def absolute(flags, base):
    result = []
    for flag in flags:
        prefix = '-I' if flag.startswith('-I') else ''
        path = os.path.join(base, flag[len(prefix):])
        result.append(prefix + path if flag != prefix and os.path.exists(path) else flag)
    return result


def compile_in(folder, compiler, job, text, extra):
    name = os.path.basename(job['file'])
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, name), 'w', newline='', errors='surrogateescape') as out:
        out.write(text)
    flags = absolute(job['flags'], job['cwd'])
    command = [compiler, *flags, '-iquote', os.path.dirname(job['file']), '-O2', '-g0', '-w', '-frandom-seed=atto',
               *extra, '-c', name, '-o', 'out.o']
    done = subprocess.run(command, cwd=folder, capture_output=True, text=True, errors='replace')
    if done.returncode:
        lines = [x for x in done.stderr.splitlines() if 'error' in x]
        return None, (lines or [f'exit {done.returncode}'])[0]
    return open(os.path.join(folder, 'out.o'), 'rb').read(), ''


def compare(options, job, folder):
    source = open(job['file'], newline='', errors='surrogateescape').read()
    generated = os.path.join(folder, 'generated.txt')
    os.makedirs(folder)
    done = subprocess.run([options.atto, 'check-laws', job['file'], '--gen', generated, '--', *job['flags']],
                          cwd=job['cwd'], capture_output=True, text=True)
    if done.returncode:
        return 'a law fails', done.stdout[:300], 0
    generated = open(generated, newline='', errors='surrogateescape').read()
    for extra, outcome in ([], 'same bytes'), (SAME_LINE, 'same bytes once __LINE__ is constant'), \
                          (SAME_LINE + SAME_BUILTIN_LINE, 'same bytes once __builtin_LINE() is constant too'):
        before, error = compile_in(os.path.join(folder, 'a'), options.compiler, job, source, extra)
        if before is None:
            return 'not comparable: the source needs its line numbers' if extra else 'the source does not compile', error, 0
        after, error = compile_in(os.path.join(folder, 'b'), options.compiler, job, generated, extra)
        if after is None:
            return 'ONLY THE GENERATED FILE FAILS', error, 0
        if before == after:
            return outcome, '', len(before)
    return 'DIFFERENT', f'{len(before)} and {len(after)} bytes', len(before)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--atto', required=True)
    parser.add_argument('--compiler', required=True)
    parser.add_argument('--sample', type=int, default=30, help='files from each result; 0 for all')
    parser.add_argument('--seed', type=int, default=1)
    parser.add_argument('--jobs', type=int, default=8)
    parser.add_argument('--result', help='write every outcome as JSON')
    parser.add_argument('results', nargs='+')
    options = parser.parse_args()
    options.atto = os.path.abspath(options.atto)
    failed = False
    report = {}
    for path in options.results:
        files = json.load(open(path))['files']
        jobs = [r for r in files if r['verdict'] == 'held' and r['file'].endswith(SOURCES)]
        if options.sample and len(jobs) > options.sample:
            jobs = random.Random(options.seed).sample(jobs, options.sample)
        with tempfile.TemporaryDirectory() as folder, concurrent.futures.ThreadPoolExecutor(options.jobs) as pool:
            outcomes = list(pool.map(lambda x: compare(options, x[1], os.path.join(folder, str(x[0]))), enumerate(jobs)))
        name = os.path.basename(path)[:-5]
        count = collections.Counter(o[0] for o in outcomes)
        size = sum(o[2] for o in outcomes)
        print(f'{name}: {len(jobs)} files; ' + '; '.join(f'{k} {n}' for k, n in count.most_common()) + f'; {size} bytes compared')
        for job, (outcome, detail, _) in zip(jobs, outcomes):
            if outcome[0].isupper() or outcome == 'a law fails':
                failed = True
                print(f'  {outcome}: {job["file"]}: {detail}')
        report[name] = [{'file': j['file'], 'outcome': o[0], 'detail': o[1]} for j, o in zip(jobs, outcomes)]
    if options.result:
        json.dump(report, open(options.result, 'w'), indent=1)
    sys.exit(failed)


if __name__ == '__main__':
    main()
