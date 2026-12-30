// resolve list   ROOT.. -- CLANG_ARGS                        functions with a body
// resolve run    [options] ROOT.. -- CLANG_ARGS              the erasure runs, one tab-separated row per hole
// resolve marked [options] FILE -- CLANG_ARGS                erase only what is marked /*?*/, print the answers
#include "erase.h"
#include "clang/Basic/SourceManager.h"
#include "solver.h"
#include <chrono>
#include <cstring>
#include <fcntl.h>
#include <iostream>
#include <regex>
#include <sstream>
#include <sys/wait.h>
#include <unistd.h>

using namespace clang;
using namespace atto;

namespace {

struct Options {
    std::vector<std::string> rules = {"design"};
    std::vector<std::string> roots, args;
    std::vector<int> runs = {1, 2, 3};
    ProbeForm form = ProbeForm::plain;
    int shuffles = 20, jobs = 12;
    std::string out = "/dev/stdout", only;
    std::set<int> ids;
    bool all_params = false;
} opt;

int out_fd = 1, tokens[2];

void row(const std::vector<std::string>& cells) {
    std::string s;
    for (auto& c : cells) {
        if (!s.empty()) s += '\t';
        for (char ch : c.empty() ? std::string("-") : c) s += ch == '\t' || ch == '\n' ? ' ' : ch;
    }
    s += '\n';
    (void)!write(out_fd, s.data(), s.size());
}

std::string place(const FnInfo& f) { return f.file + ":" + std::to_string(f.line); }

std::string plain(std::string s) {
    static const std::regex at(R"((lambda|unnamed [a-z]+|anonymous [a-z]+) at [^)]*\))");
    s = std::regex_replace(s, at, "$1)");
    // the parameter types of the lambda around are not part of what is called
    const std::string op = "(lambda)::operator()";
    for (size_t p = 0; (p = s.find(op, p)) != std::string::npos; p += op.size()) {
        size_t a = p + op.size(), e = a;
        int depth = 0;
        for (; e < s.size(); e++) if (s[e] == '(') depth++; else if (s[e] == ')' && !--depth) { e++; break; }
        if (a < s.size() && s[a] == '(') s.erase(a, e - a);
    }
    return s;
}
bool same_facts(const Facts& a, const Facts& b) {
    auto eq = [](auto& x, auto& y) {
        if (x.size() != y.size()) return false;
        for (size_t i = 0; i < x.size(); i++) if (x[i] != y[i] && plain(x[i]) != plain(y[i])) return false;
        return true;
    };
    return eq(a.calls, b.calls) && eq(a.values, b.values);
}

// ─── One set of holes ───

struct Case {
    Service& s;
    const FnInfo& f;
    const std::string& body;
    const std::vector<Site>& sites;
    const Probe& original;
    const Facts& original_facts;

    std::vector<int> chosen;
    Erased text;
    Facts truth_facts;

    bool opens_parameter() const {
        return std::any_of(chosen.begin(), chosen.end(), [&](int i) { return sites[i].kind == Kind::param; });
    }

    Meaning truth(int site) const {
        Meaning m;
        m.type = sites[site].truth;
        if (sites[site].kind == Kind::value_targ) { m.is_value = true; m.value = sites[site].value; }
        return m;
    }
    std::vector<Meaning> truths() const {
        std::vector<Meaning> m;
        for (int i : chosen) m.push_back(truth(i));
        return m;
    }
    ASTContext& ctx() const { return s.sema().getASTContext(); }

    bool holds(const std::vector<int>& set) {
        chosen = set;
        text = write_probe(s.function(), body, sites, chosen);
        Probe p = s.parse(text.params, text.body, truths(), ProbeForm::plain);
        if (getenv("DIFF")) for (auto& e : p.errors) std::cerr << f.name << ": error " << e.text << "\n";
        if (!p.fn || !p.errors.empty()) return false;
        truth_facts = facts(s, p);
        if (getenv("DIFF"))
            for (auto [a, b] : {std::pair(&original_facts.calls, &truth_facts.calls), std::pair(&original_facts.values, &truth_facts.values)})
                for (size_t i = 0; i < std::max(a->size(), b->size()); i++)
                    if (i >= a->size() || i >= b->size() || plain((*a)[i]) != plain((*b)[i])) { std::cerr << f.name << ": " << (i < a->size() ? (*a)[i] : "") << "\n   -> " << (i < b->size() ? (*b)[i] : "") << "\n"; break; }
        return same_facts(truth_facts, original_facts);
    }

    // Keeps only the holes for which writing the original type back gives the original program.
    std::vector<int> prepare(const std::vector<int>& want) {
        std::vector<int> bad;
        if (holds(want)) return bad;
        std::vector<int> good;
        for (int i : want) (holds({i}) ? good : bad).push_back(i);
        if (!holds(good)) { bad = want; chosen.clear(); }
        return bad;
    }

    struct Seen { bool compiles = false; Facts facts; };
    Seen look(const std::vector<Meaning>& m) {
        Probe p = s.parse(text.params, text.body, m, ProbeForm::plain);
        Seen r;
        r.compiles = p.fn && p.errors.empty();
        if (r.compiles) r.facts = facts(s, p);
        return r;
    }

    std::string harm(const Facts& got) const {
        auto diff = [](auto& a, auto& b) {
            if (a.size() != b.size()) return true;
            for (size_t i = 0; i < a.size(); i++) if (a[i] != b[i] && plain(a[i]) != plain(b[i])) return true;
            return false;
        };
        bool o = diff(got.calls, truth_facts.calls), v = diff(got.values, truth_facts.values);
        return o && v ? "wrong_overload_value" : o ? "wrong_overload" : v ? "wrong_value" : "wrong_same";
    }

    static std::string key(const Answer& a, ASTContext& c) {
        std::string s = std::string(state_name(a.state)) + "|" + a.value + "|" + a.shape + "|" + (a.type.isNull() ? "" : type_text(a.type, c));
        std::set<std::string> o;
        for (auto t : a.offers) o.insert(type_text(t, c));
        for (auto& x : o) s += "|" + x;
        return s;
    }

    bool exact(const Answer& a, int site) const {
        if (sites[site].kind == Kind::value_targ) return a.value == sites[site].value;
        return type_text(a.type, ctx()) == type_text(sites[site].truth, ctx());
    }

    void run(int number, const std::string& rules, const std::vector<int>& want) {
        std::string tag = std::to_string(number);
        for (int i : prepare(want)) row({"X", tag, rules, place(f), kind_name(sites[i].kind), "probe changes the program", sites[i].name});
        if (chosen.empty()) return;
        Request r;
        r.params = text.params;
        r.body = text.body;
        r.form = opt.form;
        r.rules = rules_named(rules);
        r.own_signature_open = opens_parameter();
        for (int i : chosen) r.is_value.push_back(sites[i].kind == Kind::value_targ);
        Outcome o = solve(s, r);
        int differ = 0;
        for (int n = 1; n <= opt.shuffles; n++) {
            r.seed = n;
            Outcome q = solve(s, r);
            bool same = true;
            for (size_t i = 0; i < o.holes.size(); i++) {
                std::string a = key(o.holes[i], ctx()), b = key(q.holes[i], ctx());
                if (a != b && same) row({"D", tag, rules, place(f), sites[chosen[i]].name, std::to_string(n), a, b});
                same &= a == b;
            }
            differ += !same;
        }
        auto joint = truths();
        for (size_t i = 0; i < chosen.size(); i++)
            if (o.holes[i].state == State::solved) { joint[i].type = o.holes[i].type; joint[i].value = o.holes[i].value; }
        std::optional<Seen> together;
        int solved = 0;
        for (size_t i = 0; i < chosen.size(); i++) {
            auto& x = sites[chosen[i]];
            auto& a = o.holes[i];
            std::string verdict = state_name(a.state), answer;
            if (a.state == State::solved) {
                solved++;
                answer = x.kind == Kind::value_targ ? a.value : type_text(a.type, ctx());
                if (exact(a, chosen[i])) verdict = "exact";
                else {
                    auto m = truths();
                    m[i].type = a.type;
                    m[i].value = a.value;
                    Seen alone = look(m);
                    if (!alone.compiles) {
                        if (!together) together = look(joint);
                        alone = *together;
                    }
                    verdict = alone.compiles ? harm(alone.facts) : "wrong_rejected";
                }
            } else {
                std::set<std::string> t;
                for (auto q : a.offers) t.insert(type_text(q, ctx()));
                for (auto& q : t) answer += (answer.empty() ? "" : " | ") + q;
                if (t.count(type_text(x.truth, ctx())) && a.state == State::several) verdict = "several_with_truth";
            }
            row({"H", tag, rules, place(f), f.name, kind_name(x.kind), x.internal ? "internal" : "other", x.name,
                 x.kind == Kind::value_targ ? x.value : type_text(x.truth, ctx()), verdict, answer, a.from, x.has_init ? "init" : "noinit", std::to_string(x.begin)});
        }
        char ms[32];
        snprintf(ms, sizeof ms, "%.3f", o.ms);
        row({"F", tag, rules, place(f), f.name, std::to_string(chosen.size()), std::to_string(solved), ms, std::to_string(o.rounds), std::to_string(o.probes),
             std::to_string(o.questions), std::to_string(differ), std::to_string(f.lines), o.limit ? "limit" : "ok"});
    }

    // What plain `auto` gives back for one local, everything else known.
    void control(int site) {
        auto& x = sites[site];
        std::string got = "none", v = "no";
        if (x.kind == Kind::literal) {
            bool hex = x.name.size() > 1 && (x.name[1] == 'x' || x.name[1] == 'X');
            v = strchr(hex ? "uUlLzZ" : "uUlLzZfF", x.name.back()) ? "no" : "exact";
        } else if (x.kind == Kind::local && holds({site})) {
            std::string t = text.body, n = hole_name(0), a = "auto";
            a.resize(n.size(), ' ');
            t.replace(t.find(n), n.size(), a);
            Probe p = s.parse(text.params, t, {}, ProbeForm::plain);
            if (p.fn && p.errors.empty()) {
                QualType q = find(p.fn->getBody(), x.name, x.begin, p);
                if (!q.isNull()) {
                    q = q.getNonReferenceType();
                    if (!q->isArrayType()) q = q.getUnqualifiedType();
                    got = type_text(q, ctx());
                    v = got == type_text(x.truth, ctx()) ? "exact" : harm(facts(s, p));
                }
            }
        }
        row({"A", "1", "auto", place(f), f.name, kind_name(x.kind), x.internal ? "internal" : "other", x.name,
             x.kind == Kind::value_targ ? x.value : type_text(x.truth, ctx()), v, got, "", x.has_init ? "init" : "noinit", std::to_string(x.begin)});
    }

    QualType find(Stmt* x, const std::string& name, unsigned at, const Probe& p) {
        if (!x) return {};
        if (auto* l = dyn_cast<LambdaExpr>(x)) return find(l->getBody(), name, at, p);
        if (auto* d = dyn_cast<DeclStmt>(x))
            for (auto* y : d->decls())
                if (auto* v = dyn_cast<VarDecl>(y)) {
                    auto [fid, o] = ctx().getSourceManager().getDecomposedLoc(v->getBeginLoc());
                    if (v->getName() == name && fid == p.file && o >= p.body_start + at && o <= p.body_start + at + 40) return v->getType();
                    if (QualType q = find(v->getInit(), name, at, p); !q.isNull()) return q;
                }
        for (auto* y : x->children()) if (QualType q = find(y, name, at, p); !q.isNull()) return q;
        return {};
    }
};

// ─── Processes ───

void take() { char c; while (read(tokens[0], &c, 1) != 1) {} }
void give() { char c = 't'; (void)!write(tokens[1], &c, 1); }

// Runs `job` in a child that may crash. Returns how far it got.
template <class F> int guarded(F job, bool& crashed) {
    int p[2];
    if (pipe(p)) exit(3);
    take();
    pid_t pid = fork();
    if (!pid) {
        close(p[0]);
        alarm(900);
        job([&] { char c = 1; (void)!write(p[1], &c, 1); });
        _exit(0);
    }
    close(p[1]);
    int done = 0, st = 0;
    char c;
    while (read(p[0], &c, 1) == 1) done++;
    close(p[0]);
    while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
    give();
    crashed = !WIFEXITED(st) || WEXITSTATUS(st);
    return done;
}

void function(Service& s, const FnInfo& f, const std::string& body) {
    std::string params = write_probe(s.function(), body, {}, {}).params;
    s.parse(params, body, {}, ProbeForm::plain);
    s.forgive();
    Probe original = s.parse(params, body, {}, ProbeForm::plain);
    if (!original.fn || !original.errors.empty()) {
        row({"N", place(f), f.name, "body does not compile inside a lambda", original.errors.empty() ? "" : original.errors.begin()->text});
        return;
    }
    Facts of = facts(s, original);
    Found found = find_sites(s, original);
    for (auto& [why, n] : found.excluded) row({"E", place(f), why, std::to_string(n)});
    auto& sites = found.sites;
    row({"G", place(f), f.name, std::to_string(sites.size()), std::to_string(f.lines), found.names_itself ? "recursive" : "-"});

    std::vector<std::vector<int>> cases[4];
    std::vector<int> locals, all;
    for (int i = 0; i < int(sites.size()); i++) {
        auto& x = sites[i];
        if (x.kind == Kind::local) locals.push_back(i);
        cases[1].push_back({i});
    }
    std::vector<int> order(sites.size());
    for (size_t i = 0; i < order.size(); i++) order[i] = i;
    std::sort(order.begin(), order.end(), [&](int a, int b) { return std::pair(sites[a].begin, sites[b].end) < std::pair(sites[b].begin, sites[a].end); });
    long end = 0;
    for (int i : order) {
        auto& x = sites[i];
        if (x.kind == Kind::param) { if (x.internal) all.push_back(i); continue; }
        if (long(x.begin) < end) continue;     // inside a type that is already erased
        all.push_back(i);
        end = x.end;
    }
    if (!locals.empty()) cases[2].push_back(locals);
    if (!all.empty()) cases[3].push_back(all);

    std::vector<pid_t> kids;
    for (int run : opt.runs) {
        auto& list = cases[run];
        for (size_t at = 0; at < list.size(); at += 16) {
            pid_t pid = fork();
            if (pid) { kids.push_back(pid); continue; }
            size_t i = at, stop = std::min(list.size(), at + 16);
            while (i < stop) {
                bool crashed = false;
                size_t from = i;
                i += guarded([&](auto tick) {
                    for (size_t q = from; q < stop; q++) {
                        Case c{s, f, body, sites, original, of, {}, {}, {}};
                        if (run == 1) c.control(list[q][0]);
                        for (auto& r : opt.rules) c.run(run, r, list[q]);
                        tick();
                    }
                }, crashed);
                if (crashed) {
                    std::string k = run == 1 ? kind_name(sites[list[i][0]].kind) : "set";
                    row({"C", std::to_string(run), place(f), f.name, k, run == 1 ? sites[list[i][0]].name : std::to_string(list[i].size())});
                    i++;
                }
            }
            _exit(0);
        }
    }
    for (pid_t k : kids) while (waitpid(k, nullptr, 0) < 0 && errno == EINTR) {}
}

void marked(Service& s, const FnInfo& f, const std::string& body) {
    std::string params = write_probe(s.function(), body, {}, {}).params;
    s.parse(params, body, {}, ProbeForm::plain);
    s.forgive();
    Probe original = s.parse(params, body, {}, ProbeForm::plain);
    if (!original.fn || !original.errors.empty()) {
        std::cout << f.name << ": does not compile\n";
        for (auto& e : original.errors) std::cout << "  " << e.text << "\n";
        return;
    }
    Facts of = facts(s, original);
    auto sites = find_sites(s, original).sites;
    std::vector<int> chosen;
    for (int i = 0; i < int(sites.size()); i++) {
        unsigned b = sites[i].begin;
        if (sites[i].kind == Kind::param) { if (f.name.find("param") != std::string::npos) chosen.push_back(i); continue; }
        if ((b >= 5 && body.compare(b - 5, 5, "/*?*/") == 0) || body.compare(b, 11, "const /*?*/") == 0) chosen.push_back(i);
    }
    if (chosen.empty()) return;
    Case c{s, f, body, sites, original, of, {}, {}, {}};
    for (int i : c.prepare(chosen)) std::cout << f.name << ": " << sites[i].name << ": cannot be probed\n";
    for (auto& rules : opt.rules) {
        Request r;
        r.params = c.text.params;
        r.body = c.text.body;
        r.form = opt.form;
        r.rules = rules_named(rules);
        r.own_signature_open = c.opens_parameter();
        for (int i : c.chosen) r.is_value.push_back(sites[i].kind == Kind::value_targ);
        Outcome o = solve(s, r);
        int differ = 0;
        for (int n = 1; n <= opt.shuffles; n++) {
            r.seed = n;
            Outcome q = solve(s, r);
            for (size_t i = 0; i < o.holes.size(); i++) differ += Case::key(o.holes[i], c.ctx()) != Case::key(q.holes[i], c.ctx());
        }
        for (size_t i = 0; i < o.holes.size(); i++) {
            auto& a = o.holes[i];
            auto& x = sites[c.chosen[i]];
            std::cout << rules << " " << f.name << " " << kind_name(x.kind) << " " << x.name << ": " << state_name(a.state);
            if (!a.value.empty()) std::cout << " " << a.value;
            if (!a.type.isNull()) std::cout << " " << type_text(a.type, c.ctx());
            std::set<std::string> t;
            for (auto q : a.offers) t.insert(type_text(q, c.ctx()));
            if (a.state != State::solved && !a.shape.empty()) std::cout << " " << a.shape;
            for (auto& q : t) std::cout << " | " << q;
            std::cout << (a.state == State::solved ? c.exact(a, c.chosen[i]) ? " [as written]" : " [not as written]" : "");
            if (getenv("WHY") && !a.from.empty()) std::cout << " (" << a.from << ")";
            std::cout << "\n";
        }
        if (differ) std::cout << rules << " " << f.name << " ORDER MATTERS in " << differ << " places\n";
        if (getenv("STATS")) std::cout << rules << " " << f.name << " " << o.ms << " ms, " << o.rounds << " rounds, " << o.probes << " probes, " << o.questions << " questions\n";
    }
    std::cout.flush();
}

std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> r;
    std::stringstream in(s);
    for (std::string x; std::getline(in, x, ',');) r.push_back(x);
    return r;
}

}

int main(int argc, char** argv) {
    if (argc < 3) { std::cerr << "resolve list|run|marked [options] ROOT.. -- CLANG_ARGS\n"; return 2; }
    std::string mode = argv[1];
    int i = 2;
    for (; i < argc && std::string(argv[i]) != "--"; i++) {
        std::string a = argv[i];
        if (a == "--rules") opt.rules = split(argv[++i]);
        else if (a == "--form") opt.form = std::string(argv[++i]) == "generic" ? ProbeForm::generic : ProbeForm::plain;
        else if (a == "--shuffles") opt.shuffles = atoi(argv[++i]);
        else if (a == "--jobs") opt.jobs = atoi(argv[++i]);
        else if (a == "--out") opt.out = argv[++i];
        else if (a == "--only") opt.only = argv[++i];
        else if (a == "--runs") { opt.runs.clear(); for (auto& x : split(argv[++i])) opt.runs.push_back(atoi(x.c_str())); }
        else if (a == "--skip-files") { for (auto& x : split(argv[++i])) opt.args.push_back(x); }
        else opt.roots.push_back(a);
    }
    std::vector<std::string> skip = opt.args;
    opt.args.assign(argv + std::min(i + 1, argc), argv + argc);
    bool parsed = false;
    auto all = discover(opt.args, opt.roots, parsed);
    if (mode == "list") {
        for (auto& f : all) std::cout << f.file << "\t" << f.line << "\t" << f.lines << "\t" << f.name << "\t" << (f.skip.empty() ? "ok" : f.skip) << "\n";
        return !parsed;
    }
    if (!parsed) { std::cerr << "does not parse: " << opt.args.back() << "\n"; return 1; }
    out_fd = open(opt.out.c_str(), O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (pipe(tokens)) return 3;
    for (int k = 0; k < opt.jobs; k++) give();
    std::set<int> wanted;
    for (int k = 0; k < int(all.size()); k++) {
        bool skipped = false;
        for (auto& x : skip) skipped |= all[k].file == x;
        if (skipped) continue;
        if (!all[k].skip.empty()) { if (mode != "marked") row({"N", place(all[k]), all[k].name, all[k].skip, ""}); continue; }
        if (opt.only.empty() || all[k].name.find(opt.only) != std::string::npos) wanted.insert(k);
    }
    std::vector<pid_t> kids;
    bool ok = run(opt.args, all, wanted, [&](Service& s, const FnInfo& f, const std::string& body) {
        if (mode == "marked") {
            std::cout.flush();
            if (getenv("NOFORK")) { marked(s, f, body); return; }
            pid_t pid = fork();
            if (!pid) { marked(s, f, body); std::cout.flush(); _exit(0); }
            int st;
            waitpid(pid, &st, 0);
            if (!WIFEXITED(st)) std::cout << f.name << ": crashed\n";
            return;
        }
        while (int(kids.size()) >= opt.jobs * 2) {
            int st;
            pid_t d = wait(&st);
            std::erase(kids, d);
        }
        pid_t pid = fork();
        if (!pid) { function(s, f, body); _exit(0); }
        kids.push_back(pid);
    });
    int st;
    while (wait(&st) > 0) if (!WIFEXITED(st)) row({"C", "0", "function worker crashed", "", "", ""});
    (void)ok;
    return 0;
}
