// resolve list   ROOT.. -- CLANG_ARGS                        functions with a body
// resolve run    [options] ROOT.. -- CLANG_ARGS              the erasure runs, one tab-separated row per hole
// resolve markers ROOT.. -- CLANG_ARGS                       every marker of strict text: file, offsets, expression
// resolve marked [options] FILE -- CLANG_ARGS                erase only what is marked /*?*/, print the answers
#include "erase.h"
#include "marks.h"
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

// ─── Strict text ───

// How the solver gets the text: today's (design, tuned, repaired), or strict with some or all of the markers (resolve/STRICT_RULE.md, 6.2).
struct Variant {
    std::string rules = "repaired";
    Text::Reading reading = Text::strict;
    bool trust = false;                 // an operand without a marker says the other type, as in the first two freezes
    bool check = true, target = false, source = false, linked = false;
    int forget = 0;                     // 1: every marker whose presence depends on a hole, 10: a tenth of them
};
Variant variant(const std::string& name) {
    Variant v;
    if (name == "bare") return v;
    if (name == "trusting") { v.trust = true; return v; }
    if (name == "target") { v.target = true; return v; }
    if (name == "source") { v.target = v.source = true; return v; }
    if (name == "linked") { v.linked = true; return v; }
    if (name == "nocheck") { v.check = false; return v; }
    if (name == "forgotten") { v.forget = 1; return v; }
    if (name == "forgotten10") { v.forget = 10; return v; }
    if (name == "known") { v.reading = Text::partly; return v; }
    v.reading = Text::plain;
    v.rules = name;
    return v;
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
    std::vector<Edge> truth_edges, open_edges;       // of the original program, and with the holes open
    std::vector<const Type*> open_types;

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
        truth_edges = edges(s, p);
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

    void open_up() {
        Probe p = open_probe(s, request(variant("repaired")));
        open_edges = edges(s, p);
        open_types = p.hole_types;
    }

    // What the finished text says about each hole: the places it stands at that want one type, and how many are marked.
    std::vector<std::string> evidence() {
        std::vector<std::set<std::string>> at(chosen.size());
        auto truth = decided(truth_edges);
        for (auto& e : open_edges)
            for (auto t : {e.from, e.receiver}) {
                int h = hole(t);
                if (h < 0 || !e.fixed) continue;
                auto i = truth.find(e.at);
                at[h].insert(std::string(!e.text || i == truth.end() ? "hidden " : i->second ? "marked " : "exact ") + e.role);
            }
        std::vector<std::string> r;
        for (auto& a : at) { std::string s; for (auto& x : a) s += (s.empty() ? "" : ", ") + x; r.push_back(s); }
        return r;
    }
    int hole(QualType t) const {
        if (t.isNull()) return -1;
        const Type* q = ctx().getCanonicalType(t.getNonReferenceType().getUnqualifiedType()).getTypePtr();
        for (size_t i = 0; i < open_types.size(); i++) if (open_types[i] && open_types[i] == q) return i;
        return -1;
    }

    // The markers of the original program, as the text of this variant has them. Only here does the type that was erased
    // reach the text: as presence, or as a name in the variants that write one.
    Text strict_text(const Variant& v) {
        Text t;
        t.reading = v.reading;
        t.check = v.check;
        auto open = decided(open_edges);
        std::set<Span> typed;                  // Clang knows the receiver while the holes are open
        for (auto& e : open_edges)
            if (e.text && !e.receiver.isNull() && !e.receiver->isDependentType() && !e.receiver->isUndeducedType() && strcmp(e.role, "operand") && strcmp(e.role, "arm")) typed.insert(e.at);
        for (auto& [at, marked] : open) t.known.insert(at);
        for (auto& e : truth_edges) {
            if (!e.text || !e.marked) continue;
            bool depends = !open.count(e.at);
            if (depends && v.reading == Text::partly) continue;
            if (depends && v.forget && (v.forget == 1 || (e.at.first * 2654435761u + f.line * 40503u) / 7 % v.forget == 0)) continue;
            Mark m;
            if (v.target || (v.linked && typed.count(e.at))) m.target = e.to;
            if (v.source) m.source = e.from;
            t.marks[e.at] = m;
        }
        return t;
    }

    // Would the finished program have exactly the markers of the original?
    bool same_markers(const Probe& p) const { return decided(edges(s, p)) == decided(truth_edges); }

    struct Seen { bool compiles = false, strict = false; Facts facts; };
    Seen look(const std::vector<Meaning>& m) {
        Probe p = s.parse(text.params, text.body, m, ProbeForm::plain);
        Seen r;
        r.compiles = p.fn && p.errors.empty();
        if (r.compiles) r.facts = facts(s, p), r.strict = same_markers(p);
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

    Request request(const Variant& v) {
        Request r;
        r.params = text.params;
        r.body = text.body;
        r.form = opt.form;
        r.rules = rules_named(v.rules);
        r.rules.trust_operators = v.trust;
        r.own_signature_open = opens_parameter();
        for (int i : chosen) r.is_value.push_back(sites[i].kind == Kind::value_targ);
        if (v.reading != Text::plain) r.text = strict_text(v);
        return r;
    }

    // Is an applied answer right, and if not, what does it do to the program?
    struct Judge {
        Case& k;
        const Outcome& o;
        std::vector<Meaning> joint;
        std::optional<Seen> together;
        Judge(Case& c, const Outcome& x) : k(c), o(x), joint(c.truths()) {
            for (size_t i = 0; i < joint.size(); i++)
                if (o.holes[i].state == State::solved) { joint[i].type = o.holes[i].type; joint[i].value = o.holes[i].value; }
        }
        std::pair<std::string, const char*> verdict(size_t i) {
            auto& a = o.holes[i];
            if (a.state != State::solved) return {state_name(a.state), "-"};
            if (k.exact(a, k.chosen[i])) return {"exact", "-"};
            auto m = k.truths();
            m[i].type = a.type;
            m[i].value = a.value;
            Seen alone = k.look(m);
            if (!alone.compiles) {
                if (!together) together = k.look(joint);
                alone = *together;
            }
            if (!alone.compiles) return {"wrong_rejected", "-"};
            return {k.harm(alone.facts), alone.strict ? "passes" : "differs"};
        }
    };

    void run(int number, const std::string& rules, const std::vector<int>& want) {
        std::string tag = std::to_string(number);
        for (int i : prepare(want)) row({"X", tag, rules, place(f), kind_name(sites[i].kind), "probe changes the program", sites[i].name});
        if (chosen.empty()) return;
        Variant v = variant(rules);
        open_up();
        const auto said = evidence();
        Request r = request(v);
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
        Judge judge(*this, o);
        int solved = 0;
        for (size_t i = 0; i < chosen.size(); i++) {
            auto& x = sites[chosen[i]];
            auto& a = o.holes[i];
            auto [verdict, strict] = judge.verdict(i);
            std::string answer;
            if (a.state == State::solved) {
                solved++;
                answer = x.kind == Kind::value_targ ? a.value : type_text(a.type, ctx());
            } else {
                std::set<std::string> t;
                for (auto q : a.offers) t.insert(type_text(q, ctx()));
                for (auto& q : t) answer += (answer.empty() ? "" : " | ") + q;
                if (t.count(type_text(x.truth, ctx())) && a.state == State::several) verdict = "several_with_truth";
            }
            row({"H", tag, rules, place(f), f.name, kind_name(x.kind), x.internal ? "internal" : "other", x.name,
                 x.kind == Kind::value_targ ? x.value : type_text(x.truth, ctx()), verdict, answer, a.from, x.has_init ? "init" : "noinit", std::to_string(x.begin),
                 a.why_open, a.named ? "named" : "-", strict, said[i]});
        }
        char ms[32];
        snprintf(ms, sizeof ms, "%.3f", o.ms);
        row({"F", tag, rules, place(f), f.name, std::to_string(chosen.size()), std::to_string(solved), ms, std::to_string(o.rounds), std::to_string(o.probes),
             std::to_string(o.questions), std::to_string(differ), std::to_string(f.lines), o.limit ? "limit" : "ok"});
    }

    // One marker is forgotten, every other one is there. Is it noticed, and where?
    void mistakes(int number, const std::vector<int>& want) {
        std::string tag = std::to_string(number);
        prepare(want);
        if (chosen.empty()) return;
        open_up();
        Request r = request(variant("bare"));
        const Outcome before = solve(s, r);
        Judge first(*this, before);
        std::vector<std::string> was;
        for (size_t i = 0; i < chosen.size(); i++) was.push_back(first.verdict(i).first);
        auto open = decided(open_edges);
        auto old = [&](const Report& x) { return std::any_of(before.reports.begin(), before.reports.end(), [&](auto& y) { return x.at == y.at && x.hole == y.hole && x.what == y.what; }); };
        const Marks all = r.text.marks;
        for (auto& [at, mark] : all) {
            r.text.marks = all;
            r.text.marks.erase(at);
            std::set<int> near;                  // the holes on both ends of the forgotten marker
            for (auto& e : open_edges) if (e.text && e.at == at) for (auto t : {e.from, e.receiver}) if (int h = hole(t); h >= 0) near.insert(h);
            Outcome o = solve(s, r);
            Judge judge(*this, o);
            int wrong = 0, harmful = 0, lost = 0;
            std::string what;
            for (size_t i = 0; i < chosen.size(); i++) {
                if (key(o.holes[i], ctx()) == key(before.holes[i], ctx())) continue;
                std::string v = judge.verdict(i).first;
                if (v.rfind("wrong", 0) == 0) {
                    wrong++;
                    harmful += v == "wrong_value" || v == "wrong_overload" || v == "wrong_overload_value";
                    what += sites[chosen[i]].name + ": " + type_text(sites[chosen[i]].truth, ctx()) + " -> " + (o.holes[i].type.isNull() ? o.holes[i].value : type_text(o.holes[i].type, ctx())) + "; ";
                }
                lost += was[i] == "exact" && v != "exact";
            }
            bool here = false, by = false, elsewhere = false;
            for (auto& x : o.reports) if (!old(x)) (x.at == at.first ? here : near.count(x.hole) ? by : elsewhere) = true;
            row({"K", tag, place(f), f.name, text.body.substr(at.first, at.second - at.first), std::to_string(at.first), open.count(at) ? "known" : "depends", near.empty() ? "-" : "touches a hole",
                 here ? "at the place" : by ? "at the variable" : elsewhere ? "elsewhere" : "no report", wrong ? harmful ? "harmful" : "harmless" : "none wrong", std::to_string(lost), what});
        }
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

    std::vector<std::vector<int>> cases[8];
    std::vector<int> locals, all, drawn, plain_numbers;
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
        if (x.kind == Kind::local || x.kind == Kind::pin || x.kind == Kind::literal) drawn.push_back(i);
        if (x.kind == Kind::local || x.kind == Kind::pin) plain_numbers.push_back(i);
        all.push_back(i);
        end = x.end;
    }
    if (!locals.empty()) cases[2].push_back(locals);
    if (!all.empty()) cases[3].push_back(all);
    // a graph drawn by hand: no type of a local, a grab parameter or a number is written; or only the numbers are
    if (!drawn.empty()) cases[4].push_back(drawn), cases[6].push_back(drawn);
    if (!plain_numbers.empty()) cases[5].push_back(plain_numbers), cases[7].push_back(plain_numbers);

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
                        Case c{s, f, body, sites, original, of, {}, {}, {}, {}, {}, {}};
                        if (run == 1) c.control(list[q][0]);
                        if (run >= 6) c.mistakes(run, list[q]);
                        else for (auto& r : opt.rules) c.run(run, r, list[q]);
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
    Case c{s, f, body, sites, original, of, {}, {}, {}, {}, {}, {}};
    for (int i : c.prepare(chosen)) std::cout << f.name << ": " << sites[i].name << ": cannot be probed\n";
    for (auto& rules : opt.rules) {
        if (c.chosen.empty()) break;
        Variant v = variant(rules);
        if (v.reading != Text::plain) c.open_up();
        Request r = c.request(v);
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

void markers(Service& s, const FnInfo& f, const std::string& body) {
    std::string params = write_probe(s.function(), body, {}, {}).params;
    Probe p = s.parse(params, body, {}, ProbeForm::plain);
    if (!p.fn) return;
    for (auto& [at, marked] : decided(edges(s, p)))
        if (marked) std::cout << f.file << "\t" << f.begin + 1 + at.first << "\t" << f.begin + 1 + at.second << "\t" << std::regex_replace(body.substr(at.first, at.second - at.first), std::regex("\\s+"), " ") << "\n";
}

std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> r;
    std::stringstream in(s);
    for (std::string x; std::getline(in, x, ',');) r.push_back(x);
    return r;
}

}

int main(int argc, char** argv) {
    if (argc < 3) { std::cerr << "resolve list|run|marked|markers [options] ROOT.. -- CLANG_ARGS\n"; return 2; }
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
        if (!all[k].skip.empty()) { if (mode == "run") row({"N", place(all[k]), all[k].name, all[k].skip, ""}); continue; }
        if (opt.only.empty() || all[k].name.find(opt.only) != std::string::npos) wanted.insert(k);
    }
    std::vector<pid_t> kids;
    bool ok = run(opt.args, all, wanted, [&](Service& s, const FnInfo& f, const std::string& body) {
        if (mode == "markers") return markers(s, f, body);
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
