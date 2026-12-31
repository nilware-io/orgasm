#!/usr/bin/env python3
"""Runs laws L1 and L2 over a code base and adds up what stays closed.

    corpus.py --atto ATTO [options] FOLDER_OR_FILE... [-- compile flags]
    corpus.py --atto ATTO [options] --compile-commands build/compile_commands.json [--under FOLDER]

Every file that is tried is in the result, with the reason if Clang refuses it. Nothing is written beside the sources.
"""
import argparse, collections, concurrent.futures, fnmatch, json, os, shlex, subprocess, sys, time

SOURCES = ('.cpp', '.cc', '.cxx', '.cppm', '.ixx')
HEADERS = ('.h', '.hpp', '.hh', '.hxx', '.ipp', '.inl')
DROP = {'-c', '-S', '-E', '-MD', '-MMD', '-MP', '-M', '-MM'}
DROP_WITH_VALUE = {'-o', '-MF', '-MT', '-MQ'}


def flags_of(entry):
    words = entry.get('arguments') or shlex.split(entry['command'])
    source = os.path.normpath(os.path.join(entry['directory'], entry['file']))
    flags, skip = [], False
    for word in words[1:]:
        if skip:
            skip = False
        elif word in DROP_WITH_VALUE:
            skip = True
        elif word in DROP or word == '--' or os.path.normpath(os.path.join(entry['directory'], word)) == source:
            pass
        else:
            flags.append(word)
    return flags


def find_files(places, extensions, exclude):
    found = []
    for place in places:
        if os.path.isfile(place):
            found.append(place)
            continue
        for folder, folders, names in os.walk(place):
            folders.sort()
            found += [os.path.join(folder, n) for n in sorted(names) if n.endswith(extensions)]
    return [f for f in found if not any(fnmatch.fnmatch(f, pattern) for pattern in exclude)]


def make_jobs(options, shared):
    jobs = []
    if options.compile_commands:
        under = os.path.abspath(options.under) + os.sep if options.under else ''
        seen = set()
        for entry in json.load(open(options.compile_commands)):
            path = os.path.normpath(os.path.join(entry['directory'], entry['file']))
            if path in seen or not path.startswith(under) or not path.endswith(SOURCES):
                continue
            if any(fnmatch.fnmatch(path, pattern) for pattern in options.exclude):
                continue
            seen.add(path)
            jobs.append({'file': path, 'cwd': entry['directory'], 'flags': flags_of(entry) + shared})
    extensions = HEADERS if options.headers_only else SOURCES if options.sources_only else SOURCES + HEADERS
    for path in find_files(options.places, extensions, options.exclude):
        jobs.append({'file': os.path.abspath(path), 'cwd': os.getcwd(), 'flags': shared})
    return jobs


def run_job(atto, job, timeout, keep):
    command = [atto, 'check-laws', job['file'], '--json', '--unit', os.path.basename(job['file'])]
    if keep:
        name = job['file'].strip('/').replace('/', '_')
        command += ['--gen', os.path.join(keep, name), '--atto', os.path.join(keep, name + '.kernel')]
    try:
        done = subprocess.run(command + ['--'] + job['flags'], cwd=job['cwd'], capture_output=True, text=True,
                              errors='replace', timeout=timeout)
        result = json.loads(done.stdout)
    except subprocess.TimeoutExpired:
        result = {'verdict': 'importer failed', 'message': f'no answer in {timeout} s'}
    except ValueError:
        result = {'verdict': 'importer failed', 'message': f'exit {done.returncode}: {done.stderr[-300:]}'}
    return {**job, **result, 'file': job['file']}


def summarise(name, results, wall):
    count = collections.Counter(r['verdict'] for r in results)
    accepted = [r for r in results if r['verdict'] != 'refused by Clang']
    measured = [r for r in accepted if 'tokens' in r and r['verdict'] != 'importer failed']
    total = {k: sum(r[k] for r in measured) for k in
             ('tokens', 'comments', 'raw', 'hidden', 'short_lambda', 'macro', 'inactive', 'define', 'lines')}
    causes = collections.Counter()
    for r in measured:
        causes.update(r['causes'])
    seconds = {k: sum(r[k] for r in measured) for k in ('parse_s', 'import_s', 'generate_s', 'total_s')}
    return {
        'name': name, 'tried': len(results), 'accepted': len(accepted),
        'L1': count['held'] + count['L2 broken'], 'L2': count['held'],
        'importer_failed': count['importer failed'], **total,
        'opaque': total['raw'] + total['hidden'],
        'files_with_opaque': sum(r['raw'] + r['hidden'] > 0 for r in measured),
        'lexers_differ': sum(not r['lexers_agree'] for r in measured),
        'comments_reordered': sum(not r['comments_in_order'] for r in measured),
        'causes': dict(causes.most_common()), 'seconds': seconds, 'wall_s': wall,
    }


def print_summary(s, results):
    percent = lambda n: f'{100 * n / max(s["tokens"], 1):.2f}%'
    print(f'{s["name"]}: tried {s["tried"]}, accepted by Clang {s["accepted"]}, L1 held {s["L1"]}, L2 held {s["L2"]}, '
          f'importer failed {s["importer_failed"]}')
    print(f'  tokens {s["tokens"]}, comments {s["comments"]}, lines {s["lines"]}')
    print(f'  opaque {s["opaque"]} = {percent(s["opaque"])} (raw {s["raw"]}, hidden {s["hidden"]}) in '
          f'{s["files_with_opaque"]} files')
    print(f'  short lambdas {percent(s["short_lambda"])}, macro arguments {percent(s["macro"])}, '
          f'inactive {percent(s["inactive"])}, #define {percent(s["define"])}')
    if s['lexers_differ']:
        print(f'  our lexer and Clang\'s differ on {s["lexers_differ"]} files')
    if s['comments_reordered']:
        print(f'  a comment before else or catch passed a comment in the head in {s["comments_reordered"]} files')
    t = s['seconds']
    print(f'  wall {s["wall_s"]:.1f} s; summed over files: Clang on the source {t["parse_s"]:.1f} s, tree to lines '
          f'{t["import_s"]:.2f} s, lines to C++ {t["generate_s"]:.2f} s, both laws {t["total_s"]:.1f} s')
    for cause, n in s['causes'].items():
        print(f'  {n:8} {percent(n):>7} {cause}')
    for r in results:
        if r['verdict'] not in ('held', 'refused by Clang'):
            print(f'  FAIL {r["file"]}: {r["verdict"]}: {r["message"][:400]}')
    refused = [r for r in results if r['verdict'] == 'refused by Clang']
    for r in refused[:12]:
        print(f'  refused {os.path.basename(r["file"])}: {r["message"][-160:]}')
    if len(refused) > 12:
        print(f'  refused: {len(refused) - 12} more')


def main():
    arguments = sys.argv[1:]
    shared = []
    if '--' in arguments:
        cut = arguments.index('--')
        arguments, shared = arguments[:cut], arguments[cut + 1:]
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('places', nargs='*')
    parser.add_argument('--atto', required=True)
    parser.add_argument('--name', default='corpus')
    parser.add_argument('--compile-commands')
    parser.add_argument('--under', help='only entries of the compile commands below this folder')
    parser.add_argument('--exclude', action='append', default=[], help='pattern on the whole path')
    parser.add_argument('--headers-only', action='store_true')
    parser.add_argument('--sources-only', action='store_true')
    parser.add_argument('--jobs', type=int, default=8)
    parser.add_argument('--timeout', type=int, default=300)
    parser.add_argument('--keep', help='folder for the generated C++ and the kernels')
    parser.add_argument('--result', help='write everything as JSON')
    options = parser.parse_args(arguments)
    options.atto = os.path.abspath(options.atto)
    if options.keep:
        options.keep = os.path.abspath(options.keep)
        os.makedirs(options.keep, exist_ok=True)
    jobs = make_jobs(options, shared)
    start = time.time()
    with concurrent.futures.ThreadPoolExecutor(options.jobs) as pool:
        results = list(pool.map(lambda job: run_job(options.atto, job, options.timeout, options.keep), jobs))
    summary = summarise(options.name, results, time.time() - start)
    print_summary(summary, results)
    if options.result:
        json.dump({'summary': summary, 'files': results}, open(options.result, 'w'), indent=1)
    sys.exit(0 if summary['L2'] == summary['accepted'] else 1)


if __name__ == '__main__':
    main()
