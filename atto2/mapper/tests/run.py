#!/usr/bin/env python3
"""Tests of the mapper: run.py --atto ATTO [features vectors regressions modules random damage comments]"""
import argparse, collections, concurrent.futures, os, random, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import random_kernel

KERNEL_MD = os.path.join(HERE, '..', '..', 'docs', 'kernel.md')
FLAGS = {'19_modules.cpp': ['-xc++-module']}
# Files that are tried a second time: more flags, and the wanted exit code.
VARIANTS = {'template_keyword.refused.cpp': (['-DREAL'], 0), 'second_reader_2.cpp': (['-DMOVE'], 2)}
KERNELS_REFUSED = {
    '~ with two statements': 'fn void f(int a)\n  if~ (a)\n    do a++\n    do a--\n',
    '~ without a statement': 'fn void f(int a)\n  if~ (a)\n',
    'else of the inner if': 'fn void f(int a)\n  if~ (a)\n    if~ (a)\n      do a++\n  else~\n    do a--\n',
    'declaration written as do': 'type struct T\n  decl T()\n  decl T(int)\nfn void f()\n  let int x = 1\n  block\n    do T(x)\n',
    'two statements in one text': 'decl void g(int)\nfn void f(int a)\n  do g(a); g(a)\n',
    'catch after do': 'fn void f(int a)\n  do a++\n  catch (...)\n',
    'note< as the first line': 'note< // a\nvar int x\n',
    'note< after a line comment': 'var int x\nnote< // a\nnote< // b\n',
    'marker without lam': 'fn void f()\n  let auto g = [] {...}\n',
    'lam without marker': 'fn void f()\n  let auto g = 1\n    lam\n      do f()\n',
    'child under a leaf': 'fn void f()\n  do f()\n    do f()\n',
    'depth jumps': 'fn void f()\n    do f()\n',
    'unknown kind': 'function void f()\n',
    'flag of another kind': 'fn~ void f()\n',
    'id twice': 'var@abcd int x\nvar@abcd int y\n',
    'surface dollar': 'fn void f()\n  let $_ a = 1\n',
    'text on break': 'fn void f()\n  while (true)\n    break 1\n',
    'val outside an enum': 'type struct S\n  val a\n',
}


class Tester:
    def __init__(self, atto, clang, folder, jobs, record=False):
        self.atto, self.clang, self.folder, self.jobs, self.record = atto, clang, folder, jobs, record

    def run(self, *words, cwd=None):
        done = subprocess.run([self.atto, *words], capture_output=True, text=True, errors='surrogateescape', cwd=cwd)
        return done.returncode, done.stdout, done.stderr

    def write(self, name, text):
        path = os.path.join(self.folder, name)
        with open(path, 'w', newline='', errors='surrogateescape') as out:
            out.write(text)
        return path

    def map(self, function, items):
        with concurrent.futures.ThreadPoolExecutor(self.jobs) as pool:
            return list(pool.map(function, items))


def law_files(t, folder):
    """Both laws, and the lines are those in expected/; `fmt` must not change an imported kernel; a file named
    *.refused.cpp must be refused by Clang."""
    jobs = []
    for name in sorted(os.listdir(folder)):
        if name.endswith('.cpp'):
            flags = ['-std=gnu++2b'] + FLAGS.get(name, [])
            jobs.append((name, flags, 2 if '.refused.' in name else 0))
            if name in VARIANTS:
                jobs.append((name, flags + VARIANTS[name][0], VARIANTS[name][1]))

    def one(job):
        name, flags, wanted = job
        path = os.path.join(folder, name)
        code, out, err = t.run('import', path, '--unit', name, '--', *flags)
        if code != wanted:
            return f'{name}: exit {code}, wanted {wanted}: {err.strip()}'
        if wanted:
            return None if out == '' else f'{name}: refused, but a kernel was written'
        kernel = t.write(f'{len(flags)}_{name}.kernel', out)
        if t.run('fmt', kernel)[1] != out:
            return f'{name}: fmt changes an imported kernel'
        if flags != ['-std=gnu++2b'] + FLAGS.get(name, []):
            return None
        expected = os.path.join(HERE, 'expected', os.path.basename(folder), name + '.kernel')
        if t.record:
            os.makedirs(os.path.dirname(expected), exist_ok=True)
            open(expected, 'w', errors='surrogateescape', newline='').write(out)
        if not os.path.exists(expected):
            return f'{name}: no recorded kernel; see --record'
        if open(expected, errors='surrogateescape', newline='').read() != out:
            return f'{name}: the kernel is not the recorded one'
    return len(jobs), [r for r in t.map(one, jobs) if r]


def features(t):
    return law_files(t, os.path.join(HERE, 'features'))


def regressions(t):
    return law_files(t, os.path.join(HERE, 'regressions'))


def modules(t):
    """Module files need compiled interfaces, so this suite needs the clang++ of the same LLVM."""
    folder = os.path.join(HERE, 'modules')
    if not t.clang:
        print('  no --clang given')
        return 0, []
    flags = ['-std=c++20', '-w', f'-fprebuilt-module-path={t.folder}']
    header = os.path.join(t.folder, 'cstddef.pcm')
    header_flags = ['-Wno-experimental-header-units', f'-fmodule-file={header}']
    builds = [(['-xc++-system-header', 'cstddef'], header)]
    for source, module in ('part.cppm', 'shapes-part'), ('shapes.cppm', 'shapes'), ('detail.cppm', 'parts-detail'), \
                          ('parts.cppm', 'parts'):
        builds.append((['-xc++-module', os.path.join(folder, source)], os.path.join(t.folder, module + '.pcm')))
    for source, output in builds:
        done = subprocess.run([t.clang, *flags, '--precompile', *source, '-o', output], capture_output=True, text=True)
        if done.returncode:
            return 1, [f'{source[1]}: cannot be compiled: {done.stderr}']
    failures = []
    names = sorted(os.listdir(folder))
    for name in names:
        extra = ['-xc++-module'] if name.endswith('.cppm') else header_flags if name == 'use.cpp' else []
        code, out, err = t.run('import', os.path.join(folder, name), '--unit', name, '--', *flags, *extra)
        if code:
            failures.append(f'{name}: exit {code}: {err}')
        elif re.search(r'^ *raw ', out, re.M):
            failures.append(f'{name}: has a raw line:\n{out}')
    return len(names), failures


def indent(text, levels):
    return ''.join('  ' * levels + line + '\n' for line in text.splitlines())


def vectors(t):
    """The table of kernel.md, section 15, and the kernels that must be refused or reported."""
    text = open(KERNEL_MD).read()
    text = text[text.index('## 15.'):]
    failures, n = [], 0
    for row in re.finditer(r'^\| (`.*?`.*?) \| (`.*`) \|$', text, re.M):
        n += 1
        cpp = re.match(r'`(.*?)`', row[1])[1]
        kernel = ''
        for part in row[2].split(' / '):
            level, words = re.match(r'(>*) ?`(.*)`', part).groups()
            kernel += '  ' * len(level) + words + '\n'
        declared = 'int f();\nint g();\nint a();\nint b();\n'
        levels = 0
        if 'in a class' in row[1]:
            source, levels = declared + 'struct Z {\n' + cpp + '\n};\n', 1
        elif 'fallthrough' in cpp:
            source, levels = declared + f'int h(int x) {{\nswitch (x) {{ case 1: f();\n{cpp}\ncase 2: g(); }}\n}}\n', 2
        elif re.match(r'(if|for|do |switch|return|auto)', cpp):
            source, levels = declared + 'int h(int x, int y) {\n' + cpp + '\n}\n', 1
        else:
            source = cpp + '\n'
        path = t.write(f'vector{n}.cpp', source)
        code, out, err = t.run('import', path, '--', '-std=gnu++2b')
        if code or indent(kernel, levels) not in out:
            failures.append(f'{cpp}: exit {code} {err}\n--- wanted\n{indent(kernel, levels)}--- got\n{out}')
            continue
        path = t.write(f'vector{n}.kernel', out)
        code, _, err = t.run('check', path, '--', '-std=gnu++2b')
        if code:
            failures.append(f'{cpp}: check of its own kernel: {err}')
    for name, body in KERNELS_REFUSED.items():
        n += 1
        path = t.write(f'refused{n}.kernel', 'atto kernel 2\nunit x.cpp\n\n' + body)
        code, _, err = t.run('check', path, '--', '-std=c++20')
        if code != 1 or 'line' not in err:
            failures.append(f'{name}: exit {code}, wanted 1 with a line number: {err}')
    return n, failures


def random_kernels(t, count=300):
    """L2 on generated kernels: C++ must read back exactly the lines that were written."""
    kinds = collections.Counter()

    def one(seed):
        kernel = random_kernel.make(seed)
        path = t.write(f'random{seed}.kernel', kernel)
        if t.run('fmt', path)[1] != kernel:
            return seed, f'random kernel {seed} ({path}): fmt changes it'
        code, _, err = t.run('check', path, '--', '-std=gnu++2b')
        return seed, f'random kernel {seed} ({path}): exit {code}: {err.strip()[:600]}' if code else None
    results = t.map(one, range(count))
    lines = 0
    for seed, _ in results:
        for line in random_kernel.make(seed).splitlines()[3:]:
            word = line.split()[0] if line.split() else ''
            if word and word[0] != '|':
                lines += 1
                kinds[word] += 1
    print(f'  {lines} lines; ' + ', '.join(f'{k} {n}' for k, n in kinds.most_common()))
    return count, [r for _, r in results if r]


def damage(t, count=3000):
    """Random edits of good kernels. Each must be refused, or be reported with a reading that holds both laws."""
    rng = random.Random(11)
    kernels = []
    for folder in ('features', 'regressions'):
        for name in sorted(os.listdir(os.path.join(HERE, folder))):
            if name.endswith('.cpp') and '.refused.' not in name:
                path = os.path.join(HERE, folder, name)
                flags = ['-std=gnu++2b'] + FLAGS.get(name, []) + ['-iquote', os.path.join(HERE, folder)]
                code, out, _ = t.run('import', path, '--unit', name, '--', *flags)
                if code == 0 and out.count('\n') > 5:
                    kernels.append((name, out, flags))
    kernels += [(f'random{seed}', random_kernel.make(seed), ['-std=gnu++2b']) for seed in range(40)]
    jobs = []
    for n in range(count):
        name, kernel, flags = rng.choice(kernels)
        edit, damaged = random_kernel.damage(rng, kernel)
        jobs.append((n, name, edit, damaged, flags))

    def one(job):
        n, name, edit, damaged, flags = job
        path = t.write(f'damage{n}.kernel', damaged)
        cpp = os.path.join(t.folder, f'damage{n}.cpp')
        code, _, err = t.run('gen', path, '-o', cpp)
        if code == 1:
            return 'refused by the line rules', None
        if code:
            return 'broken', f'{path} ({name}, {edit}): gen exits {code}: {err}'
        code, _, err = t.run('check', path, '--', *flags)
        if code == 0:
            return 'the same lines came back', None
        if code == 2:
            return 'refused by Clang', None
        if code != 1:
            return 'broken', f'{path} ({name}, {edit}): check exits {code}: {err}'
        law, out, err = t.run('check-laws', cpp, '--', *flags)
        if law:
            return 'broken', f'{path} ({name}, {edit}): the reading of C++ breaks a law: {out}{err}'
        return "reported, and C++'s reading holds both laws", None
    results = t.map(one, jobs)
    for outcome, times in collections.Counter(r[0] for r in results).most_common():
        print(f'  {times:5} {outcome}')
    return count, [r[1] for r in results if r[1]]


TOKENS = re.compile(r'(?P<skip>^[ \t]*#(?:\\\n|[^\n])*|//(?:\\\n|[^\n])*|/\*.*?\*/)|R"(?P<mark>[^(\s]*)\(.*?\)(?P=mark)"|'
                    r'"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])+\'|[\w$]+|::|->|<<|>>|&&|\|\||<=>|[=!<>+\-*/%&|^]=|\+\+|--|\.\.\.|\S',
                    re.S | re.M)
COMMENTS = (' /*c*/ ', '\n/*c*/\n', ' // c\n', ' /*c*/ // d\n', '\n/*c\nd*/ /*e*/ ')


def comments(t, count=1500):
    """A comment put between two random tokens of a real file must not break a law. Half of them stand before a ';'."""
    rng = random.Random(23)
    sources = []
    for folder in ('features', 'regressions'):
        for name in sorted(os.listdir(os.path.join(HERE, folder))):
            if name.endswith('.cpp') and '.refused.' not in name:
                text = open(os.path.join(HERE, folder, name), newline='', errors='surrogateescape').read()
                gaps = [m for m in TOKENS.finditer(text) if not m['skip'] and m.start()]
                semicolons = [m for m in gaps if m[0] == ';']
                if semicolons:
                    flags = ['-std=gnu++2b'] + FLAGS.get(name, []) + ['-iquote', os.path.join(HERE, folder)]
                    sources.append((name, text, gaps, semicolons, flags))
    jobs = []
    for n in range(count):
        name, text, gaps, semicolons, flags = rng.choice(sources)
        at = rng.choice(semicolons if n % 2 else gaps).start()
        jobs.append((n, name, text[:at] + rng.choice(COMMENTS) + text[at:], at, flags))

    def one(job):
        n, name, text, at, flags = job
        path = t.write(f'comment{n}_{name}', text)
        code, out, err = t.run('check-laws', path, '--', *flags)
        if code in (0, 2):
            return code, None
        return code, f'{path} (offset {at}): {(out + err).strip()[:400]}'
    results = t.map(one, jobs)
    held = sum(code == 0 for code, _ in results)
    print(f'  {held} held, {sum(code == 2 for code, _ in results)} refused by Clang')
    return count, [r for _, r in results if r]


SUITES = {'features': features, 'vectors': vectors, 'regressions': regressions, 'modules': modules,
          'random': random_kernels, 'damage': damage, 'comments': comments}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--atto', required=True)
    parser.add_argument('--clang', help='clang++ of the same LLVM, for the modules suite')
    parser.add_argument('--jobs', type=int, default=8)
    parser.add_argument('--keep', help='folder for the files that the tests write')
    parser.add_argument('--record', action='store_true', help='write expected/ of features and regressions; read the diff')
    parser.add_argument('suites', nargs='*', default=[])
    options = parser.parse_args()
    failed = False
    with tempfile.TemporaryDirectory() as folder:
        if options.keep:
            folder = os.path.abspath(options.keep)
            os.makedirs(folder, exist_ok=True)
        t = Tester(os.path.abspath(options.atto), options.clang, folder, options.jobs, options.record)
        for name in options.suites or SUITES:
            tried, failures = SUITES[name](t)
            print(f'{name}: {tried - len(failures)} of {tried}')
            for failure in failures:
                print('  FAIL ' + failure)
            failed |= bool(failures)
    sys.exit(failed)


if __name__ == '__main__':
    main()
