"""Random kernels in the canonical form of kernel.md: valid C++ whose lines the importer must read back unchanged.

Only rules that kernel.md states are kept while generating: where a comment, a blank line or a flag may stand.
"""
import random

PRELUDE = '''pp #define CHECK(x) if (!(x)) throw 1
pp #define LOOP(n) for (int i_ = 0; i_ < (n); ++i_)
pp #define WHEN(x) if (x)
pp #define TASK(n) void n()
pp #define WORDS(X) X(alpha)
| X(beta)
pp #define ENTRY(n) n,
decl int g(int)
decl int h(int, int)
decl void use(const char*)
var int a = 1, b = 2, many[3]
type struct box
  var int v = 0
  decl box() = default
  fn box(int x) : v(x)
  fn int get() const
    return v
'''


class Maker:
    def __init__(self, seed):
        self.r = random.Random(seed)
        self.lines = []          # [depth, word, text]
        self.names = 0
        self.scopes = [['a', 'b']]
        self.labels = [[]]
        self.loops = 0        # loops around the line, in this function
        self.switches = 0     # switches inside the innermost of them
        self.returns_int = False
        self.budget = self.r.randint(15, 90)

    def chance(self, p):
        return self.r.random() < p

    def name(self, prefix='n'):
        self.names += 1
        dollar = '$$' if self.chance(0.04) else ''
        return f'{prefix}{dollar}{self.names}'

    def variable(self):
        return self.r.choice([v for scope in self.scopes for v in scope])

    # ─── Lines ───

    def add(self, depth, word, text='', first=False):
        """`first`: the first child of a frame, or a line that stands on another one, has no blank line before it."""
        blank = not first and self.lines and self.lines[-1][0] >= depth and self.chance(0.12)
        self.lines.append([depth, word, text, blank])

    def note(self, depth, own_line=False):
        """A comment. note< needs something printed before it on the same line that is not a // comment."""
        last = self.lines[-1] if self.lines else None
        beside = last and not own_line and self.chance(0.5)
        if beside and (last[1] == 'off' or (last[1].startswith('note') and last[2].startswith('//'))):
            beside = False
        text = self.r.choice(['// plain', '// ends in @k3f9', '// {...} $x "', '/* block */', '/* two\n|=   lines */',
                              '/// doc', '/**/', '// back\\slash'])
        if text == '// back\\slash' and self.chance(0.5):
            text = '// splice \\\n|=still comment'
        self.add(depth, 'note<' if beside else 'note', text, first=beside)

    def show(self):
        out = ['atto kernel 2', 'unit random.cpp', '']
        for depth, word, text, blank in self.lines:
            if blank:
                out.append('')
            indent = '  ' * depth
            text = text.replace('\n', '\n' + indent)
            out.append(indent + word + (' ' + text if text else ''))
        return '\n'.join(out) + '\n'

    # ─── Expressions ───

    def gap(self):
        """White space between two tokens, sometimes with a comment or a line end."""
        x = self.r.random()
        if x < 0.90: return ' '
        if x < 0.93: return ' /* in */ '
        if x < 0.95: return ' // why\n| '
        if x < 0.98: return '\n| '
        return '  '

    def expression(self, level=0):
        r = self.r
        pick = r.randrange(13) if level < 3 else r.randrange(3)
        inner = lambda: self.expression(level + 1)
        if pick == 0: return str(r.randrange(100))
        if pick in (1, 2): return self.variable()
        if pick in (3, 4): return f'{inner()}{self.gap()}{r.choice("+-*^&|")} {inner()}'
        if pick == 5: return f'({inner()})'
        if pick == 6: return f'g({inner()})'
        if pick == 7: return f'h({inner()},{self.gap()}{inner()})'
        if pick == 8: return f'({inner()} ? {inner()} : {inner()})'
        if pick == 9: return f'box({inner()}).get()'
        if pick == 10: return r.choice(["0x1F", "1'000", "'a'", "sizeof(\"// {...}\")", "0b101", "'\\''", 'int(2.5e+1)'])
        if pick == 11: return f'[]{{ return {r.randrange(9)}; }}()'
        return f'static_cast<int>({inner()})'

    def lambda_text(self, bodies):
        """The text of a lambda that must be opened. Its body is appended to `bodies`."""
        parameter = self.name('p')
        bodies.append(parameter)
        self.names += 1
        return f'[&](int {parameter}){self.gap()}{{...}}({self.r.randrange(9)})'

    def value(self, bodies):
        if self.budget > 0 and self.chance(0.10):
            text = self.lambda_text(bodies)
            if self.chance(0.3):
                text += f' + {self.lambda_text(bodies)}'
            return text
        return self.expression()

    def add_lambdas(self, depth, bodies):
        for parameter in bodies:
            self.add(depth, 'lam', first=True)
            saved = self.labels, self.loops, self.switches, self.returns_int
            self.labels, self.loops, self.switches, self.returns_int = [[]], 0, 0, True
            self.scopes.append([parameter])
            local = self.name('t')
            if self.chance(0.2):
                self.note(depth + 1)
            self.add(depth + 1, 'let', f'int {local} = {self.expression()}')
            self.scopes[-1].append(local)
            if self.chance(0.5):
                self.statement(depth + 1)
            self.add(depth + 1, 'return', local)
            self.scopes.pop()
            self.labels, self.loops, self.switches, self.returns_int = saved

    # ─── Statements ───

    def body(self, depth, declares=True, own=()):
        self.scopes.append(list(own))
        self.labels.append([])
        for _ in range(self.r.choice([0, 1, 1, 2, 2, 3, 4])):
            if self.budget <= 0:
                break
            self.trivia(depth)
            self.statement(depth, declares)
        if self.chance(0.1):
            self.note(depth)
        self.scopes.pop()
        self.labels.pop()

    def trivia(self, depth):
        if self.chance(0.12):
            self.note(depth)
        if self.chance(0.04):
            self.directive(depth)

    def directive(self, depth):
        pick = self.r.randrange(4)
        if pick == 0:
            self.add(depth, 'pp', f'#define {self.name("M")}(x) (x\n| + 1)')
        elif pick == 1:
            self.add(depth, 'pp', '#pragma GCC diagnostic push')
        else:
            self.add(depth, 'pp', '#if 0')
            if self.chance(0.7):
                self.add(depth, 'off', self.r.choice(["it's dead {", 'int x;\n|=\n|=    int y;', '#ifdef A\n|=#endif']))
            if pick == 3:
                self.add(depth, 'pp', '#else')
                self.add(depth, 'pp', f'#define {self.name("M")}')
            self.add(depth, 'pp', '#endif')

    def owned(self, depth):
        """The one statement below a ~ line. Returns whether an else behind it would attach to the inside."""
        self.scopes.append([])
        self.labels.append([])
        if self.chance(0.1):
            self.note(depth)
        if self.chance(0.12):
            self.add(depth, 'attr', self.r.choice(['[[likely]]', '[[unlikely]]']))
            start = len(self.lines)
            self.statement(depth, declares=False, labels=False)
        else:
            start = len(self.lines)
            self.statement(depth, labels=False)
            if self.lines[start][1] == 'block':  # braces directly behind a head belong to the head (5.3)
                self.lines.insert(start, [depth, 'attr', '[[likely]]', False])
                start += 1
        self.scopes.pop()
        self.labels.pop()
        return self.ends_open(start)

    def ends_open(self, start):
        depth = self.lines[start][0]
        last = max(i for i in range(start, len(self.lines))
                   if self.lines[i][0] == depth and not self.lines[i][1].startswith('note'))
        word = self.lines[last][1]
        if word.rstrip('~') in ('if', 'elif') or word.startswith('mac'):
            return True  # the macro may end in an if
        if not word.endswith('~') or word == 'repeat~':
            return False
        child = last + 1
        while self.lines[child][1] in ('note', 'note<', 'attr', 'case', 'lam') or self.lines[child][0] > depth + 1:
            child += 1
        return self.ends_open(child)

    def frame(self, depth, word, text='', bodies=(), own=()):
        """Returns whether an else may follow."""
        bare = self.chance(0.35)
        self.add(depth, word + ('~' if bare else ''), text, first=word in ('else', 'elif'))
        self.add_lambdas(depth + 1, bodies)
        if bare:
            self.scopes.append(list(own))
            is_open = self.owned(depth + 1)
            self.scopes.pop()
            return not is_open
        self.body(depth + 1, own=own)
        return True

    def condition(self, bodies):
        pick = self.r.randrange(6)
        own = []
        if pick == 0:
            own = [self.name('c')]
            return f'(int {own[0]} = {self.expression()}; {own[0]} > 1)', own
        if pick == 1:
            own = [self.name('c')]
            return f'(int {own[0]} = {self.expression()})', own
        if pick == 2:
            return f'constexpr ({self.r.randrange(2)} == 1)', own
        return f'({self.value(bodies)})', own

    def statement(self, depth, declares=True, labels=True):
        r = self.r
        self.budget -= 1
        if self.budget <= 0:
            self.add(depth, 'do', f'g({self.variable()})')
            return
        choices = ['do'] * 5 + ['if'] * 4 + ['for', 'for', 'while', 'switch', 'repeat', 'try', 'block', 'nop', 'call',
                                             'call', 'head', 'raw', 'return']
        if declares:
            choices += ['let'] * 5 + ['use', 'type', 'decl']
        if self.loops or self.switches:
            choices += ['jump'] * 2
        if labels:
            choices += ['label']
        if any(self.labels):
            choices += ['goto']
        getattr(self, 'add_' + r.choice(choices))(depth)

    def add_do(self, depth):
        bodies = []
        text = self.r.choice([lambda: f'{self.variable()} {self.r.choice(["=", "+=", "^="])} {self.value(bodies)}',
                              lambda: f'g({self.value(bodies)})', lambda: f'{self.variable()}++',
                              lambda: f'h({self.value(bodies)}, {self.value(bodies)})',
                              lambda: 'use(R"x({...}\n|=  raw // text)x" "tail")'])()
        self.add(depth, 'do', text)
        self.add_lambdas(depth + 1, bodies)

    def add_let(self, depth):
        bodies, name = [], self.name('v')
        form = self.r.randrange(4)
        if form == 0:
            self.add(depth, 'let', f'[[maybe_unused]] int {name} = {self.expression()}, *{self.name("q")} = &{name}')
        elif form == 1:
            self.add(depth, 'let', f'auto {name}{self.gap()}= {self.value(bodies)}')
        elif form == 2:
            self.add(depth, 'let', f'auto [{name}] = box{{{self.r.randrange(9)}}}')
        else:
            self.add(depth, 'let', f'int {name} = {self.value(bodies)}')
        self.add_lambdas(depth + 1, bodies)
        self.scopes[-1].append(name)

    def add_use(self, depth):
        self.add(depth, 'use', self.r.choice([f'using {self.name("T")} = int', f'typedef long {self.name("T")}[3]']))

    def add_decl(self, depth):
        self.add(depth, 'decl', self.r.choice(['static_assert(sizeof(int) >= 2, "size")', f'int {self.name("f")}(int)',
                                               f'struct {self.name("s")}']))

    def add_type(self, depth, members=True):
        name = self.name('S')
        if self.chance(0.35):
            values = [self.name('e') for _ in range(self.r.randrange(4))]
            comma = ',' if values and self.chance(0.5) else ''
            macro = bool(comma) and self.chance(0.3)
            self.add(depth, 'type' + comma, self.r.choice([f'enum {name}', f'enum class {name} : int']))
            for value in values:
                self.add(depth + 1, 'val', value + self.r.choice(['', ' = 3', ' [[deprecated]]']))
                if self.chance(0.2):
                    self.note(depth + 1)
            if macro:
                self.add(depth + 1, 'mac', 'WORDS(ENTRY)')
        else:
            self.add(depth, 'type', self.r.choice([f'struct {name}', f'class {name} final : public box']))
            for _ in range(self.r.randrange(4)):
                pick = self.r.randrange(5)
                if pick == 0: self.add(depth + 1, 'var', f'int {self.name("m")} = 1, {self.name("m")} : 3')
                if pick == 1: self.add(depth + 1, 'access', self.r.choice(['public', 'private', 'protected']))
                if pick == 2: self.add(depth + 1, 'decl', f'virtual int {self.name("f")}(int x = 2) const')
                if pick == 3: self.note(depth + 1)
                if pick == 4: self.add(depth + 1, 'fn', f'static int {self.name("f")}()'); self.add(depth + 2, 'return', '4')
        if self.chance(0.2):
            self.add(depth, 'tail', f'{self.name("t")}, *{self.name("t")}', first=True)

    def add_if(self, depth):
        bodies = []
        text, own = self.condition(bodies)
        may_continue = self.frame(depth, 'if', text, bodies, own)
        while may_continue and self.chance(0.4):
            bodies = []
            text, more = self.condition(bodies)
            own = own + more
            may_continue = self.frame(depth, 'elif', text, bodies, own)
        if may_continue and self.chance(0.4):
            # An else that owns only an if is an elif, so its owned statement must be another one.
            start = len(self.lines)
            self.frame(depth, 'else', own=own)
            if self.lines[start][1] == 'else~' and self.lines[start + 1][1].startswith(('if', 'note')):
                self.lines[start][1] = 'else'

    def add_loop(self, depth, word, text, own=()):
        bodies = []
        self.loops += 1
        self.frame(depth, word, text(bodies), bodies, own)
        self.loops -= 1

    def add_for(self, depth):
        i = self.name('i')
        text = self.r.choice([lambda b: f'(int {i} = 0; {i} < {self.value(b)}; ++{i})',
                              lambda b: f'(int {i} : many)'])
        self.add_loop(depth, 'for', text, [i])

    def add_while(self, depth):
        self.add_loop(depth, 'while', lambda b: f'({self.value(b)})')

    def add_repeat(self, depth):
        self.add_loop(depth, 'repeat', lambda b: f'while ({self.value(b)})')

    def add_switch(self, depth):
        if self.chance(0.15):
            self.add(depth, 'switch~', f'({self.expression()})')
            self.add(depth + 1, 'case', '1')
            self.add(depth + 1, 'do', 'g(1)')
            return
        self.add(depth, 'switch', f'({self.expression()})')
        self.switches += 1
        for value in self.r.sample(range(20), self.r.randrange(4)):
            self.add(depth + 1, 'case', self.r.choice([str(value), f'{value} + 100']))
            if self.chance(0.2):
                self.note(depth + 1)
            if self.chance(0.7):
                self.statement(depth + 1, declares=False, labels=False)
            if self.chance(0.7):
                self.add(depth + 1, 'break')
            else:
                self.add(depth + 1, 'attr', '[[fallthrough]]')
                self.add(depth + 1, 'nop')
                self.add(depth + 1, 'case', str(value + 200))
                self.add(depth + 1, 'nop')
        self.add(depth + 1, 'default')
        self.add(depth + 1, 'break')
        self.switches -= 1

    def add_try(self, depth):
        self.add(depth, 'try')
        self.body(depth + 1)
        self.add(depth, 'catch', f'(int {self.name("x")})', first=True)
        self.body(depth + 1)
        if self.chance(0.5):
            self.add(depth, 'catch', '(...)', first=True)
            self.body(depth + 1)

    def add_block(self, depth):
        self.add(depth, 'block')
        self.body(depth + 1)

    def add_nop(self, depth):
        self.add(depth, 'nop')

    def add_call(self, depth):
        self.add(depth, 'mac', f'CHECK({self.expression()});')

    def add_head(self, depth):
        bare = self.chance(0.3)
        loop = self.chance(0.5)
        self.add(depth, 'mac~' if bare else 'mac+', f'LOOP({self.expression()})' if loop else f'WHEN({self.expression()})')
        self.loops += loop
        if bare: self.owned(depth + 1)
        else: self.body(depth + 1)
        self.loops -= loop

    def add_raw(self, depth):
        self.add(depth, 'raw', self.r.choice(['asm("nop");', 'asm volatile("nop" ::\n|=      : "memory");']))

    def add_return(self, depth):
        self.add(depth, 'return', self.expression() if self.returns_int else '')

    def add_jump(self, depth):
        self.add(depth, self.r.choice(['break', 'continue']) if self.loops else 'break')

    def add_label(self, depth):
        name = self.name('again')
        self.add(depth, 'label', name)
        self.labels[-1].append(name)
        self.statement(depth, declares=False, labels=False)

    def add_goto(self, depth):
        self.add(depth, 'goto', self.r.choice([x for scope in self.labels for x in scope]))

    # ─── Declarations ───

    def declaration(self, depth):
        self.trivia(depth)
        pick = self.r.randrange(12)
        if pick < 5:
            self.function(depth)
        elif pick == 5:
            self.add_type(depth)
        elif pick == 6:
            self.add(depth, 'ns', self.r.choice([f'namespace {self.name("ns")}', 'extern "C++"',
                                                 f'namespace {self.name("ns")}::inner', 'namespace']))
            for _ in range(self.r.randrange(4)):
                self.declaration(depth + 1)
        elif pick == 7:
            bodies = []
            name = self.name('v')
            text = self.value(bodies).replace('[&]', '[]')
            self.add(depth, 'var', f'int {name} = {text}')
            self.scopes[0].append(name) if depth == 0 else None
            self.add_lambdas(depth + 1, bodies)
        elif pick == 8:
            self.add(depth, 'use', f'template <class T> using {self.name("T")} = T*')
        elif pick == 9:
            self.add(depth, 'decl', self.r.choice([f'template <class T> concept {self.name("C")} = requires(T t) {{ t + t; }}',
                                                   f'extern "C" int {self.name("c")}(int)', f'enum class {self.name("E")} : int']))
        elif pick == 10:
            self.add(depth, 'mac+', f'TASK({self.name("task")})')
            self.function_body(depth, False, [])
        else:
            self.add(depth, 'nop')

    def function(self, depth):
        name, parameter = self.name('f'), self.name('p')
        self.returns_int = self.chance(0.6)
        kind = 'int' if self.returns_int else 'void'
        form = self.r.randrange(4)
        if form == 0:
            self.add(depth, 'fn', f'template <class T, int N = 3> static {kind} {name}(T {parameter})')
        elif form == 1:
            self.add(depth, 'fn', f'[[maybe_unused]] {kind} {name}(int {parameter},{self.gap()}const box& = {{}}) noexcept')
        elif form == 2:
            self.add(depth, 'fn', f'{kind} {name}(int {parameter}) try')
        else:
            self.add(depth, 'fn', f'auto {name}(int {parameter}) -> {kind}')
        own = [parameter] if form else []
        self.function_body(depth, self.returns_int, own)
        if form == 2:
            self.labels = [[]]
            self.add(depth, 'catch', '(...)', first=True)
            self.body(depth + 1)

    def function_body(self, depth, returns_int, own):
        self.returns_int = returns_int
        self.labels = [[]]
        self.scopes.append(own)
        for _ in range(self.r.randrange(6)):
            self.trivia(depth + 1)
            self.statement(depth + 1)
        self.scopes.pop()


def make(seed):
    maker = Maker(seed)
    prelude = PRELUDE
    while maker.budget > 0:
        maker.budget -= 1
        maker.declaration(0)
    head, body = maker.show().split('\n\n', 1)
    return f'{head}\n\n{prelude}{body}'


def damage(rng, kernel):
    """One random edit of a kernel: returns its name and the result."""
    lines = []
    for line in kernel.rstrip('\n').split('\n')[3:]:
        if lines and (line == '' or line.lstrip(' ').startswith('|')):
            lines[-1] += '\n' + line
        else:
            lines.append(line)
    depth = lambda x: len(x) - len(x.lstrip(' '))
    i = rng.randrange(len(lines))
    end = i + 1
    while end < len(lines) and depth(lines[end]) > depth(lines[i]):
        end += 1
    word = lines[i].split()[0]
    edit = rng.choice(['delete', 'repeat', 'braces', 'kind', 'swap', 'wrap', 'comment'])
    if edit == 'delete':
        lines[i:end] = []
    elif edit == 'repeat':
        lines[end:end] = lines[i:end]
    elif edit == 'braces':
        lines[i] = lines[i].replace(word, word[:-1] if word[-1] == '~' else word + '~', 1)
    elif edit == 'kind':
        lines[i] = lines[i].replace(word, rng.choice(['do', 'let', 'decl', 'var', 'use', 'mac', 'raw', 'return']), 1)
    elif edit == 'swap' and end < len(lines):
        next_end = end + 1
        while next_end < len(lines) and depth(lines[next_end]) > depth(lines[end]):
            next_end += 1
        lines[i:next_end] = lines[end:next_end] + lines[i:end]
    elif edit == 'wrap':
        spaces = ' ' * depth(lines[i])
        lines[i:end] = [spaces + 'block'] + ['\n'.join('  ' + x if x else x for x in line.split('\n')) for line in lines[i:end]]
    else:
        lines.insert(i, ' ' * depth(lines[i]) + 'note< // added')
    return edit, 'atto kernel 2\nunit damaged.cpp\n\n' + '\n'.join(lines) + '\n'
