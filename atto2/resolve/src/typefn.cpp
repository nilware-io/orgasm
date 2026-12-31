#include "typefn.h"
#include "clang/AST/DeclTemplate.h"
#include "clang/Sema/TemplateDeduction.h"
#include <memory>
#include <random>

using namespace clang;

namespace atto {
namespace {

struct Term;
using T = Term*;

struct Term {
    enum Tag { var, app, atom, number, cons, nil } tag;
    int id = 0;                      // var
    T bound = nullptr;
    const void* what = nullptr;      // app: a template or one of the marks below; atom: a type or a template
    std::vector<T> args;             // app; cons: head and tail
    long n = 0;
};

// Marks for the type constructors that are no templates.
const char k_const = 0, k_volatile = 0, k_ptr = 0, k_lref = 0, k_rref = 0, k_array = 0, k_unbounded = 0, k_function = 0;

struct Env {
    unsigned depth = 0;
    std::map<unsigned, T> params;
    int pack = -1;                   // the pack that a map runs over, bound to one element
    T element = nullptr;
    bool natural = false;            // inside the value of an unsigned constant: nothing below zero
};

struct Goal {
    enum Kind { call, add, mul, length, map, never } kind;
    T a = nullptr, b = nullptr, r = nullptr;
    std::string name;                // call: member; a: the class
    QualType pattern;                // map
    Env env;
    unsigned pack = 0;
    bool natural = false;            // unsigned arithmetic: nothing below zero
};

struct Fail {};

struct Machine {
    Sema& s;
    ASTContext& c;
    SourceLocation at;
    std::vector<std::unique_ptr<Term>> pool;
    std::vector<T> trail;
    std::map<int, T> holes;          // type hole i, value hole 1000 + i
    int next = 0, steps = 0;
    bool failed = false;             // no exceptions in this build of Clang

    Machine(Sema& x, SourceLocation l) : s(x), c(x.getASTContext()), at(l) {}

    T make(Term::Tag t) {
        pool.push_back(std::make_unique<Term>());
        pool.back()->tag = t;
        return pool.back().get();
    }
    T fresh() { T t = make(Term::var); t->id = ++next; return t; }
    T num(long n) { T t = make(Term::number); t->n = n; return t; }
    T atom(const void* p) { T t = make(Term::atom); t->what = p; return t; }
    T template_atom(const void* p) { T t = atom(p); t->n = 1; return t; }
    T nil() { return make(Term::nil); }
    T cons(T a, T b) { T t = make(Term::cons); t->args = {a, b}; return t; }
    T app(const void* f, std::vector<T> a) { T t = make(Term::app); t->what = f; t->args = std::move(a); return t; }
    T hole(int i) { auto& t = holes[i]; if (!t) t = fresh(); return t; }
    static T walk(T t) { while (t->tag == Term::var && t->bound) t = t->bound; return t; }

    // ─── From Clang ───

    T type(QualType t, Env& e, std::vector<Goal>& out) {
        t = c.getCanonicalType(t);
        if (t.isConstQualified()) { t.removeLocalConst(); return app(&k_const, {type(t, e, out)}); }
        if (t.isVolatileQualified()) { t.removeLocalVolatile(); return app(&k_volatile, {type(t, e, out)}); }
        const Type* p = t.getTypePtr();
        if (auto* x = dyn_cast<TemplateTypeParmType>(p)) {
            if (x->getDepth() == 40) return hole(x->getIndex());
            if (x->getDepth() == e.depth) {
                if (int(x->getIndex()) == e.pack) return e.element;
                if (auto i = e.params.find(x->getIndex()); i != e.params.end()) return i->second;
            }
            return unknown(out);
        }
        if (auto* x = dyn_cast<PointerType>(p)) return app(&k_ptr, {type(x->getPointeeType(), e, out)});
        if (auto* x = dyn_cast<LValueReferenceType>(p)) return app(&k_lref, {type(x->getPointeeType(), e, out)});
        if (auto* x = dyn_cast<RValueReferenceType>(p)) return app(&k_rref, {type(x->getPointeeType(), e, out)});
        if (auto* x = dyn_cast<ConstantArrayType>(p)) return app(&k_array, {type(x->getElementType(), e, out), num(x->getZExtSize())});
        if (auto* x = dyn_cast<DependentSizedArrayType>(p)) return app(&k_array, {type(x->getElementType(), e, out), x->getSizeExpr() ? expr(x->getSizeExpr(), e, out) : unknown(out)});
        if (auto* x = dyn_cast<IncompleteArrayType>(p)) return app(&k_unbounded, {type(x->getElementType(), e, out)});
        if (auto* x = dyn_cast<TemplateSpecializationType>(p)) {
            auto* d = x->getTemplateName().getAsTemplateDecl();
            if (!d) return unknown(out);
            return app(d->getCanonicalDecl(), {list(x->template_arguments(), e, out)});
        }
        if (auto* x = dyn_cast<InjectedClassNameType>(p)) {
            if (auto* d = x->getDecl()->getDescribedClassTemplate()) return app(d->getCanonicalDecl(), {list(d->getInjectedTemplateArgs(c), e, out)});
            return unknown(out);
        }
        if (auto* x = dyn_cast<DependentNameType>(p)) {
            auto q = x->getQualifier();
            if (q.getKind() != NestedNameSpecifier::Kind::Type || !x->getIdentifier()) return unknown(out);
            return member(QualType(q.getAsType(), 0), x->getIdentifier()->getName().str(), e, out);
        }
        if (auto* d = t->getAsCXXRecordDecl())
            if (auto* x = dyn_cast<ClassTemplateSpecializationDecl>(d)) return app(x->getSpecializedTemplate()->getCanonicalDecl(), {list(x->getTemplateArgs().asArray(), e, out)});
        if (t->isDependentType()) return unknown(out);
        return atom(p);
    }

    T unknown(std::vector<Goal>& out) {
        Goal g{Goal::never};
        g.r = fresh();
        out.push_back(g);
        return g.r;
    }
    T member(QualType of, const std::string& name, Env& e, std::vector<Goal>& out) {
        Goal g{Goal::call};
        g.a = type(of, e, out);
        g.name = name;
        g.r = fresh();
        out.push_back(g);
        return g.r;
    }

    T list(ArrayRef<TemplateArgument> a, Env& e, std::vector<Goal>& out) {
        T r = nil();
        for (size_t i = a.size(); i-- > 0;) {
            auto& x = a[i];
            if (x.getKind() == TemplateArgument::Pack) {
                std::vector<TemplateArgument> v(x.pack_begin(), x.pack_end());
                if (i + 1 == a.size()) r = list(v, e, out);
                else for (size_t j = v.size(); j-- > 0;) r = cons(argument(v[j], e, out), r);
                continue;
            }
            if (x.isPackExpansion()) {
                if (i + 1 != a.size()) return unknown(out);
                r = expansion(x, e, out);
                continue;
            }
            r = cons(argument(x, e, out), r);
        }
        return r;
    }
    T expansion(const TemplateArgument& x, Env& e, std::vector<Goal>& out) {
        if (x.getKind() != TemplateArgument::Type) {
            auto* d = x.getKind() == TemplateArgument::Expression ? dyn_cast<DeclRefExpr>(cast<PackExpansionExpr>(x.getAsExpr())->getPattern()) : nullptr;
            auto* n = d ? dyn_cast<NonTypeTemplateParmDecl>(d->getDecl()) : nullptr;
            if (n && n->getDepth() == e.depth && e.params.count(n->getIndex())) return e.params[n->getIndex()];
            return unknown(out);
        }
        QualType p = c.getCanonicalType(cast<PackExpansionType>(x.getAsType().getCanonicalType())->getPattern());
        if (auto* t = dyn_cast<TemplateTypeParmType>(p.getTypePtr()); t && !p.hasQualifiers() && t->getDepth() == e.depth && e.params.count(t->getIndex())) return e.params[t->getIndex()];
        // `vector<T>...`: one pack, one pattern
        SmallVector<UnexpandedParameterPack, 2> packs;
        s.collectUnexpandedParameterPacks(p, packs);
        int which = -1;
        for (auto& u : packs) {
            auto* t = u.first.dyn_cast<const TemplateTypeParmType*>();
            if (!t || t->getDepth() != e.depth || (which >= 0 && which != int(t->getIndex()))) return unknown(out);
            which = t->getIndex();
        }
        if (which < 0 || !e.params.count(which)) return unknown(out);
        Goal g{Goal::map};
        g.a = e.params[which];
        g.pattern = p;
        g.env = e;
        g.pack = which;
        g.r = fresh();
        out.push_back(g);
        return g.r;
    }
    T argument(const TemplateArgument& x, Env& e, std::vector<Goal>& out) {
        switch (x.getKind()) {
        case TemplateArgument::Type: return type(x.getAsType(), e, out);
        case TemplateArgument::Integral: return num(x.getAsIntegral().getExtValue());
        case TemplateArgument::Expression: return expr(x.getAsExpr(), e, out);
        case TemplateArgument::Template: return x.getAsTemplate().getAsTemplateDecl() ? template_atom(x.getAsTemplate().getAsTemplateDecl()->getCanonicalDecl()) : unknown(out);
        default: return unknown(out);
        }
    }

    T expr(Expr* x, Env& e, std::vector<Goal>& out) {
        x = x->IgnoreParenImpCasts();
        if (auto* k = dyn_cast<ConstantExpr>(x)) x = k->getSubExpr()->IgnoreParenImpCasts();
        if (auto* k = dyn_cast<SubstNonTypeTemplateParmExpr>(x)) return expr(k->getReplacement(), e, out);
        if (!x->isValueDependent() && !x->isTypeDependent()) {
            Expr::EvalResult r;
            return x->EvaluateAsInt(r, c) ? num(r.Val.getInt().getExtValue()) : unknown(out);
        }
        if (auto* d = dyn_cast<DeclRefExpr>(x)) {
            if (auto* n = dyn_cast<NonTypeTemplateParmDecl>(d->getDecl())) {
                if (n->getDepth() == 40) return hole(1000 + n->getIndex());
                if (n->getDepth() == e.depth && e.params.count(n->getIndex())) return e.params[n->getIndex()];
            }
            return unknown(out);
        }
        if (auto* d = dyn_cast<DependentScopeDeclRefExpr>(x)) {
            auto q = d->getQualifier();
            if (q.getKind() != NestedNameSpecifier::Kind::Type || !d->getDeclName().isIdentifier()) return unknown(out);
            return member(QualType(q.getAsType(), 0), d->getDeclName().getAsString(), e, out);
        }
        if (auto* k = dyn_cast<SizeOfPackExpr>(x); k && k->isValueDependent()) {
            unsigned i = 0;
            if (auto* t = dyn_cast<TemplateTypeParmDecl>(k->getPack())) { if (t->getDepth() != e.depth) return unknown(out); i = t->getIndex(); }
            else if (auto* n = dyn_cast<NonTypeTemplateParmDecl>(k->getPack())) { if (n->getDepth() != e.depth) return unknown(out); i = n->getIndex(); }
            else return unknown(out);
            if (!e.params.count(i)) return unknown(out);
            Goal g{Goal::length};
            g.a = e.params[i];
            g.r = fresh();
            out.push_back(g);
            return g.r;
        }
        if (auto* b = dyn_cast<BinaryOperator>(x)) {
            if (b->getOpcode() != BO_Add && b->getOpcode() != BO_Sub && b->getOpcode() != BO_Mul) return unknown(out);
            T l = expr(b->getLHS(), e, out), r = expr(b->getRHS(), e, out), q = fresh();
            Goal g{b->getOpcode() == BO_Mul ? Goal::mul : Goal::add};
            g.natural = e.natural || b->getType()->isUnsignedIntegerType() || b->getLHS()->getType()->isUnsignedIntegerType() || b->getRHS()->getType()->isUnsignedIntegerType();
            if (b->getOpcode() == BO_Sub) { g.a = q; g.b = r; g.r = l; }     // l - r = q  is  q + r = l
            else { g.a = l; g.b = r; g.r = q; }
            out.push_back(g);
            return q;
        }
        return unknown(out);
    }

    // ─── Unification ───

    bool occurs(T v, T t) {
        t = walk(t);
        if (t == v) return true;
        for (T a : t->args) if (occurs(v, a)) return true;
        return false;
    }
    bool bind(T v, T t) {
        if (occurs(v, t)) return false;
        v->bound = t;
        trail.push_back(v);
        return true;
    }
    bool unify(T a, T b) {
        a = walk(a);
        b = walk(b);
        if (a == b) return true;
        if (a->tag == Term::var) return bind(a, b);
        if (b->tag == Term::var) return bind(b, a);
        if (a->tag != b->tag || a->what != b->what || a->n != b->n || a->args.size() != b->args.size()) return false;
        for (size_t i = 0; i < a->args.size(); i++) if (!unify(a->args[i], b->args[i])) return false;
        return true;
    }
    void undo(size_t n) { while (trail.size() > n) { trail.back()->bound = nullptr; trail.pop_back(); } }

    // ─── Arms ───

    struct Arm { CXXRecordDecl* d; int rank; };      // rank 0: primary, 1: partial, 2: full specialisation

    std::vector<Arm> arms_of(const ClassTemplateDecl* cd) {
        auto* t = const_cast<ClassTemplateDecl*>(cd);
        std::vector<Arm> r;
        if (auto* p = t->getTemplatedDecl()->getDefinition()) r.push_back({p, 0});
        SmallVector<ClassTemplatePartialSpecializationDecl*, 8> ps;
        t->getPartialSpecializations(ps);
        for (auto* p : ps) if (auto* d = p->getDefinition()) r.push_back({cast<CXXRecordDecl>(d), 1});
        for (auto* p : t->specializations())
            if (p->getSpecializationKind() == TSK_ExplicitSpecialization) if (auto* d = p->getDefinition()) r.push_back({cast<CXXRecordDecl>(d), 2});
        return r;
    }

    // Unifies head and body of one arm with the call. False: this arm cannot give the result.
    bool enter(const Arm& arm, const Goal& g, std::vector<Goal>& out, bool* exact_head = nullptr) {
        Env e;
        T call = walk(g.a);
        int before = next;
        std::vector<Goal> head;
        T h;
        if (arm.rank == 0) {
            auto* t = arm.d->getDescribedClassTemplate();
            e.depth = t->getTemplateParameters()->getDepth();
            params(t->getTemplateParameters(), e);
            h = list(t->getInjectedTemplateArgs(c), e, head);
        } else if (arm.rank == 1) {
            auto* p = cast<ClassTemplatePartialSpecializationDecl>(arm.d);
            e.depth = p->getTemplateParameters()->getDepth();
            params(p->getTemplateParameters(), e);
            h = list(p->getTemplateArgs().asArray(), e, head);
        } else h = list(cast<ClassTemplateSpecializationDecl>(arm.d)->getTemplateArgs().asArray(), e, head);
        size_t mark = trail.size();
        if (!unify(h, call->args[0])) return false;
        if (exact_head) {
            *exact_head = head.empty();
            for (size_t i = mark; i < trail.size(); i++) if (trail[i]->id <= before) *exact_head = false;
        }
        for (auto& x : head) out.push_back(x);
        return body(arm.d, g, e, out);
    }
    void params(TemplateParameterList* l, Env& e) {
        for (unsigned i = 0; i < l->size(); i++) e.params[i] = fresh();
    }
    bool body(CXXRecordDecl* d, const Goal& g, Env& e, std::vector<Goal>& out) {
        for (auto* x : d->decls()) {
            auto* n = dyn_cast<NamedDecl>(x);
            if (!n || !n->getIdentifier() || n->getName() != g.name) continue;
            if (auto* t = dyn_cast<TypedefNameDecl>(n)) return unify(g.r, type(t->getUnderlyingType(), e, out));
            if (auto* v = dyn_cast<VarDecl>(n)) {
                const VarDecl* def = nullptr;
                e.natural = v->getType()->isUnsignedIntegerType();
                if (auto* i = v->getAnyInitializer(def)) return unify(g.r, expr(const_cast<Expr*>(i), e, out));
                unify(g.r, unknown(out));
                return true;
            }
            unify(g.r, unknown(out));
            return true;
        }
        for (auto& b : d->bases()) {
            Goal q = g;
            q.a = type(b.getType(), e, out);
            if (walk(q.a)->tag != Term::app) { out.push_back(q); return true; }
            out.push_back(q);
            return true;     // the first base decides; a name in a later base is not looked for
        }
        return false;
    }

    // Which arms can still give the result, looking `depth` calls ahead. An arm that is less special than one that
    // matches for certain is out.
    std::vector<Arm> possible(const Goal& g, int depth) {
        T f = walk(g.a);
        std::vector<Arm> r;
        if (f->tag != Term::app || !isa_template(f->what)) return r;
        bool certain = false;
        std::vector<Arm> all = arms_of(static_cast<const ClassTemplateDecl*>(f->what));
        std::vector<std::pair<Arm, bool>> ok;
        for (auto& a : all) {
            size_t mark = trail.size();
            std::vector<Goal> sub;
            bool exact = false;
            bool fits = enter(a, g, sub, &exact);
            // the head may match for certain and the body still be wrong: then no other arm can be meant either
            if (exact && a.rank) certain = true;
            if (fits) fits = ahead(sub, depth);
            undo(mark);
            if (fits) ok.push_back({a, exact});
        }
        for (auto& [a, exact] : ok) if (!certain || exact) if (!(certain && a.rank == 0)) r.push_back(a);
        return r;
    }
    // False if the goals of an arm cannot all hold. A goal with a single arm is entered, so that what it says reaches
    // the others; this is undone by the caller.
    bool ahead(std::vector<Goal> goals, int depth) {
        for (int turn = 0; turn <= depth; turn++) {
            std::vector<Goal> keep;
            bool moved = false;
            for (auto& q : goals) {
                if (++steps > limit) return true;
                size_t mark = trail.size();
                done = false;
                if (primitive(q)) { if (!step(q)) return false; }
                else if (q.kind == Goal::call && depth && walk(q.a)->tag == Term::app && isa_template(walk(q.a)->what) && has_arms(q)) {
                    auto a = possible(q, depth - 1);
                    if (a.empty()) return false;
                    if (a.size() == 1 && turn < depth) {
                        if (!enter(a[0], q, keep)) return false;
                        moved = done = true;
                    }
                }
                moved |= done || trail.size() > mark;
                if (!done) keep.push_back(q);
            }
            goals = keep;
            if (!moved) break;
        }
        return true;
    }
    bool has_arms(const Goal& g) { return !arms_of(static_cast<const ClassTemplateDecl*>(walk(g.a)->what)).empty(); }
    static bool isa_template(const void* p) {
        for (auto* k : {&k_const, &k_volatile, &k_ptr, &k_lref, &k_rref, &k_array, &k_unbounded, &k_function}) if (p == k) return false;
        return isa<ClassTemplateDecl>(static_cast<const Decl*>(p));
    }

    // ─── Primitive goals ───

    static bool primitive(const Goal& g) { return g.kind == Goal::add || g.kind == Goal::mul || g.kind == Goal::length; }
    bool done = false;
    // False: impossible. `done` tells whether the goal is finished.
    bool step(const Goal& g) {
        done = false;
        if (g.kind == Goal::length) {
            long n = 0;
            T l = walk(g.a);
            while (l->tag == Term::cons) { n++; l = walk(l->args[1]); }
            T r = walk(g.r);
            if (l->tag == Term::nil) { done = true; return unify(r, num(n)); }
            if (r->tag != Term::number) return true;
            if (r->n < n) return false;
            T tail = nil();
            for (long i = n; i < r->n; i++) tail = cons(fresh(), tail);
            done = true;
            return unify(l, tail);
        }
        T a = walk(g.a), b = walk(g.b), r = walk(g.r);
        bool ka = a->tag == Term::number, kb = b->tag == Term::number, kr = r->tag == Term::number;
        if (ka + kb + kr < 2) return true;
        if (g.kind == Goal::add) {
            if (g.natural && kr && ((ka && r->n < a->n) || (kb && r->n < b->n))) return false;
            done = true;
            return ka && kb ? unify(r, num(a->n + b->n)) : ka ? unify(b, num(r->n - a->n)) : unify(a, num(r->n - b->n));
        }
        if (ka && kb) { done = true; return unify(r, num(a->n * b->n)); }
        long k = ka ? a->n : b->n;
        if (k == 0) return r->n == 0;
        if (r->n % k) return false;
        done = true;
        return unify(ka ? b : a, num(r->n / k));
    }
    bool step_map(const Goal& g, std::vector<Goal>& out) {
        done = false;
        T a = walk(g.a), r = walk(g.r);
        if (a->tag == Term::var && r->tag == Term::var) return true;
        done = true;
        if (a->tag == Term::nil || r->tag == Term::nil) return unify(a, r);
        T x = fresh(), rest = fresh(), y = fresh();
        T to = fresh();
        if (!unify(a, cons(x, rest)) || !unify(r, cons(y, to))) return false;
        Env e = g.env;
        e.pack = g.pack;
        e.element = x;
        if (!unify(y, type(g.pattern, e, out))) return false;
        Goal n = g;
        n.a = rest;
        n.r = to;
        out.push_back(n);
        return true;
    }

    // ─── Run ───

    static constexpr int limit = 20000;

    bool run(std::vector<Goal> goals, std::mt19937* rng) {
        for (int round = 0; round < 400; round++) {
            if (rng) std::shuffle(goals.begin(), goals.end(), *rng);
            bool moved = false;
            std::vector<Goal> keep;
            for (auto& g : goals) {
                if (++steps > limit) return true;
                size_t mark = trail.size();
                done = false;
                std::vector<Goal> more;
                if (g.kind == Goal::never) continue;
                if (primitive(g)) { if (!step(g)) return false; }
                else if (g.kind == Goal::map) { if (!step_map(g, more)) return false; }
                else {
                    T f = walk(g.a);
                    if (f->tag == Term::app && isa_template(f->what) && has_arms(g)) {
                        auto a = possible(g, 2);
                        if (a.empty()) return false;
                        if (a.size() == 1) {
                            if (!enter(a[0], g, more)) return false;
                            done = true;
                        }
                    }
                }
                moved |= done || trail.size() > mark;
                if (!done) keep.push_back(g);
                keep.insert(keep.end(), more.begin(), more.end());
            }
            goals = keep;
            if (!moved) break;
        }
        return true;
    }

    // ─── Back to Clang ───

    bool ground(T t) {
        t = walk(t);
        if (t->tag == Term::var) return false;
        for (T a : t->args) if (!ground(a)) return false;
        return true;
    }
    std::string show(T t) {
        t = walk(t);
        switch (t->tag) {
        case Term::var: return "?";
        case Term::number: return std::to_string(t->n);
        case Term::atom: return t->n ? "a template" : QualType(static_cast<const Type*>(t->what), 0).getAsString(c.getPrintingPolicy());
        case Term::nil: return "";
        case Term::cons: {
            T r = walk(t->args[1]);
            return show(t->args[0]) + (r->tag == Term::nil ? "" : r->tag == Term::var ? ", ?.." : ", " + show(r));
        }
        case Term::app:
            if (t->what == &k_ptr) return show(t->args[0]) + "*";
            if (t->what == &k_const) return "const " + show(t->args[0]);
            if (t->what == &k_lref) return show(t->args[0]) + "&";
            if (t->what == &k_rref) return show(t->args[0]) + "&&";
            if (!isa_template(t->what)) return "?[]";
            return static_cast<const ClassTemplateDecl*>(t->what)->getNameAsString() + "<" + (walk(t->args[0])->tag == Term::var ? "?.." : show(t->args[0])) + ">";
        }
        return "?";
    }
    QualType back(T t) {
        t = walk(t);
        if (t->tag == Term::atom) return t->n ? QualType() : QualType(static_cast<const Type*>(t->what), 0);
        if (t->tag != Term::app) return {};
        if (!isa_template(t->what)) {
            QualType x = back(t->args[0]);
            if (x.isNull()) return {};
            if (t->what == &k_const) return x.withConst();
            if (t->what == &k_volatile) return x.withVolatile();
            if (t->what == &k_ptr) return c.getPointerType(x);
            if (t->what == &k_lref) return c.getLValueReferenceType(x);
            if (t->what == &k_rref) return c.getRValueReferenceType(x);
            if (t->what == &k_array) return c.getConstantArrayType(x, llvm::APInt(64, walk(t->args[1])->n), nullptr, ArraySizeModifier::Normal, 0);
            return {};
        }
        auto* d = const_cast<ClassTemplateDecl*>(static_cast<const ClassTemplateDecl*>(t->what));
        TemplateArgumentListInfo l(at, at);
        for (T a = walk(t->args[0]); a->tag == Term::cons; a = walk(a->args[1])) {
            T x = walk(a->args[0]);
            if (x->tag == Term::number) {
                Expr* v = IntegerLiteral::Create(c, llvm::APInt(64, x->n, true), c.LongTy, at);
                l.addArgument(TemplateArgumentLoc(TemplateArgument(v, false), v));
            } else if (x->tag == Term::atom && x->n) return {};
            else {
                QualType q = back(x);
                if (q.isNull()) return {};
                l.addArgument(TemplateArgumentLoc(TemplateArgument(q), c.getTrivialTypeSourceInfo(q, at)));
            }
        }
        return s.CheckTemplateIdType(ElaboratedTypeKeyword::None, TemplateName(d), at, l, nullptr, false);
    }
};

}

TypeResult solve_types(Sema& s, SourceLocation at, const std::vector<TypeGoal>& goals, unsigned seed) {
    TypeResult r;
    Machine m(s, at);
    std::vector<Goal> gs;
    Env none;
    none.depth = 1000;
    for (auto& g : goals) {
        T call = g.value ? m.expr(g.value, none, gs) : m.type(g.call, none, gs);
        T want = g.value ? m.num(g.number) : m.type(g.type, none, gs);
        if (!m.unify(call, want)) { r.conflict = true; return r; }
    }
    std::mt19937 rng(seed);
    r.conflict = !m.run(gs, seed ? &rng : nullptr);
    r.steps = m.steps;
    if (r.conflict || m.steps > Machine::limit) return r;
    for (auto& [i, t] : m.holes) {
        TypeAnswer a{i >= 1000 ? i - 1000 : i, {}, "", ""};
        T v = Machine::walk(t);
        if (v->tag == Term::var) continue;
        if (i >= 1000) { if (v->tag == Term::number) a.value = std::to_string(v->n); }
        else if (m.ground(v)) a.type = m.back(v);
        if (a.value.empty() && a.type.isNull()) a.shape = m.show(v);
        r.answers.push_back(a);
    }
    return r;
}

}
