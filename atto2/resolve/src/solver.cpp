#include "solver.h"
#include "typefn.h"
#include "clang/Basic/SourceManager.h"
#include "clang/AST/DeclTemplate.h"
#include "clang/Sema/EnterExpressionEvaluationContext.h"
#include "clang/Sema/Lookup.h"
#include "clang/Sema/Overload.h"
#include "clang/Sema/ScopeInfo.h"
#include "clang/Sema/Template.h"
#include "clang/Sema/TemplateDeduction.h"
#include <chrono>

using namespace clang;

namespace atto {

Rules rules_named(const std::string& name) {
    Rules r;
    if (name == "design") return r;
    r.design = false;
    r.binds_references = name == "repaired";
    r.size_use_blocks_int = true;
    r.index_param_asks = false;
    r.shape_from_base = false;
    r.explicit_asks = r.shift_defaults = r.point_can_be_int = r.bool_promotes = r.reads_ask_float = r.operand_hints = false;
    return r;
}

const char* state_name(State s) {
    switch (s) {
    case State::open: return "open";
    case State::several: return "several";
    case State::conflict: return "conflict";
    case State::any_type: return "any_type";
    case State::solved: return "solved";
    }
    return "?";
}

namespace {

enum class Weight { init, use, floating, integer, hint };

struct Ask {
    QualType type;
    Weight weight;
    const char* why;
    unsigned at = 0;                               // strict text: where it is said
};

struct Hole {
    std::vector<Ask> asks;
    std::vector<std::vector<QualType>> options;    // one set per call that accepts several types
    std::set<int> pending;                         // holes that will ask later
    std::set<std::string> members;
    std::set<std::string> values;                  // answers for a value hole
    bool value_blocked = false;
    bool size_use = false;                         // compared with a container size
    bool literal = false, fractional = false, negative = false;
    llvm::APSInt number;
    double real = 0;
    std::string shape;                             // list<?, ?, ?>
    std::vector<QualType> maybe;                   // fits, but another type is as likely: offered only
    bool uninitialised = false;                    // `$_ x;`, or initialised as an array can be
    bool blocked = false;                          // the type decides the value and nothing says which
    bool pointed = false;                          // written with a decimal point
    bool read_float = false, wrote_float = false, own_hint = false, own_real = false;     // floating only through reads; a hint from an initialiser or assignment
    bool impossible = false;                       // a type function cannot give what is wanted
    int pin_of = -1;                               // index into grabs
    // strict text
    std::vector<Ask> exact, soft;                  // soft: an operator that a class or a pointer could have as well
    std::vector<std::vector<QualType>> either;     // T* or const T*
    std::vector<std::vector<QualType>> soft_either;    // the same from an operator
    std::vector<std::vector<QualType>> overloads;  // one of these, exactly
    bool index = false;                            // an index without a marker: a number, not a class
    bool reference = false;                        // `$_& p`: what goes to a T* can be an array
    bool numeric = false;                          // converted from or to a number; a class can be that too
    bool assigned = false, structured = false, pointer = false;     // not an array; not a number; a raw pointer
    int marked = 0;
    bool named = false;
};

struct Grab {
    LambdaExpr* fn;
    CallExpr* call;                                // the call that receives it, if any
    unsigned at;
    bool signature = false;                        // the receiver declares what it passes
};

struct Collector {
    Service& svc;
    Sema& s;
    ASTContext& c;
    const Probe& p;
    const Rules& rules;
    std::vector<Hole> holes;
    std::vector<Grab> grabs;
    std::vector<TypeGoal> type_goals;
    std::vector<std::function<void()>> work;
    std::map<const Expr*, Expr*> known_memo;
    std::map<const Expr*, QualType> type_memo;
    std::set<const Expr*> busy;
    int questions = 0;
    bool own_signature_open = false;
    const Text* text;
    Places places;
    SourceLocation loc;

    Collector(Service& x, const Probe& q, const Rules& r, size_t n, const Text& t)
        : svc(x), s(x.sema()), c(s.getASTContext()), p(q), rules(r), holes(n), text(&t), places{c, q}, loc(x.function()->getLocation()) {}

    // What is called, and what is left of it after the known arguments.
    struct Fn {
        DeclAccessPair d;
        bool member;                    // args[0] or `object` is the object
    };
    struct Shape {
        std::vector<Fn> fns;
        std::vector<Expr*> args;
        Expr* object = nullptr;
        QualType object_type;
        bool open_set = false, is_operator = false, subscript = false;
        bool calls_itself = false;      // the function that is being solved is one of the candidates
        bool members_only = false;      // an operator that must be a member of the known class
        bool hidden = false;            // the class of an open argument could bring a function of its own
        TemplateArgumentListInfo targs;
        bool has_targs = false;
        std::vector<QualType> proto;    // call through a pointer: parameter types
        QualType proto_result;
        QualType open_class;            // member of vector<$a>
    };
    struct Verdict {
        QualType result;
        std::vector<std::vector<QualType>> asks;    // per argument: types wanted by the candidates that remain
        std::vector<bool> neutral;                  // some candidate takes anything there
        bool uncertain = false;
        int left = 0;
    };

    // ─── Types ───

    int hole_of(QualType t) {
        if (t.isNull()) return -1;
        const Type* k = c.getCanonicalType(t.getNonReferenceType().getUnqualifiedType()).getTypePtr();
        for (size_t i = 0; i < p.hole_types.size(); i++)
            if (p.hole_types[i] && p.hole_types[i] == k) return i;
        return -1;
    }
    bool is_open(QualType t) { return t.isNull() || t->isDependentType() || t->isUndeducedType() || t->containsErrors(); }
    static bool vague(QualType t) {   // dependent, and says nothing about its shape
        return t.isNull() || t->containsErrors() || t->isUndeducedType() || t->isSpecificBuiltinType(BuiltinType::Dependent) || t->isPlaceholderType();
    }
    QualType bare(QualType t) { return t.getNonReferenceType().getUnqualifiedType(); }
    QualType decay(QualType t) {
        t = t.getNonReferenceType();
        if (t->isArrayType() || t->isFunctionType()) return c.getDecayedType(t);
        return t.getUnqualifiedType();
    }

    Expr* opaque(QualType t, ExprValueKind k) {
        return new (c) OpaqueValueExpr(loc, t.getNonReferenceType(), t->isLValueReferenceType() ? VK_LValue : t->isRValueReferenceType() ? VK_XValue : k);
    }

    static Expr* skip(Expr* e) {
        for (;;) {
            Expr* n = e;
            if (auto* x = dyn_cast<ParenExpr>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<ImplicitCastExpr>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<MaterializeTemporaryExpr>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<ExprWithCleanups>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<CXXBindTemporaryExpr>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<ConstantExpr>(n)) n = x->getSubExpr();
            else if (auto* x = dyn_cast<ParenListExpr>(n); x && x->getNumExprs() == 1) n = x->getExpr(0);
            if (n == e) return e;
            e = n;
        }
    }

    // A lambda, also when it is already wrapped into the std::function that receives it.
    static LambdaExpr* as_lambda(Expr* e) {
        for (;;) {
            e = skip(e);
            if (auto* l = dyn_cast<LambdaExpr>(e)) return l;
            if (auto* x = dyn_cast<RecoveryExpr>(e); x && x->subExpressions().size() == 1) { e = x->subExpressions()[0]; continue; }
            auto* k = dyn_cast<CXXConstructExpr>(e);
            if (!k || !k->getNumArgs() || (k->getNumArgs() > 1 && !k->getArg(1)->isDefaultArgument())) return nullptr;
            e = k->getArg(0);
        }
    }

    // The type a plain literal hints at; null if e is none. nullptr gives nullptr_t.
    QualType literal(Expr* e) {
        e = skip(e);
        if (auto* u = dyn_cast<UnaryOperator>(e); u && (u->getOpcode() == UO_Minus || u->getOpcode() == UO_Plus)) return literal(u->getSubExpr());
        if (isa<IntegerLiteral, FloatingLiteral, CXXBoolLiteralExpr, CharacterLiteral, CXXNullPtrLiteralExpr>(e)) return e->getType();
        if (isa<StringLiteral>(e)) return decay(e->getType());
        return {};
    }
    bool is_null(Expr* e) { QualType t = literal(e); return !t.isNull() && t->isNullPtrType(); }

    // Container sizes are often compared with an int; they ask for nothing.
    static bool size_like(Expr* e) {
        e = skip(e);
        if (isa<UnaryExprOrTypeTraitExpr>(e)) return true;
        std::string n;
        if (auto* m = dyn_cast<CXXMemberCallExpr>(e)) { if (m->getMethodDecl() && m->getMethodDecl()->getIdentifier()) n = m->getMethodDecl()->getName().str(); }
        else if (auto* k = dyn_cast<CallExpr>(e)) { if (auto* f = k->getDirectCallee(); f && f->getIdentifier()) n = f->getName().str(); }
        else if (auto* b = dyn_cast<BinaryOperator>(e); b && b->isAdditiveOp()) return size_like(b->getLHS()) || size_like(b->getRHS());
        return n == "size" || n == "length" || n == "ssize" || n == "capacity" || n == "max_size" || n == "count" || n == "strlen" || n == "distance";
    }

    // ─── What is already known about an expression ───

    template <class F> Expr* ask_sema(F f) {
        questions++;
        EnterExpressionEvaluationContext u(s, Sema::ExpressionEvaluationContext::Unevaluated);
        ExprResult r = f();
        if (r.isInvalid() || !r.get() || r.get()->containsErrors() || r.get()->isTypeDependent()) return nullptr;
        return r.get();
    }

    // An expression of the same type without holes, or null.
    Expr* known(Expr* e) {
        if (!e || (e->getType().isNull() && !isa<ParenListExpr>(e))) return nullptr;
        if (!e->getType().isNull() && !e->isTypeDependent() && !e->containsErrors()) {
            if (!isa<InitListExpr>(e) && is_open(e->getType()) && !e->hasPlaceholderType()) return nullptr;
            return e;
        }
        e = skip(e);
        if (auto i = known_memo.find(e); i != known_memo.end()) return i->second;
        if (!busy.insert(e).second) return nullptr;
        Expr* r = build(e);
        busy.erase(e);
        return known_memo[e] = r;
    }

    Expr* build(Expr* e) {
        if (auto* x = dyn_cast<DeclRefExpr>(e)) {
            if (auto* v = dyn_cast<VarDecl>(x->getDecl())) {
                QualType t = var_type(v);
                return is_open(t) ? nullptr : opaque(t, VK_LValue);
            }
            return nullptr;
        }
        if (auto* x = dyn_cast<ExplicitCastExpr>(e)) return is_open(x->getTypeAsWritten()) ? nullptr : opaque(x->getTypeAsWritten(), VK_PRValue);
        if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e)) return is_open(x->getTypeAsWritten()) ? nullptr : opaque(x->getTypeAsWritten(), VK_PRValue);
        if (auto* x = dyn_cast<CXXOperatorCallExpr>(e)) return build_operator(x);
        if (auto* x = dyn_cast<BinaryOperator>(e)) {
            if (x->isLogicalOp()) return opaque(c.BoolTy, VK_PRValue);
            Expr *l = known(x->getLHS()), *r = known(x->getRHS());
            if (strict() && !l != !r) if (Expr* k = sum_strict(x->getOpcode(), x->getLHS(), x->getRHS(), l, r)) return k;
            if (x->isAssignmentOp() && l) return opaque(l->getType(), VK_LValue);
            if (!l || !r) return nullptr;
            return ask_sema([&] { return s.BuildBinOp(svc.scope(), loc, x->getOpcode(), l, r); });
        }
        if (auto* x = dyn_cast<UnaryOperator>(e)) {
            if (x->getOpcode() == UO_LNot) return opaque(c.BoolTy, VK_PRValue);
            Expr* o = known(x->getSubExpr());
            if (!o) return nullptr;
            return ask_sema([&] { return s.BuildUnaryOp(svc.scope(), loc, x->getOpcode(), o); });
        }
        if (auto* x = dyn_cast<ArraySubscriptExpr>(e)) return subscript(x->getLHS(), x->getRHS());
        if (auto* x = dyn_cast<ConditionalOperator>(e)) {
            Expr *a = known(x->getTrueExpr()), *b = known(x->getFalseExpr());
            if (!a || !b) return nullptr;
            return ask_sema([&] { return s.ActOnConditionalOp(loc, loc, opaque(c.BoolTy, VK_PRValue), a, b); });
        }
        if (auto* x = dyn_cast<CXXDependentScopeMemberExpr>(e)) return member(x);
        if (auto* x = dyn_cast<CallExpr>(e)) return build_call(x);
        if (auto* x = dyn_cast<CXXNewExpr>(e)) return is_open(x->getAllocatedType()) ? nullptr : opaque(c.getPointerType(x->getAllocatedType()), VK_PRValue);
        return nullptr;
    }

    Expr* subscript(Expr* a, Expr* i) {
        Expr *b = known(a), *k = known(i);
        if (!b) return nullptr;
        QualType t = b->getType();
        if (!k) {   // the element type of an array, a pointer or a vector does not depend on the index
            if (t->isPointerType()) return opaque(t->getPointeeType(), VK_LValue);
            if (t->isArrayType()) return opaque(c.getAsArrayType(t)->getElementType(), VK_LValue);
            return nullptr;
        }
        return ask_sema([&] { Expr* args[] = {k}; return s.ActOnArraySubscriptExpr(svc.scope(), b, loc, args, loc); });
    }

    Expr* member(CXXDependentScopeMemberExpr* x) {
        if (x->isImplicitAccess()) return nullptr;
        Expr* b = known(x->getBase());
        if (!b) return nullptr;
        TemplateArgumentListInfo targs;
        if (x->hasExplicitTemplateArgs()) x->copyTemplateArgumentsInto(targs);
        CXXScopeSpec ss;
        questions++;
        ExprResult r = s.BuildMemberReferenceExpr(b, b->getType(), loc, x->isArrow(), ss, SourceLocation(), nullptr, x->getMemberNameInfo(),
                                                  x->hasExplicitTemplateArgs() ? &targs : nullptr, svc.scope());
        return r.isInvalid() || !r.get() || r.get()->containsErrors() ? nullptr : r.get();
    }

    Expr* build_operator(CXXOperatorCallExpr* x) {
        auto op = x->getOperator();
        if (op == OO_Subscript) return subscript(x->getArg(0), x->getArg(1));
        if (op == OO_Call) return nullptr;
        if (op == OO_ExclaimEqual || op == OO_EqualEqual || op == OO_AmpAmp || op == OO_PipePipe || op == OO_Exclaim) return opaque(c.BoolTy, VK_PRValue);
        Expr* a = known(x->getArg(0));
        if (x->getNumArgs() == 1) {
            if (!a) return nullptr;
            return ask_sema([&] { return s.BuildUnaryOp(svc.scope(), loc, UnaryOperator::getOverloadedOpcode(op, false), a); });
        }
        if (op == OO_PlusPlus || op == OO_MinusMinus) return a;
        // `out << x` is `out`, whatever x is
        if (a && op == OO_LessLess && derives_from_stream(a->getType())) return opaque(a->getType(), VK_LValue);
        Expr* b = known(x->getArg(1));
        if (strict() && !a != !b) if (Expr* k = sum_strict(BinaryOperator::getOverloadedOpcode(op), x->getArg(0), x->getArg(1), a, b)) return k;
        if (!a || !b) return nullptr;
        return ask_sema([&] { return s.BuildBinOp(svc.scope(), loc, BinaryOperator::getOverloadedOpcode(op), a, b); });
    }

    bool derives_from_stream(QualType t) {
        auto* r = t->getAsCXXRecordDecl();
        if (!r || !r->hasDefinition()) return false;
        if (r->getIdentifier() && r->getName() == "basic_ostream") return true;
        for (auto& b : r->bases()) if (derives_from_stream(b.getType())) return true;
        return false;
    }

    Expr* build_call(CallExpr* x) {
        std::vector<Expr*> args;
        for (auto* a : x->arguments()) {
            Expr* k = known(a);
            if (!k) { args.clear(); break; }
            args.push_back(k);
        }
        Expr* f = x->getCallee();
        if (args.size() == x->getNumArgs() && !(f->isTypeDependent() && has_open_targs(f))) {
            Expr* g = isa<UnresolvedLookupExpr>(skip(f)) || isa<UnresolvedMemberExpr>(skip(f)) ? skip(f) : known(f);
            if (g)
                if (Expr* r = ask_sema([&] { return s.BuildCallExpr(svc.scope(), g, loc, args, loc); })) return r;
        }
        Shape sh;
        if (!shape(x, sh)) return nullptr;
        Verdict v = judge(sh, {});
        if (v.result.isNull() || is_open(v.result)) return nullptr;
        return opaque(v.result, VK_PRValue);
    }

    static bool has_open_targs(Expr* f) {
        f = skip(f);
        ArrayRef<TemplateArgumentLoc> a;
        if (auto* o = dyn_cast<OverloadExpr>(f); o && o->hasExplicitTemplateArgs()) a = o->template_arguments();
        for (auto& x : a) if (x.getArgument().isDependent()) return true;
        return false;
    }

    // Like known(), but keeps shapes such as vector<$a>.
    QualType type_of(Expr* e) {
        if (Expr* k = known(e)) return k->getObjectKind() == OK_BitField ? k->getType() : with_kind(k);
        e = skip(e);
        if (auto i = type_memo.find(e); i != type_memo.end()) return i->second;
        QualType r;
        if (auto* x = dyn_cast<DeclRefExpr>(e)) {
            if (auto* v = dyn_cast<VarDecl>(x->getDecl())) r = var_type(v);
        } else if (auto* x = dyn_cast<ExplicitCastExpr>(e)) r = x->getTypeAsWritten();
        else if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e)) r = x->getTypeAsWritten();
        else if (auto* x = dyn_cast<UnaryOperator>(e); x && x->getOpcode() == UO_AddrOf) {
            QualType t = type_of(x->getSubExpr());
            if (!vague(t)) r = c.getPointerType(t.getNonReferenceType());
        } else if (auto* x = dyn_cast<CallExpr>(e); x && !isa<CXXOperatorCallExpr>(x)) {
            Shape sh;
            if (busy.insert(e).second) {
                if (shape(x, sh)) r = judge(sh, {}).result;
                busy.erase(e);
            }
        } else if (auto* x = dyn_cast<CXXNewExpr>(e)) r = c.getPointerType(x->getAllocatedType());
        return type_memo[e] = r;
    }
    QualType with_kind(Expr* k) {
        if (k->isLValue()) return c.getLValueReferenceType(k->getType());
        return k->getType();
    }

    QualType var_type(VarDecl* v) {
        QualType t = v->getType();
        if (!t->getContainedAutoType() && !t->getContainedDeducedType()) return t;
        if (!is_open(t)) return t;
        Expr* i = v->getInit();
        QualType from;
        if (auto* r = range_of(v)) from = element(type_of(r));
        else if (i) from = type_of(i);
        if (vague(from)) return {};
        QualType written = v->getTypeSourceInfo() ? v->getTypeSourceInfo()->getType() : t;
        if (written->isReferenceType()) {
            QualType n = from.getNonReferenceType();
            if (written->getPointeeType().isConstQualified()) n = n.withConst();
            return c.getLValueReferenceType(n);
        }
        return decay(from);
    }

    std::map<const VarDecl*, Expr*> ranges;
    Expr* range_of(VarDecl* v) { auto i = ranges.find(v); return i == ranges.end() ? nullptr : i->second; }

    QualType element(QualType r) {
        if (r.isNull()) return {};
        QualType t = r.getNonReferenceType();
        if (auto* a = c.getAsArrayType(t)) return c.getLValueReferenceType(a->getElementType());
        if (is_open(t)) {
            auto* k = t->getAs<TemplateSpecializationType>();
            if (!k) return {};
            auto* td = k->getTemplateName().getAsTemplateDecl();
            if (!td || !td->isInStdNamespace() || k->template_arguments().empty()) return {};
            StringRef n = td->getName();
            if ((n == "vector" || n == "list" || n == "deque" || n == "set" || n == "array" || n == "span" || n == "unordered_set" || n == "initializer_list") &&
                k->template_arguments()[0].getKind() == TemplateArgument::Type)
                return c.getLValueReferenceType(k->template_arguments()[0].getAsType());
            return {};
        }
        if (!t->isRecordType()) return {};
        Expr* o = opaque(t, VK_LValue);
        Expr* x = ask_sema([&]() -> ExprResult {
            CXXScopeSpec ss;
            DeclarationNameInfo n(&c.Idents.get("begin"), loc);
            ExprResult m = s.BuildMemberReferenceExpr(o, t, loc, false, ss, SourceLocation(), nullptr, n, nullptr, svc.scope());
            if (m.isInvalid()) return m;
            ExprResult b = s.BuildCallExpr(svc.scope(), m.get(), loc, {}, loc);
            if (b.isInvalid()) return b;
            return s.BuildUnaryOp(svc.scope(), loc, UO_Deref, b.get());
        });
        return x ? with_kind(x) : QualType();
    }

    // ─── Asking ───

    void ask(int h, QualType t, Weight w, const char* why) {
        if (h < 0 || t.isNull() || t->isVoidType() || vague(t)) return;
        t = decay(t);
        if (hole_of(t) >= 0) { if (hole_of(t) != h) holes[h].pending.insert(hole_of(t)); return; }
        if (t->isNullPtrType() || t->isFunctionType()) return;
        holes[h].asks.push_back({t, w, why});
    }

    std::set<int> holes_in(QualType t) {
        std::set<int> r;
        if (t.isNull()) return r;
        for (size_t i = 0; i < p.hole_types.size(); i++)
            if (p.hole_types[i] && mentions(c.getCanonicalType(t), p.hole_types[i])) r.insert(i);
        return r;
    }
    bool mentions(QualType t, const Type* h) {
        t = t.getNonReferenceType();
        if (t.getTypePtr() == h) return true;
        if (t->isPointerType()) return mentions(t->getPointeeType(), h);
        if (auto* k = t->getAs<TemplateSpecializationType>())
            for (auto& a : k->template_arguments()) if (a.getKind() == TemplateArgument::Type && mentions(a.getAsType(), h)) return true;
        return false;
    }

    // A pointer to B is as often made from a pointer to something derived from it.
    bool base_like(QualType t) {
        auto* r = t->getAsCXXRecordDecl();
        return !strict() && !rules.shape_from_base && r && r->hasDefinition() && r->isPolymorphic() && !r->isEffectivelyFinal();
    }
    static bool smart(TemplateDecl* d) { return d->isInStdNamespace() && (d->getName() == "shared_ptr" || d->getName() == "unique_ptr" || d->getName() == "weak_ptr"); }

    // pattern (with holes) against a known type
    void unify(QualType pat, QualType t, Weight w, const char* why, int depth = 0) {
        if (pat.isNull() || vague(t) || depth > 32) return;
        if (!is_open(pat)) return;
        pat = c.getCanonicalType(pat);
        QualType k = c.getCanonicalType(t);
        if (hole_of(pat) >= 0 && !pat->isPointerType()) { if (strict()) exact(hole_of(pat), t, w == Weight::init, why); else ask(hole_of(pat), t, w, why); return; }
        pat = pat.getNonReferenceType().getUnqualifiedType();
        k = k.getNonReferenceType().getUnqualifiedType();
        if (pat->isPointerType() && k->isPointerType()) {
            QualType a = pat->getPointeeType(), b = k->getPointeeType();
            if (hole_of(a) >= 0) {
                if (a.isConstQualified()) b.removeLocalConst();
                else if (strict() && w == Weight::use && b.isConstQualified()) { holes[hole_of(a)].either.push_back({b, b.getUnqualifiedType()}); return; }
                if (strict()) { exact_ask(hole_of(a), b, why); return; }
                if (w == Weight::use && base_like(b)) { holes[hole_of(a)].maybe.push_back(b); return; }
                holes[hole_of(a)].asks.push_back({b, w, why});
                return;
            }
            return unify(a, b, w, why, depth + 1);
        }
        if (pat->getAs<DependentNameType>()) { type_goals.push_back({pat, nullptr, k, 0}); return; }
        auto* a = pat->getAs<TemplateSpecializationType>();
        if (!a) return;
        auto* td = a->getTemplateName().getAsTemplateDecl();
        auto* rd = dyn_cast_or_null<ClassTemplateSpecializationDecl>(k->getAsCXXRecordDecl());
        if (!td || !rd || rd->getSpecializedTemplate()->getCanonicalDecl() != td->getCanonicalDecl()) return;
        auto pa = a->template_arguments();
        auto ka = rd->getTemplateArgs().asArray();
        for (size_t i = 0; i < pa.size() && i < ka.size(); i++) {
            if (pa[i].getKind() == TemplateArgument::Type && ka[i].getKind() == TemplateArgument::Type) {
                int h = hole_of(pa[i].getAsType());
                if (h >= 0) { if (c.hasSameUnqualifiedType(pa[i].getAsType(), pat)) continue; if (smart(td) && base_like(ka[i].getAsType())) { holes[h].maybe.push_back(ka[i].getAsType()); continue; } if (strict()) exact_ask(h, ka[i].getAsType(), why); else holes[h].asks.push_back({ka[i].getAsType(), w, why}); }
                else unify(pa[i].getAsType(), ka[i].getAsType(), w, why, depth + 1);
            } else if (pa[i].getKind() == TemplateArgument::Expression && ka[i].getKind() == TemplateArgument::Integral)
                invert(pa[i].getAsExpr(), ka[i].getAsIntegral().getExtValue());
        }
    }

    // Runs the type functions backwards; false if they cannot give the result.
    bool functions(const std::vector<TypeGoal>& goals, unsigned seed, bool report) {
        questions++;
        TypeResult r = solve_types(s, loc, goals, seed);
        if (r.conflict) {
            if (report) for (auto& g : goals) for (int h : holes_under(g)) holes[h].impossible = true;
            return false;
        }
        for (auto& a : r.answers) {
            if (!a.value.empty()) holes[a.hole].values.insert(a.value);
            else if (!a.type.isNull()) { if (strict()) exact_ask(a.hole, a.type, "type function"); else holes[a.hole].asks.push_back({a.type, Weight::use, "type function"}); }
            else holes[a.hole].shape = a.shape;
        }
        return true;
    }
    std::set<int> holes_under(const TypeGoal& g) {
        std::set<int> r;
        std::string t = g.value ? "" : type_name(g.call);
        if (g.value) { llvm::raw_string_ostream o(t); g.value->printPretty(o, nullptr, c.getPrintingPolicy()); }
        for (size_t i = 0; i < holes.size(); i++) if (t.find(hole_name(i).substr(0, 6)) != std::string::npos || t.find("type-parameter-40-" + std::to_string(i)) != std::string::npos) r.insert(i);
        return r;
    }
    std::string type_name(QualType t) { return t.getAsString(c.getPrintingPolicy()); }

    int value_hole(Expr* e) {
        auto* d = dyn_cast<DeclRefExpr>(skip(e));
        auto* n = d ? dyn_cast<NonTypeTemplateParmDecl>(d->getDecl()) : nullptr;
        // Clang shares canonical types between probes, so the declaration can be the one of an earlier probe
        if (!n || n->getDepth() != 40 || n->getPosition() >= p.hole_values.size() || !p.hole_values[n->getPosition()]) return -1;
        return n->getPosition();
    }

    // e == v, where e is a hole under + - * << by constants
    void invert(Expr* e, long v) {
        e = skip(e);
        if (auto* x = dyn_cast<SubstNonTypeTemplateParmExpr>(e)) return invert(x->getReplacement(), v);
        if (int h = value_hole(e); h >= 0) { holes[h].values.insert(std::to_string(v)); return; }
        if (isa<DependentScopeDeclRefExpr>(e)) { type_goals.push_back({{}, e, {}, v}); return; }
        auto* b = dyn_cast<BinaryOperator>(e);
        if (!b) return;
        auto constant = [&](Expr* x, long& r) {
            Expr::EvalResult k;
            if (x->isValueDependent() || !x->EvaluateAsInt(k, c)) return false;
            r = k.Val.getInt().getExtValue();
            return true;
        };
        long k;
        bool right = constant(b->getRHS(), k), left = !right && constant(b->getLHS(), k);
        if (!left && !right) return;
        Expr* rest = right ? b->getLHS() : b->getRHS();
        switch (b->getOpcode()) {
        case BO_Add: return invert(rest, v - k);
        case BO_Sub: return invert(rest, right ? v + k : k - v);
        case BO_Mul: if (k && v % k == 0) invert(rest, v / k); else if (int h = value_hole(rest); h >= 0) holes[h].value_blocked = true; return;
        case BO_Shl: if (right && k >= 0 && k < 63 && (v & ((1L << k) - 1)) == 0) invert(rest, v >> k); return;
        default: return;
        }
    }

    // The context wants a value of type t from e.
    void want(Expr* e, QualType t, Weight w, const char* why) {
        if (!e || t.isNull()) return;
        if (strict()) return want_strict(e, t, w, why);
        e = skip(e);
        if (auto* l = as_lambda(e)) return grab_signature(l, t);
        if (auto* x = dyn_cast<InitListExpr>(e)) return init_list(t, x, w, why);
        if (auto* x = dyn_cast<ConditionalOperator>(e)) {
            want(x->getTrueExpr(), t, w, why);
            want(x->getFalseExpr(), t, w, why);
            return;
        }
        if (auto* x = dyn_cast<BinaryOperator>(e); x && x->getOpcode() == BO_Comma) return want(x->getRHS(), t, w, why);
        if (auto* x = dyn_cast<UnaryOperator>(e)) {
            if ((x->getOpcode() == UO_Minus || x->getOpcode() == UO_Plus) && !is_open(t) && t.getNonReferenceType()->isArithmeticType() && !c.isPromotableIntegerType(bare(t)))
                return want(x->getSubExpr(), t, w, why);
            if (x->getOpcode() == UO_AddrOf && rules.address_asks) {
                QualType q = t.getNonReferenceType();
                if (!is_open(q) && q->isPointerType() && !q->getPointeeType()->isVoidType()) want(x->getSubExpr(), q->getPointeeType().getUnqualifiedType(), w, "address");
                return;
            }
        }
        if (is_open(t)) {
            for (int h : holes_in(type_of(e))) for (int g : holes_in(t)) if (g != h) holes[h].pending.insert(g);
            QualType u = type_of(e);
            if (!is_open(u)) unify(t, u, w, why);
            return;
        }
        if (int h = hole_of(own_type(e)); h >= 0) { ask(h, t, w, why); return; }
        if (auto* x = dyn_cast<CallExpr>(e); x && !isa<CXXOperatorCallExpr>(x)) {
            if (is_move(x)) return want(x->getArg(0), t, w, why);
            Shape sh;
            if (shape(x, sh)) {
                apply(sh, t);
                if (sh.has_targs && any_open(sh.targs)) return template_answers(sh, t, w);
            }
        }
        QualType u = type_of(e);
        if (!vague(u) && is_open(u)) unify(u, t, w, "shape");
    }

    // f<$a>(..) wanted as t: each candidate gives its own answer from its return type, and it counts only if C++, given
    // that answer, picks this candidate.
    void template_answers(const Shape& sh, QualType t, Weight w) {
        std::vector<Expr*> given;
        bool all = true;
        for (auto* a : sh.args) { given.push_back(known(a)); all &= given.back() != nullptr; }
        std::vector<std::vector<Hole>> found;
        for (auto& f : sh.fns) {
            Side x = look(f, sh, given);
            if (!x.status || x.result.isNull() || !is_open(x.result)) continue;
            std::vector<Hole> keep(holes.size());
            std::vector<TypeGoal> goals;
            keep.swap(holes);
            goals.swap(type_goals);
            unify(x.result, t, w, "shape");
            goals.swap(type_goals);
            bool possible = goals.empty() || functions(goals, 0, false);
            keep.swap(holes);
            if (!possible) continue;
            bool certain = std::all_of(keep.begin(), keep.end(), [](auto& h) { return h.maybe.empty() && h.either.empty(); });
            if (all && certain && !picks_with(sh, f, given, keep)) continue;
            found.push_back(keep);
        }
        for (size_t i = 0; i < holes.size(); i++) {
            std::vector<QualType> ts;
            std::set<std::string> vs;
            for (auto& k : found) {
                for (auto* list : {&k[i].asks, &k[i].exact}) for (auto& a : *list) if (std::none_of(ts.begin(), ts.end(), [&](QualType q) { return c.hasSameType(q, a.type); })) ts.push_back(a.type);
                vs.insert(k[i].values.begin(), k[i].values.end());
            }
            if (ts.size() == 1) { if (strict()) exact_ask(i, ts[0], "shape"); else holes[i].asks.push_back({ts[0], w, "shape"}); }
            else if (ts.size() > 1) (strict() ? holes[i].overloads : holes[i].options).push_back(ts);
            for (auto& k : found) holes[i].either.insert(holes[i].either.end(), k[i].either.begin(), k[i].either.end());
            holes[i].values.insert(vs.begin(), vs.end());
            for (auto& k : found) holes[i].maybe.insert(holes[i].maybe.end(), k[i].maybe.begin(), k[i].maybe.end());
        }
    }
    bool picks_with(const Shape& sh, const Fn& f, const std::vector<Expr*>& given, const std::vector<Hole>& found) {
        Shape n = sh;
        n.targs = TemplateArgumentListInfo(loc, loc);
        for (auto& a : sh.targs.arguments()) {
            if (!a.getArgument().isDependent()) { n.targs.addArgument(a); continue; }
            if (a.getArgument().getKind() == TemplateArgument::Type) {
                int h = hole_of(a.getArgument().getAsType());
                if (h < 0) return false;
                auto& one = strict() ? found[h].exact : found[h].asks;
                if (one.size() != 1) return false;
                QualType t = one[0].type;
                n.targs.addArgument(TemplateArgumentLoc(TemplateArgument(t), c.getTrivialTypeSourceInfo(t, loc)));
            } else if (a.getArgument().getKind() == TemplateArgument::Expression) {
                int h = value_hole(a.getArgument().getAsExpr());
                if (h < 0 || found[h].values.size() != 1) return false;
                Expr* v = IntegerLiteral::Create(c, llvm::APInt(32, std::stol(*found[h].values.begin()), true), c.IntTy, loc);
                n.targs.addArgument(TemplateArgumentLoc(TemplateArgument(v, false), v));
            } else return false;
        }
        return picks(n, f, given);
    }

    static bool is_move(CallExpr* x) {
        if (x->getNumArgs() != 1) return false;
        auto* f = dyn_cast<UnresolvedLookupExpr>(skip(x->getCallee()));
        if (!f || !f->getName().isIdentifier() || f->getName().getAsIdentifierInfo()->getName() != "move") return false;
        for (auto* d : f->decls()) if (d->isInStdNamespace()) return true;
        return false;
    }

    // The declared type of a name or cast, without looking through deduction.
    QualType own_type(Expr* e) {
        e = skip(e);
        if (auto* x = dyn_cast<DeclRefExpr>(e)) return x->getDecl()->getType();
        if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e)) return x->getTypeAsWritten();
        return {};
    }
    int hole_at(Expr* e) { QualType t = own_type(e); return t.isNull() ? -1 : hole_of(t); }

    // ─── Operators on arithmetic types (C.4) ───

    void own(int h, QualType l) { holes[h].own_hint = true; holes[h].own_real |= l->isRealFloatingType(); }
    void operand(int h, Expr* other, bool read = true, bool keeps_bool = false) {
        QualType l = literal(other);
        if (!l.isNull()) { ask(h, l, Weight::hint, "literal"); if (!read) own(h, l); return; }
        Expr* k = known(other);
        if (!k) {
            for (int g : holes_in(type_of(other))) if (g != h) holes[h].pending.insert(g);
            if (int g = hole_at(other); g >= 0 && g != h) holes[h].pending.insert(g);
            pending_inside(h, other);
            return;
        }
        QualType t = bare(k->getType());
        if (size_like(other) || size_like(k)) { holes[h].size_use = true; return; }
        if (t->isRealFloatingType()) { ask(h, t, Weight::floating, "operand"); (read ? holes[h].read_float : holes[h].wrote_float) = true; }
        else if (t->isBooleanType() && keeps_bool && !rules.bool_promotes) ask(h, t, Weight::integer, "operand");
        else if (t->isIntegerType() && !t->isEnumeralType()) ask(h, c.isPromotableIntegerType(t) ? c.getPromotedIntegerType(t) : t, Weight::integer, "operand");
    }
    void pending_inside(int h, Expr* e) {
        e = skip(e);
        if (int g = hole_at(e); g >= 0) { if (g != h) holes[h].pending.insert(g); return; }
        if (isa<LambdaExpr>(e)) return;
        for (auto* x : e->children()) if (auto* y = dyn_cast_or_null<Expr>(x)) pending_inside(h, y);
    }

    void binary(BinaryOperatorKind op, Expr* l, Expr* r, CXXOperatorCallExpr* oc) {
        if (strict()) return binary_strict(op, l, r, oc);
        int hl = hole_at(l), hr = hole_at(r);
        // -$(1) stands where $(1) would
        auto under_sign = [&](Expr* e, int& h) { if (auto* u = dyn_cast<UnaryOperator>(skip(e)); h < 0 && u && u->getOpcode() == UO_Minus) h = hole_at(u->getSubExpr()); };
        under_sign(l, hl);
        under_sign(r, hr);
        if (op == BO_LAnd || op == BO_LOr || op == BO_Comma) return;
        if (op == BO_Assign) {
            QualType tl = type_of(l);
            if (hl >= 0) {
                if (is_null(r)) return;
                if (QualType k = literal(r); !k.isNull()) { ask(hl, k, Weight::hint, "literal"); own(hl, k); }
                else if (Expr* k = known(r)) ask(hl, k->getType(), Weight::use, "assignment");
                else if (hr >= 0) { holes[hl].pending.insert(hr); holes[hr].pending.insert(hl); }
                else pending_inside(hl, r), want(r, tl, Weight::use, "assignment");
                return;
            }
            if (!vague(tl)) want(r, tl, Weight::use, "assignment");
            return;
        }
        Expr *kl = hl < 0 ? known(l) : nullptr, *kr = hr < 0 ? known(r) : nullptr;
        auto cls = [&](Expr* e) { return e && (e->getType()->isRecordType()); };
        if ((hl >= 0 && cls(kr)) || (hr >= 0 && cls(kl)) || (cls(kl) && !kr) || (cls(kr) && !kl)) { class_operator(op, l, r, oc); return; }
        if (BinaryOperator::isShiftOp(op) || op == BO_ShlAssign || op == BO_ShrAssign) {
            if (hl >= 0 && !rules.shift_defaults) holes[hl].blocked = true;
            return;
        }
        auto side = [&](int h, Expr* other, Expr* k) {
            if (h < 0) return;
            if (k) {
                QualType t = bare(k->getType());
                if (BinaryOperator::isComparisonOp(op) && (t->isEnumeralType() || t->isPointerType())) { if (!is_null(other)) ask(h, k->getType(), Weight::use, "comparison"); return; }
                if (t->isPointerType() || t->isArrayType()) return;
            }
            bool assigns = BinaryOperator::isCompoundAssignmentOp(op) && h == hl;
            operand(h, other, !assigns, BinaryOperator::isEqualityOp(op) || BinaryOperator::isBitwiseOp(op) || op == BO_OrAssign || op == BO_AndAssign || op == BO_XorAssign);
        };
        side(hl, r, kr);
        side(hr, l, kl);
    }

    void class_operator(BinaryOperatorKind op, Expr* l, Expr* r, CXXOperatorCallExpr* oc) {
        auto oo = BinaryOperator::getOverloadedOperator(op);
        if (oo == OO_None) return;
        Shape sh;
        sh.args = {l, r};
        sh.is_operator = true;
        sh.open_set = true;
        DeclarationName n = c.DeclarationNames.getCXXOperatorName(oo);
        UnresolvedSet<16> fs;
        s.LookupOverloadedOperatorName(oo, svc.scope(), fs);
        for (auto i = fs.begin(); i != fs.end(); ++i) add_function(sh, i.getPair());
        std::vector<Expr*> have;
        if (Expr* k = known(l)) have.push_back(k);
        if (Expr* k = known(r)) have.push_back(k);
        ADLResult adl;
        s.ArgumentDependentLookup(n, loc, have, adl);
        for (auto* d : adl) add_function(sh, DeclAccessPair::make(d, AS_none));
        if (Expr* k = known(l)) add_members(sh, k->getType(), n);
        apply(sh, {});
    }

    // ─── Calls ───

    // Clang knows the signature that was erased. A call of the function itself must not read it.
    bool is_closed(const Shape& sh) const { return own_signature_open && sh.calls_itself; }

    void add_function(Shape& sh, DeclAccessPair d) {
        NamedDecl* u = d.getDecl()->getUnderlyingDecl();
        for (auto& f : sh.fns) if (f.d.getDecl()->getUnderlyingDecl()->getCanonicalDecl() == u->getCanonicalDecl()) return;
        sh.calls_itself |= u->getCanonicalDecl() == svc.function()->getCanonicalDecl();
        FunctionDecl* f = isa<FunctionTemplateDecl>(u) ? cast<FunctionTemplateDecl>(u)->getTemplatedDecl() : dyn_cast<FunctionDecl>(u);
        if (!f) return;
        auto* m = dyn_cast<CXXMethodDecl>(f);
        sh.fns.push_back({d, m && !isa<CXXConstructorDecl>(m) && !m->isStatic()});
    }

    // Every namespace that is known so far.
    const std::vector<DeclContext*>& namespaces() {
        static const FunctionDecl* at = nullptr;
        static std::vector<DeclContext*> all;
        if (at == svc.function()) return all;
        at = svc.function();
        all.clear();
        std::function<void(DeclContext*)> go = [&](DeclContext* x) {
            for (auto* d : x->noload_decls()) {
                if (auto* n = dyn_cast<NamespaceDecl>(d)) { if (n->isFirstDecl()) all.push_back(n); go(n); }
                else if (auto* l = dyn_cast<LinkageSpecDecl>(d)) go(l);
            }
        };
        all.push_back(c.getTranslationUnitDecl());
        go(c.getTranslationUnitDecl());
        return all;
    }
    // Is there a function of this name, not found from here, that takes a class or an enum where an argument is open? If the
    // argument has that type, C++ finds it. Friends of a template that was not used yet are not seen.
    bool brings_function(DeclarationName n, const Shape& sh) {
        for (auto* ns : namespaces())
            for (auto* d : ns->getPrimaryContext()->lookup(n)) {
                auto* u = d->getUnderlyingDecl();
                auto* f = isa<FunctionTemplateDecl>(u) ? cast<FunctionTemplateDecl>(u)->getTemplatedDecl() : dyn_cast<FunctionDecl>(u);
                if (!f || std::any_of(sh.fns.begin(), sh.fns.end(), [&](auto& g) { return g.d.getDecl()->getUnderlyingDecl()->getCanonicalDecl() == u->getCanonicalDecl(); })) continue;
                if (sh.args.size() < f->getMinRequiredArguments() || (sh.args.size() > f->getNumParams() && !f->isVariadic() && !has_pack(f))) continue;
                for (size_t i = 0; i < sh.args.size() && i < f->getNumParams(); i++) {
                    QualType t = f->getParamDecl(i)->getType().getNonReferenceType();
                    while (t->isPointerType()) t = t->getPointeeType();
                    if (!known(sh.args[i]) && (t->isDependentType() || t->isRecordType() || t->isEnumeralType())) return true;
                }
            }
        return false;
    }

    void add_members(Shape& sh, QualType t, DeclarationName n) {
        auto* r = t.getNonReferenceType()->getAsCXXRecordDecl();
        if (!r) return;
        s.RequireCompleteType(loc, t.getNonReferenceType(), 0);
        if (!r->hasDefinition()) return;
        LookupResult lr(s, n, loc, Sema::LookupMemberName);
        s.LookupQualifiedName(lr, r->getDefinition());
        lr.suppressDiagnostics();
        for (auto i = lr.begin(); i != lr.end(); ++i) add_function(sh, i.getPair());
    }

    void set_targs(Shape& sh, OverloadExpr* o) {
        if (!o->hasExplicitTemplateArgs()) return;
        o->copyTemplateArgumentsInto(sh.targs);
        sh.has_targs = true;
    }

    bool shape(CallExpr* x, Shape& sh) {
        if (isa<CXXOperatorCallExpr>(x)) {
            auto* o = cast<CXXOperatorCallExpr>(x);
            if (o->getOperator() != OO_Call && o->getOperator() != OO_Subscript) return false;
            sh.object = known(o->getArg(0));
            if (!sh.object) return false;
            for (unsigned i = 1; i < o->getNumArgs(); i++) sh.args.push_back(o->getArg(i));
            sh.subscript = o->getOperator() == OO_Subscript;
            add_members(sh, sh.object->getType(), c.DeclarationNames.getCXXOperatorName(o->getOperator()));
            sh.object_type = sh.object->getType();
            return !sh.fns.empty();
        }
        for (auto* a : x->arguments()) sh.args.push_back(a);
        return callee(skip(x->getCallee()), sh) && !is_closed(sh);
    }

    bool callee(Expr* f, Shape& sh) {
        if (auto* d = dyn_cast<DeclRefExpr>(f)) {
            if (auto* fd = dyn_cast<FunctionDecl>(d->getDecl())) {
                if (fd->getCanonicalDecl() == svc.function()->getCanonicalDecl()) return false;   // its own signature may be a hole
                add_function(sh, d->getFoundDecl() ? DeclAccessPair::make(fd, AS_public) : DeclAccessPair::make(fd, AS_public));
                return !sh.fns.empty();
            }
        } else if (auto* o = dyn_cast<UnresolvedLookupExpr>(f)) {
            for (auto i = o->decls_begin(); i != o->decls_end(); ++i) add_function(sh, i.getPair());
            set_targs(sh, o);
            if (o->requiresADL()) {
                std::vector<Expr*> have;
                for (auto* a : sh.args) if (Expr* k = known(a)) have.push_back(k); else sh.open_set = true;
                ADLResult adl;
                s.ArgumentDependentLookup(o->getName(), loc, have, adl);
                for (auto* d : adl) add_function(sh, DeclAccessPair::make(d, AS_none));
                if (strict() && !rules.trust_operators && sh.open_set) sh.hidden = brings_function(o->getName(), sh);
            }
            return !sh.fns.empty();
        } else if (auto* o = dyn_cast<UnresolvedMemberExpr>(f)) {
            for (auto i = o->decls_begin(); i != o->decls_end(); ++i) add_function(sh, i.getPair());
            set_targs(sh, o);
            QualType t = o->getBaseType();
            if (is_open(t)) return false;
            sh.object = opaque(o->isArrow() ? t->getPointeeType() : t, o->isArrow() || o->isImplicitAccess() || !o->getBase() || o->getBase()->isLValue() ? VK_LValue : VK_PRValue);
            sh.object_type = sh.object->getType();
            return !sh.fns.empty();
        } else if (auto* m = dyn_cast<MemberExpr>(f)) {
            if (auto* md = dyn_cast<CXXMethodDecl>(m->getMemberDecl())) {
                add_function(sh, DeclAccessPair::make(md, AS_public));
                QualType t = m->getBase()->getType();
                sh.object = opaque(m->isArrow() ? t->getPointeeType() : t, m->isArrow() || m->getBase()->isLValue() ? VK_LValue : VK_PRValue);
                sh.object_type = sh.object->getType();
                return true;
            }
        } else if (auto* m = dyn_cast<CXXDependentScopeMemberExpr>(f)) {
            if (Expr* k = member(m)) { if (!isa<CXXDependentScopeMemberExpr>(k)) return callee(skip(k), sh); return false; }
            if (m->isImplicitAccess()) return false;
            QualType t = type_of(m->getBase()).isNull() ? QualType() : type_of(m->getBase()).getNonReferenceType();
            if (vague(t) || hole_of(t) >= 0 || m->isArrow()) return false;
            auto* k = t->getAs<TemplateSpecializationType>();
            auto* td = k ? dyn_cast_or_null<ClassTemplateDecl>(k->getTemplateName().getAsTemplateDecl()) : nullptr;
            if (!td || !td->getTemplatedDecl()->hasDefinition()) return false;
            LookupResult lr(s, m->getMember(), loc, Sema::LookupMemberName);
            s.LookupQualifiedName(lr, td->getTemplatedDecl()->getDefinition());
            lr.suppressDiagnostics();
            for (auto i = lr.begin(); i != lr.end(); ++i) add_function(sh, i.getPair());
            sh.open_class = c.getCanonicalType(t);
            sh.open_set = true;
            return !sh.fns.empty();
        }
        // through a pointer, a std::function or a lambda
        Expr* k = known(f);
        if (!k) return false;
        QualType t = k->getType();
        if (t->isPointerType()) t = t->getPointeeType();
        if (auto* pt = t->getAs<FunctionProtoType>()) {
            sh.proto = pt->getParamTypes();
            sh.proto_result = pt->getReturnType();
            return true;
        }
        if (t->isRecordType()) {
            add_members(sh, t, c.DeclarationNames.getCXXOperatorName(OO_Call));
            sh.object = opaque(t, VK_LValue);
            sh.object_type = t;
            return !sh.fns.empty();
        }
        return false;
    }

    // Substitutes explicit (possibly open) template arguments into a template's own types.
    bool explicit_args(FunctionTemplateDecl* t, const Shape& sh, std::vector<TemplateArgument>& out) {
        auto* ps = t->getTemplateParameters();
        for (unsigned i = 0; i < ps->size(); i++) {
            NamedDecl* q = ps->getParam(i);
            if (q->isTemplateParameterPack()) return i >= sh.targs.size() && (fill_rest(ps, i, out), true);
            if (i < sh.targs.size()) {
                auto& a = sh.targs[i].getArgument();
                bool type = isa<TemplateTypeParmDecl>(q);
                if (type != (a.getKind() == TemplateArgument::Type)) return false;
                out.push_back(type ? a : a.getKind() == TemplateArgument::Expression ? a : TemplateArgument());
                if (out.back().isNull()) return false;
            } else out.push_back(c.getInjectedTemplateArg(q));
        }
        return true;
    }
    void fill_rest(TemplateParameterList* ps, unsigned i, std::vector<TemplateArgument>& out) {
        for (; i < ps->size(); i++) out.push_back(c.getInjectedTemplateArg(ps->getParam(i)));
    }
    QualType subst(QualType t, Decl* d, ArrayRef<TemplateArgument> a, unsigned levels_outside = 0) {
        questions++;
        MultiLevelTemplateArgumentList l(d, a, true);
        if (levels_outside) l.addOuterRetainedLevels(levels_outside);
        Sema::InstantiatingTemplate it(s, loc, d);
        if (it.isInvalid()) return {};
        return s.SubstType(t, l, loc, DeclarationName());
    }

    struct Side {
        int status = 1;                 // 0 no, 1 yes, 2 cannot tell
        std::vector<QualType> params;   // null: takes anything
        QualType result;
    };

    Side look(const Fn& f, const Shape& sh, const std::vector<Expr*>& given) {
        Side r;
        NamedDecl* u = f.d.getDecl()->getUnderlyingDecl();
        auto* t = dyn_cast<FunctionTemplateDecl>(u);
        FunctionDecl* fd = t ? t->getTemplatedDecl() : cast<FunctionDecl>(u);
        size_t shift = sh.is_operator && f.member ? 1 : 0, n = given.size() - shift;
        r.params.resize(given.size());
        if (n < fd->getMinRequiredArguments() || (n > fd->getNumParams() && !fd->isVariadic() && !(t && has_pack(fd)))) { r.status = 0; return r; }
        if (!sh.open_class.isNull()) return look_open_class(fd, t, sh, r);
        questions++;
        if (t && sh.has_targs && sh.targs.size() && any_open(sh.targs)) {
            std::vector<TemplateArgument> a;
            r.status = 2;
            if (!explicit_args(t, sh, a)) return r;
            r.result = subst(fd->getReturnType(), t, a, t->getTemplateDepth());
            for (size_t i = 0; i < n && i < fd->getNumParams(); i++)
                if (!fd->getParamDecl(i)->isParameterPack() && fd->getParamDecl(i)->getType()->isDependentType()) r.params[i] = subst(fd->getParamDecl(i)->getType(), t, a, t->getTemplateDepth());
                else if (!fd->getParamDecl(i)->getType()->isDependentType()) r.params[i] = fd->getParamDecl(i)->getType();
            return r;
        }
        if (t) {
            std::vector<Expr*> a;
            for (size_t i = shift; i < given.size(); i++) {
                if (given[i]) { a.push_back(given[i]); continue; }
                // an empty list in the place of the open argument is not used for deduction
                auto* e = new (c) InitListExpr(c, loc, {}, loc, false);
                e->setType(c.VoidTy);
                a.push_back(e);
            }
            sema::TemplateDeductionInfo info(loc);
            FunctionDecl* spec = nullptr;
            Sema::SFINAETrap trap(s);
            EnterExpressionEvaluationContext ev(s, Sema::ExpressionEvaluationContext::Unevaluated);
            Expr* ob = shift ? given[0] : sh.object;
            if (f.member && !ob) { r.status = 2; return r; }
            TemplateArgumentListInfo targs = sh.targs;
            auto k = s.DeduceTemplateArguments(t, sh.has_targs ? &targs : nullptr, a, spec, info, false, false, false,
                                               f.member ? ob->getType() : QualType(), f.member ? ob->Classify(c) : Expr::Classification::makeSimpleLValue(), false,
                                               [](ArrayRef<QualType>, bool) { return false; });
            if (k == TemplateDeductionResult::Incomplete || k == TemplateDeductionResult::InvalidExplicitArguments) {
                r.status = k == TemplateDeductionResult::Incomplete ? 2 : 0;
                if (!is_open(fd->getReturnType())) r.result = fd->getReturnType();
                for (size_t i = 0; i < n && i < fd->getNumParams(); i++) if (!fd->getParamDecl(i)->getType()->isDependentType()) r.params[i + shift] = fd->getParamDecl(i)->getType();
                return r;
            }
            if (k != TemplateDeductionResult::Success || !spec) { r.status = 0; return r; }
            fd = spec;
        }
        auto loose = [&](unsigned i) {     // a pack that only the open argument could give
            if (!t || i >= t->getTemplatedDecl()->getNumParams()) return false;
            auto* ps = t->getTemplateParameters();
            llvm::SmallBitVector used(ps->size());
            TemplateArgument pattern(t->getTemplatedDecl()->getParamDecl(i)->getType());
            s.MarkUsedTemplateParameters(ArrayRef<TemplateArgument>(pattern), ps->getDepth(), used);
            auto* a = fd->getTemplateSpecializationArgs();
            for (unsigned q = 0; a && q < ps->size() && q < a->size(); q++) if (used[q] && ps->getParam(q)->isTemplateParameterPack() && !a->get(q).pack_size()) return true;
            return false;
        };
        r.result = fd->getReturnType();
        if (!r.result.isNull() && r.result->isUndeducedType()) r.result = {};
        for (size_t i = 0; i < n && i < fd->getNumParams(); i++) {
            QualType q = fd->getParamDecl(i)->getType();
            if (!given[i + shift] && (loose(i) || (strict() && t && only_from(t, fd, sh, given, i, shift)))) continue;
            r.params[i + shift] = q;
            if (!given[i + shift] || is_open(q)) continue;
            Expr* e = given[i + shift];
            if (isa<InitListExpr>(e)) continue;
            if (rules.binds_references && q->isReferenceType()) { if (!binds(e, q)) { r.status = 0; return r; } continue; }
            auto k = s.TryImplicitConversion(e, q, false, Sema::AllowedExplicit::None, false, false, false);
            if (k.isBad()) { r.status = 0; return r; }
        }
        if (shift && given[0]) {
            QualType ot = cast<CXXMethodDecl>(fd)->getFunctionObjectParameterType();
            if (!ot.isConstQualified() && given[0]->getType().isConstQualified()) r.status = 0;
        }
        return r;
    }
    static bool has_pack(FunctionDecl* f) { for (auto* q : f->parameters()) if (q->isParameterPack()) return true; return false; }
    static bool any_open(const TemplateArgumentListInfo& l) {
        for (auto& a : l.arguments()) if (a.getArgument().isDependent()) return true;
        return false;
    }

    Side look_open_class(FunctionDecl* fd, FunctionTemplateDecl* t, const Shape& sh, Side r) {
        r.status = 2;
        if (t) return r;
        auto* k = sh.open_class->getAs<TemplateSpecializationType>();
        auto* td = cast<ClassTemplateDecl>(k->getTemplateName().getAsTemplateDecl());
        std::vector<TemplateArgument> a(k->template_arguments().begin(), k->template_arguments().end());
        if (a.size() != td->getTemplateParameters()->size()) return r;
        r.result = subst(c.getCanonicalType(fd->getReturnType()), td, a);
        for (size_t i = 0; i < r.params.size() && i < fd->getNumParams(); i++) r.params[i] = subst(c.getCanonicalType(fd->getParamDecl(i)->getType()), td, a);
        return r;
    }

    // Would C++ pick this candidate if the arguments had these types?
    bool picks(const Shape& sh, const Fn& f, const std::vector<Expr*>& a) {
        questions++;
        EnterExpressionEvaluationContext ev(s, Sema::ExpressionEvaluationContext::Unevaluated);
        OverloadCandidateSet cs(loc, OverloadCandidateSet::CSK_Normal);
        TemplateArgumentListInfo targs = sh.targs;
        for (auto& g : sh.fns) {
            NamedDecl* u = g.d.getDecl()->getUnderlyingDecl();
            if (g.member) {
                Expr* ob = sh.is_operator ? a[0] : sh.object;
                if (!ob) continue;
                auto rest = ArrayRef<Expr*>(a).drop_front(sh.is_operator ? 1 : 0);
                if (auto* t = dyn_cast<FunctionTemplateDecl>(u))
                    s.AddMethodTemplateCandidate(t, g.d, cast<CXXRecordDecl>(t->getDeclContext()), sh.has_targs ? &targs : nullptr, ob->getType(), ob->Classify(c), rest, cs);
                else s.AddMethodCandidate(g.d, ob->getType(), ob->Classify(c), rest, cs);
            } else if (auto* t = dyn_cast<FunctionTemplateDecl>(u)) s.AddTemplateOverloadCandidate(t, g.d, sh.has_targs ? &targs : nullptr, a, cs);
            else s.AddOverloadCandidate(cast<FunctionDecl>(u), g.d, a, cs);
        }
        OverloadCandidateSet::iterator best;
        if (cs.BestViableFunction(s, loc, best) != OR_Success || !best->Function) return false;
        return best->FoundDecl.getDecl()->getUnderlyingDecl()->getCanonicalDecl() == f.d.getDecl()->getUnderlyingDecl()->getCanonicalDecl();
    }

    Verdict judge(const Shape& sh, QualType wanted, bool exact_result = false) {
        Verdict v;
        v.uncertain = is_closed(sh);
        size_t n = sh.args.size();
        v.asks.resize(n);
        v.neutral.resize(n);
        if (is_closed(sh)) return v;
        if (sh.fns.empty()) {
            v.result = sh.proto_result;
            for (size_t i = 0; i < n && i < sh.proto.size(); i++) v.asks[i].push_back(sh.proto[i]);
            v.left = 1;
            return v;
        }
        if (sh.fns.size() > 200) { v.uncertain = true; return v; }
        std::vector<Expr*> given;
        bool any = false;
        for (auto* a : sh.args) { given.push_back(known(a)); any |= !given.back(); }
        struct Left { const Fn* f; Side s; };
        std::vector<Left> left;
        for (auto& f : sh.fns) {
            Side x = look(f, sh, given);
            if (!x.status) continue;
            if (!wanted.isNull() && !is_open(wanted) && !is_open(x.result) && !convertible(x.result, wanted)) continue;
            if (exact_result && !is_open(wanted) && !is_open(x.result) && !places.same(x.result, wanted) && !places.free_pair(x.result, wanted)) continue;
            if (text->reading != Text::plain && !fits_markers(sh, f, x, given)) continue;
            left.push_back({&f, x});
        }
        bool unknown_type = false;          // the parameter's type may not be put in the place of a marked argument
        if (strict()) for (size_t i = 0; i < n; i++) unknown_type |= !given[i] && place(sh.args[i]) != Place::exact;
        if (unknown_type && left.size() > 1) v.uncertain = true;
        if (any && !unknown_type && (left.size() > 1 || sh.open_set)) {
            std::vector<Left> keep;
            for (auto& l : left) {
                std::vector<Expr*> full = given;
                bool ok = l.s.status == 1;
                for (size_t i = 0; i < n; i++)
                    if (!full[i]) {
                        if (l.s.params[i].isNull() || is_open(l.s.params[i])) { ok = false; break; }
                        QualType q = l.s.params[i];
                        full[i] = opaque(q->isRValueReferenceType() ? q.getNonReferenceType() : q.getNonReferenceType(), sh.args[i]->isLValue() ? VK_LValue : VK_PRValue);
                    }
                if (!ok) { v.uncertain = true; keep.push_back(l); continue; }
                if (picks(sh, *l.f, full)) keep.push_back(l);
            }
            left = keep;
        }
        v.left = left.size();
        bool same = !left.empty();
        for (auto& l : left) {
            if (l.s.result.isNull()) same = false;
            else if (v.result.isNull()) v.result = l.s.result;
            else if (!c.hasSameType(v.result, l.s.result)) same = false;
            for (size_t i = 0; i < n; i++) {
                if (l.s.params[i].isNull()) { v.neutral[i] = true; continue; }
                bool dup = false;
                for (auto t : v.asks[i]) dup |= c.hasSameType(bare(t), bare(l.s.params[i]));
                if (!dup) v.asks[i].push_back(l.s.params[i]);
            }
        }
        if (!same || (sh.hidden && any && !rules.trust_operators)) v.result = {};
        return v;
    }

    // Clang's TryImplicitConversion knows no references: a class never "converts" to `const T&`.
    bool binds(Expr* e, QualType ref) {
        QualType to = ref->getPointeeType(), from = e->getType();
        if (e->hasPlaceholderType()) return true;
        bool same = c.hasSameUnqualifiedType(from, to) || (from->isRecordType() && to->isRecordType() && s.IsDerivedFrom(loc, from, to));
        if (from->isArrayType() && to->isArrayType()) same = true;
        if (same && ref->isRValueReferenceType()) return !e->isLValue() && !(from.isConstQualified() && !to.isConstQualified());
        if (same) return to.isConstQualified() || (e->isLValue() && !from.isConstQualified());
        if (ref->isLValueReferenceType() && !to.isConstQualified()) return false;
        auto k = s.TryImplicitConversion(e, to.getUnqualifiedType(), false, Sema::AllowedExplicit::None, false, false, false);
        return !k.isBad();
    }

    bool convertible(QualType from, QualType to) {
        questions++;
        if (from->isVoidType()) return to->isVoidType();
        if (to->isVoidType()) return true;
        auto k = s.TryImplicitConversion(opaque(from, VK_PRValue), to.getNonReferenceType().getUnqualifiedType(), false, Sema::AllowedExplicit::None, false, false, false);
        return !k.isBad();
    }

    static bool index_type(QualType t) {
        for (;;) {
            if (auto* d = t->getAs<TypedefType>()) {
                StringRef n = d->getDecl()->getName();
                if (n == "size_t" || n == "size_type" || n == "difference_type" || n == "ptrdiff_t" || n == "ssize_t" || n == "streamsize") return true;
                t = d->getDecl()->getUnderlyingType();
                continue;
            }
            if (auto* r = t->getAs<ReferenceType>()) { t = r->getPointeeType(); continue; }
            return false;
        }
    }

    void apply(const Shape& sh, QualType wanted, bool subscript = false, bool exact_result = false) {
        Verdict v = judge(sh, wanted, exact_result);
        if (strict()) return apply_strict(sh, v, subscript);
        for (size_t i = 0; i < sh.args.size(); i++) {
            if (v.asks[i].empty()) continue;
            Expr* a = sh.args[i];
            if (v.asks[i].size() == 1) {
                QualType t = v.asks[i][0];
                if (v.neutral[i] || (v.uncertain && v.left > 1)) { offer(a, v.asks[i]); continue; }
                if (index_type(t) && (subscript || !rules.index_param_asks)) { size_use(a); continue; }
                if (subscript && bare(t)->isIntegerType() && !bare(t)->isEnumeralType()) { size_use(a); continue; }
                want(a, t, Weight::use, sh.is_operator ? "operator" : "argument");
            } else offer(a, v.asks[i]);
        }
    }
    void size_use(Expr* a) { if (int h = hole_at(a); h >= 0) holes[h].size_use = true; }
    void offer(Expr* a, const std::vector<QualType>& ts) {
        int h = hole_at(a);
        if (h < 0) return;
        std::vector<QualType> o;
        for (auto t : ts) if (!is_open(t)) o.push_back(decay(t));
        if (!o.empty()) holes[h].options.push_back(o);
    }

    // ─── Strict text (resolve/STRICT_RULE.md, 6.1) ───
    // A declaration, an argument or a return without a marker says the type exactly. An operator does not: a class can have it
    // too (`soft`), unless an index shows that it is a number. A marker only says that something converts.

    enum class Place { exact, marked, unknown };
    bool strict() const { return text->reading == Text::strict; }
    unsigned current = 0;                       // where the last place was

    Place place(Expr* e, Mark* m = nullptr) {
        for (;;) {
            e = Places::written(e);
            if (auto* x = dyn_cast<ParenListExpr>(e); x && x->getNumExprs() == 1) { e = x->getExpr(0); continue; }
            Span at;
            if (!places.span(e, at)) return Place::unknown;
            current = at.first;
            if (text->reading == Text::partly && !text->known.count(at)) return Place::unknown;
            if (auto i = text->marks.find(at); i != text->marks.end()) { if (m) *m = i->second; return Place::marked; }
            auto* x = dyn_cast<ParenExpr>(e);
            if (!x) return Place::exact;
            e = x->getSubExpr();
        }
    }

    void exact_ask(int h, QualType t, const char* why, bool soft = false) {
        if (h < 0 || t.isNull() || t->isVoidType() || vague(t) || is_open(t) || t->isNullPtrType() || t->isFunctionType()) return;
        (soft ? holes[h].soft : holes[h].exact).push_back({t, Weight::use, why, current});
    }
    // `T*` where `const T*` is wanted has no marker, so such a place leaves two answers. `init`: the hole receives.
    void exact(int h, QualType t, bool init, const char* why, bool soft = false) {
        if (t.isNull() || vague(t) || is_open(t)) return;
        t = decay(t);
        if (t->isPointerType() && !t->getPointeeType()->isFunctionType()) {
            QualType to = t->getPointeeType();
            if (init != to.isConstQualified()) {
                either(h, t, soft && !rules.trust_operators);
                return;
            }
        }
        exact_ask(h, t, why, soft);
    }
    void either(int h, QualType pointer, bool soft) {
        QualType a = pointer->getPointeeType(), b = a;
        a.removeLocalConst();
        b.addConst();
        (soft ? holes[h].soft_either : holes[h].either).push_back({c.getPointerType(a), c.getPointerType(b)});
    }
    void named(int h, QualType t) {
        if (h < 0 || t.isNull()) return;
        holes[h].named = true;
        exact_ask(h, decay(t), "named");
    }
    bool number(QualType t) { return !t.isNull() && !vague(t) && !is_open(t) && bare(t)->isArithmeticType(); }

    // e stands inside a marker and t is wanted; one of them has a hole
    void note_marked(Expr* e, QualType t, const Mark& m) {
        if (int h = hole_at(e); h >= 0) { holes[h].marked++; holes[h].numeric |= number(t); named(h, m.source); }
        if (t.isNull()) return;
        for (int h : holes_in(t)) holes[h].marked++;
        if (int h = hole_of(t); h >= 0) { holes[h].numeric |= number(type_of(e)); named(h, m.target); }
    }

    void want_strict(Expr* e, QualType t, Weight w, const char* why) {
        e = Places::written(e);
        if (auto* x = dyn_cast<ParenListExpr>(e); x && x->getNumExprs() == 1) e = Places::written(x->getExpr(0));
        if (auto* l = as_lambda(e)) return grab_signature(l, t);
        if (auto* x = dyn_cast<InitListExpr>(e)) return init_list(t, x, w, why);
        Mark m;
        Place at = place(e, &m);
        if (at == Place::unknown) return;
        if (at == Place::exact) return demand(e, t, why);
        note_marked(e, t, m);
        if (auto* x = dyn_cast<CallExpr>(skip(e)); x && !isa<CXXOperatorCallExpr>(x) && !is_open(t) && !is_move(x)) {
            Shape sh;
            if (shape(x, sh)) apply(sh, t);
        }
    }

    static bool two_sides(Expr* e, BinaryOperatorKind& op, Expr*& l, Expr*& r) {
        if (auto* x = dyn_cast<BinaryOperator>(e)) { op = x->getOpcode(); l = x->getLHS(); r = x->getRHS(); return true; }
        auto* x = dyn_cast<CXXOperatorCallExpr>(e);
        if (!x || x->getNumArgs() != 2 || x->getOperator() == OO_Call || x->getOperator() == OO_Subscript || x->getOperator() == OO_Arrow || x->getOperator() == OO_PlusPlus || x->getOperator() == OO_MinusMinus) return false;
        op = BinaryOperator::getOverloadedOpcode(x->getOperator());
        l = x->getArg(0);
        r = x->getArg(1);
        return true;
    }

    // The type of e is t, exactly.
    void demand(Expr* e, QualType t, const char* why, bool soft = false) {
        e = skip(e);
        if (is_open(t)) { if (QualType u = type_of(e); !is_open(u)) unify(t, u, Weight::init, why); return; }
        if (int h = hole_at(e); h >= 0) return exact(h, t, false, why, soft);
        QualType plain = places.plain(t);
        bool promoted = plain->isIntegerType() && c.hasSameType(plain, c.IntTy);      // the operand can be a smaller number, unless it is a literal
        auto part = [&](Expr* x) {
            if (int h = hole_at(x); promoted && !(h >= 0 && holes[h].literal)) return;
            if (place(x) == Place::exact) demand(x, t, "result", true);
        };
        // `p + 7`: the 7 is a number of the result's type only if the other side is a number
        auto number_side = [&](Expr* x) {
            if (int h = hole_at(x); rules.trust_operators || (h >= 0 && holes[h].literal)) return true;
            return number(type_of(x));
        };
        if (auto* x = dyn_cast<UnaryOperator>(e)) {
            if ((x->getOpcode() == UO_Minus || x->getOpcode() == UO_Plus || x->getOpcode() == UO_Not) && plain->isArithmeticType()) part(x->getSubExpr());
            if (x->getOpcode() == UO_AddrOf && plain->isPointerType() && !plain->getPointeeType()->isVoidType()) demand(x->getSubExpr(), plain->getPointeeType().getUnqualifiedType(), "address");
            return;
        }
        if (auto* x = dyn_cast<ConditionalOperator>(e)) {
            for (Expr* a : {x->getTrueExpr(), x->getFalseExpr()}) if (place(a) == Place::exact) demand(a, t, why, soft);
            return;
        }
        BinaryOperatorKind op;
        Expr *l, *r;
        if (two_sides(e, op, l, r)) {
            if (op == BO_Comma) return demand(r, t, why, soft);
            if (!plain->isArithmeticType() || plain->isBooleanType() || BinaryOperator::isAssignmentOp(op) || BinaryOperator::isComparisonOp(op) || BinaryOperator::isLogicalOp(op) || BinaryOperator::isPtrMemOp(op)) return;
            if (op == BO_Sub && c.hasSameType(plain, c.getCanonicalType(c.getPointerDiffType()))) return;     // could be two pointers
            for (Expr* x : {l, r}) if (QualType u = type_of(x); !is_open(u) && !bare(u)->isArithmeticType()) return;     // `p + 7` is a pointer
            if (number_side(r)) part(l);
            if (!BinaryOperator::isShiftOp(op) && number_side(l)) part(r);
            return;
        }
        if (soft && !rules.trust_operators) return;        // an operator says nothing certain about what is inside a call
        if (auto* x = dyn_cast<CallExpr>(e); x && !isa<CXXOperatorCallExpr>(x)) {
            if (is_move(x)) return demand(x->getArg(0), t, why);
            Shape sh;
            if (shape(x, sh)) {
                apply(sh, t, false, true);
                if (sh.has_targs && any_open(sh.targs)) return template_answers(sh, t, Weight::use);
            }
        }
        if (QualType u = type_of(e); !vague(u) && is_open(u)) unify(u, t, Weight::use, "shape");
    }

    void binary_strict(BinaryOperatorKind op, Expr* l, Expr* r, CXXOperatorCallExpr* oc) {
        if (op == BO_LAnd || op == BO_LOr || op == BO_Comma) return;
        int hl = hole_at(l), hr = hole_at(r);
        if (op == BO_Assign) {
            QualType tl = type_of(l);
            if (hl >= 0) {
                holes[hl].assigned = true;
                // a class can have an operator= for whatever stands here
                if (is_null(r)) { holes[hl].pointer |= rules.trust_operators && place(r) == Place::exact; return; }
                QualType u = type_of(r);
                if (!rules.trust_operators && !is_open(u) && !as_lambda(r) && !isa<InitListExpr>(skip(r)) && place(r) == Place::exact) { exact(hl, u, true, "assignment", true); return; }
                bool text = !is_open(u) && (decay(u)->isAnyCharacterType() || (decay(u)->isPointerType() && decay(u)->getPointeeType()->isAnyCharacterType()));
                // `name = "x"` has no marker, and the class has an operator for it
                if (text && place(r) == Place::exact) { exact(hl, u, true, "assignment", true); return; }
                return want_strict(r, tl, Weight::use, "assignment");
            }
            if (vague(tl) || is_open(tl)) return;
            if (!bare(tl)->isRecordType()) return want_strict(r, tl, Weight::use, "assignment");
            Shape sh;
            sh.args = {l, r};
            sh.is_operator = sh.members_only = true;
            add_members(sh, tl, c.DeclarationNames.getCXXOperatorName(OO_Equal));
            if (!sh.fns.empty()) apply(sh, {});
            return;
        }
        QualType tl = type_of(l), tr = type_of(r);
        bool kl = !is_open(tl), kr = !is_open(tr);
        if (kl == kr) return;
        QualType t = decay(kl ? tl : tr);
        if (t->isRecordType()) return class_operator(op, l, r, oc);
        if (BinaryOperator::isShiftOp(op) || BinaryOperator::isShiftAssignOp(op)) return;
        Mark ml, mr;
        Place pl = place(l, &ml), pr = place(r, &mr);
        if (pl == Place::unknown || pr == Place::unknown) return;
        if (pl != Place::exact || pr != Place::exact) {
            for (auto [h, mine, m, other] : {std::tuple(hl, pl, &ml, &mr), std::tuple(hr, pr, &mr, &ml)}) {
                if (h < 0) continue;
                holes[h].marked++;
                holes[h].numeric |= number(t);
                named(h, m->source);
                if (mine == Place::exact) named(h, other->target);     // its type is the one the other side becomes
            }
            return;
        }
        if (t->isNullPtrType()) return;
        Expr* open = kl ? r : l;
        if (t->isPointerType()) {
            if (BinaryOperator::isComparisonOp(op) || (op == BO_Sub && kr)) {
                if (!rules.trust_operators) { if (int h = hole_at(open); h >= 0 && !t->getPointeeType()->isFunctionType()) either(h, t, true); return; }
                // `name == "x"` has no marker either: a class of text has the operator
                if (t->getPointeeType()->isAnyCharacterType()) { if (int h = hole_at(open); h >= 0) exact_ask(h, t, "operand", true); return; }
                if (int h = hole_at(open); h >= 0) { exact(h, t, true, "operand"); exact(h, t, false, "operand"); }
            }
            return;
        }
        demand(open, t, "operand", !rules.trust_operators || !BinaryOperator::isComparisonOp(op));
    }

    // `$to(x) + y`: the sum has y's type, whatever x is.
    Expr* sum_strict(BinaryOperatorKind op, Expr* l, Expr* r, Expr* kl, Expr* kr) {
        Expr* k = kl ? kl : kr;
        if (!BinaryOperator::isMultiplicativeOp(op) && !BinaryOperator::isAdditiveOp(op) && !BinaryOperator::isBitwiseOp(op)) return nullptr;
        if (!number(k->getType()) || place(kl ? l : r) != Place::exact || place(kl ? r : l) != Place::marked) return nullptr;
        if (int h = hole_at(kl ? r : l); !rules.trust_operators && !(h >= 0 && holes[h].literal)) return nullptr;      // a class derived from one with this operator
        return ask_sema([&] { return s.BuildBinOp(svc.scope(), loc, op, k, k); });
    }

    void cases_strict(SwitchStmt* w, int h) {
        for (auto* k = w->getSwitchCaseList(); k; k = k->getNextSwitchCase()) {
            auto* v = dyn_cast<CaseStmt>(k);
            if (!v || v->getLHS()->isTypeDependent()) continue;
            Mark m;
            Place at = place(v->getLHS(), &m);
            if (at == Place::exact) exact_ask(h, bare(Places::written(v->getLHS())->getType()), "case");
            else if (at == Place::marked) { holes[h].marked++; holes[h].numeric = true; named(h, m.target); }
        }
    }

    void arms_strict(ConditionalOperator* x) {
        auto arm = [&](Expr* a, Expr* b) {
            Mark ma, mb;
            Place pa = place(a, &ma), pb = place(b, &mb);
            if (pa == Place::unknown || pb == Place::unknown || type_of(a).isNull() || !is_open(type_of(a))) return;
            QualType t = type_of(b);
            if (is_open(t) || t->isNullPtrType()) return;
            int h = hole_at(a);
            if (pa == Place::exact && pb == Place::exact) {
                if (QualType d = decay(t); !rules.trust_operators && d->isPointerType() && !d->getPointeeType()->isFunctionType()) { if (h >= 0) either(h, d, false); return; }
                demand(a, t, "other arm");
                if (h >= 0 && decay(t)->isPointerType()) exact(h, t, true, "other arm");
            } else if (h >= 0) { holes[h].marked++; named(h, ma.source); if (pa == Place::exact) named(h, mb.target); }
        };
        arm(x->getTrueExpr(), x->getFalseExpr());
        arm(x->getFalseExpr(), x->getTrueExpr());
    }

    // An argument is marked exactly if this candidate converts it.
    bool fits_markers(const Shape& sh, const Fn& f, const Side& x, const std::vector<Expr*>& given) {
        for (size_t i = 0; i < given.size() && i < x.params.size(); i++) {
            if (!given[i] || x.params[i].isNull() || is_open(x.params[i]) || isa<InitListExpr>(given[i])) continue;
            if (sh.is_operator && i == 0) continue;
            Mark m;
            Place at = place(sh.args[i], &m);
            if (at == Place::unknown || (sh.subscript && bare(x.params[i])->isIntegerType())) continue;
            QualType t = Places::written(given[i])->getType();
            if (t->isPlaceholderType() || as_lambda(given[i])) continue;
            if ((at == Place::exact) != (places.same(t, x.params[i]) || places.free_pair(t, x.params[i]))) return false;
            if (at == Place::marked && !m.target.isNull() && !places.same(m.target, x.params[i])) return false;
        }
        return true;
    }

    void apply_strict(const Shape& sh, const Verdict& v, bool subscript) {
        for (size_t i = 0; i < sh.args.size(); i++) {
            Expr* a = sh.args[i];
            if (v.asks[i].empty() || (sh.is_operator && i == 0 && known(a))) continue;
            if (as_lambda(a) || isa<InitListExpr>(skip(a))) { if (v.asks[i].size() == 1 && !v.neutral[i] && !(v.uncertain && v.left > 1)) want_strict(a, v.asks[i][0], Weight::use, "argument"); continue; }
            Mark m;
            Place at = place(a, &m);
            if (at == Place::unknown) continue;
            if (auto* x = dyn_cast<CallExpr>(skip(a)); at == Place::exact && x && is_move(x)) a = x->getArg(0);
            bool all_numbers = true, index = false;
            for (auto t : v.asks[i]) { all_numbers &= number(t); index |= subscript && !is_open(t) && bare(t)->isIntegerType(); }
            bool sure = !v.neutral[i] && !(v.uncertain && v.left > 1);
            if (index) { if (int h = hole_at(a); h >= 0 && sure && all_numbers && at == Place::exact) holes[h].index = true; continue; }
            // C++ also looks for the operator, or for a function of this name, in the class that is not known yet
            const bool soft = !rules.trust_operators && ((sh.is_operator && !sh.members_only) || sh.hidden);
            if (at == Place::marked) { note_marked(a, v.asks[i].size() == 1 || all_numbers ? v.asks[i][0] : QualType(), m); continue; }
            if (sure && v.asks[i].size() == 1) { demand(a, v.asks[i][0], sh.is_operator ? "operator" : "argument", soft); continue; }
            int h = hole_at(a);
            if (h < 0) continue;
            std::vector<QualType> o;
            for (auto t : v.asks[i]) {
                if (is_open(t)) { sure = false; continue; }
                t = decay(t);
                if (t->isNullPtrType()) continue;
                o.push_back(t);
                if (t->isPointerType() && t->getPointeeType().isConstQualified()) o.push_back(c.getPointerType(t->getPointeeType().getUnqualifiedType()));
            }
            if (!o.empty()) (sure && !soft ? holes[h].overloads : holes[h].options).push_back(o);
        }
    }

    void variable_strict(VarDecl* v) {
        QualType t = v->getType();
        Expr* i = v->getInit();
        int h = hole_of(t);
        if (Expr* r = range_of(v)) {
            Mark m;
            Place at = place(r, &m);
            if (at == Place::marked) { for (int g : holes_in(t)) holes[g].marked++; if (h >= 0) named(h, m.target); }
            if (at != Place::exact) return;
            QualType e = element(type_of(r));
            if (!e.isNull() && is_open(t) && !is_open(e)) unify(t, e, Weight::init, "loop range");
            return;
        }
        if (!i && h >= 0) holes[h].uninitialised = true;
        if (!i || t->isUndeducedType() || t->getContainedDeducedType()) return;
        if (auto* l = dyn_cast<ParenListExpr>(i)) {
            if (!is_open(t)) return construct(t, ArrayRef<Expr*>(l->getExprs(), l->getNumExprs()), true);
            // `$_ v(x)`: a written constructor call has no marker
            if (h >= 0 && l->getNumExprs() == 1) if (QualType u = type_of(l->getExpr(0)); !is_open(u) && !u->isNullPtrType()) holes[h].maybe.push_back(decay(u));
            return;
        }
        if (!is_open(t)) {
            if (auto* k = dyn_cast<CXXConstructExpr>(i); k && !i->isInstantiationDependent() && !as_lambda(i)) return;
            return want_strict(i, t, Weight::init, "initialiser");
        }
        if (h < 0) {
            if (auto* l = dyn_cast<InitListExpr>(skip(i))) init_list(t, l, Weight::init, "initialiser");
            else want_strict(i, t, Weight::init, "initialiser");
            return;
        }
        // the same where Clang keeps the argument without its parentheses
        if (!rules.trust_operators && v->getInitStyle() == VarDecl::CallInit) { if (QualType u = type_of(i); !is_open(u) && !u->isNullPtrType()) holes[h].maybe.push_back(decay(u)); return; }
        if (isa<InitListExpr>(skip(i))) { holes[h].uninitialised = true; return; }     // `$_ a = {}`: an array as well
        if (is_null(i)) { holes[h].pointer |= place(i) == Place::exact; return; }
        if (isa<StringLiteral>(skip(i)) && place(i) == Place::exact) { holes[h].uninitialised |= !rules.trust_operators; exact(h, i->getType(), true, "initialiser", true); return; }     // or an array of characters
        if (t->isReferenceType() && place(i) == Place::exact) {
            if (QualType u = type_of(i); !is_open(u)) { if (t->getPointeeType().isConstQualified() && !u.getNonReferenceType()->isArrayType()) exact(h, u, true, "initialiser"); else exact_ask(h, bare(u), "initialiser"); }
            return;
        }
        want_strict(i, t, Weight::init, "initialiser");
    }

    // ─── Initialisation ───

    void construct(QualType t, ArrayRef<Expr*> args, bool written_out = false) {
        auto* r = t->getAsCXXRecordDecl();
        if (!r || is_open(t)) {
            if (!is_open(t) && args.size() == 1) want(args[0], t, Weight::init, "initialiser");
            return;
        }
        if (s.RequireCompleteType(loc, t, 0) || !r->hasDefinition()) return;
        Shape sh;
        sh.args.assign(args.begin(), args.end());
        for (auto* d : s.LookupConstructors(r->getDefinition())) {
            auto* u = d->getUnderlyingDecl();
            if (auto* k = dyn_cast<CXXConstructorDecl>(u); k && k->isCopyOrMoveConstructor() && written_out && !rules.explicit_asks) continue;
            if (isa<CXXConstructorDecl, FunctionTemplateDecl>(u)) add_function(sh, DeclAccessPair::make(d, d->getAccess()));
        }
        apply(sh, {});
    }

    // `{x}` can start a class or an array one level further in, or be a copy of the whole.
    bool nests(QualType t) {
        t = bare(t);
        if (t->isArrayType()) return true;
        auto* r = t->getAsCXXRecordDecl();
        return r && r->hasDefinition() && r->isAggregate();
    }
    void init_list(QualType t, InitListExpr* x, Weight w, const char* why) {
        if (vague(t)) return;
        t = t.getNonReferenceType();
        const bool careful = strict() && !rules.trust_operators;
        auto item = [&](Expr* e, QualType q, bool unclear) {
            if (!careful || !unclear) return want(e, q, w, why);
            if (int h = hole_at(e); h >= 0 && !is_open(q) && place(e) == Place::exact) holes[h].maybe.push_back(decay(q));
        };
        if (auto* a = c.getAsArrayType(t)) { for (auto* e : x->inits()) item(e, a->getElementType(), nests(a->getElementType())); return; }
        if (is_open(t)) {
            if (auto* k = t->getAs<TemplateSpecializationType>(); k && k->getTemplateName().getAsTemplateDecl() && k->getTemplateName().getAsTemplateDecl()->isInStdNamespace() && !element(t).isNull())
                for (auto* e : x->inits()) {
                    Expr* q = known(e);
                    if (!q || !literal(e).isNull()) continue;
                    // `{p, q}` can be two elements or a range; two numbers without a marker are elements
                    if (careful && (place(e) != Place::exact || !number(q->getType()))) { if (int h = hole_of(element(t)); h >= 0 && place(e) == Place::exact) holes[h].maybe.push_back(decay(q->getType())); continue; }
                    unify(element(t), q->getType(), Weight::use, "element");
                }
            return;
        }
        auto* r = t->getAsCXXRecordDecl();
        if (!r) { if (x->getNumInits() == 1) want(x->getInit(0), t, w, why); return; }
        if (s.RequireCompleteType(loc, t, 0) || !r->hasDefinition()) return;
        if (r->isAggregate() && !r->getNumBases()) {
            unsigned i = 0;
            for (auto* f : r->fields()) {
                if (i >= x->getNumInits() || isa<DesignatedInitExpr>(x->getInit(i))) break;
                item(x->getInit(i++), f->getType(), nests(f->getType()) || x->getNumInits() == 1);
            }
            for (auto* e : x->inits())
                if (auto* d = dyn_cast<DesignatedInitExpr>(e); d && d->size() == 1 && d->getDesignator(0)->isFieldDesignator())
                    for (auto* f : r->fields()) if (f->getIdentifier() == d->getDesignator(0)->getFieldName()) want(d->getInit(), f->getType(), w, "field");
            return;
        }
        for (auto* d : s.LookupConstructors(r->getDefinition())) {
            auto* k = dyn_cast<CXXConstructorDecl>(d->getUnderlyingDecl());
            if (!k || !k->getNumParams()) continue;
            QualType el;
            if (s.isStdInitializerList(k->getParamDecl(0)->getType(), &el)) { for (auto* e : x->inits()) item(e, el, true); return; }
        }
        construct(t, x->inits());
    }

    void variable(VarDecl* v) {
        if (strict()) return variable_strict(v);
        QualType t = v->getType();
        Expr* i = v->getInit();
        if (Expr* r = range_of(v)) {
            QualType e = element(type_of(r));
            if (!e.isNull() && is_open(t) && !is_open(e)) unify(t, e, Weight::init, "loop range");
            return;
        }
        if (!i && hole_of(t) >= 0) holes[hole_of(t)].uninitialised = true;
        bool direct = false;
        if (!i || t->isUndeducedType() || t->getContainedDeducedType()) return;
        if (auto* l = dyn_cast<ParenListExpr>(i)) {
            if (!is_open(t)) { construct(t, ArrayRef<Expr*>(l->getExprs(), l->getNumExprs()), true); return; }
            direct = true;
            if (l->getNumExprs() != 1) return;
            i = l->getExpr(0);
        }
        if (!is_open(t)) {
            if (auto* k = dyn_cast<CXXConstructExpr>(i); k && !i->isInstantiationDependent() && !as_lambda(i)) return;
            want(i, t, Weight::init, "initialiser");
            return;
        }
        int h = hole_of(t);
        if (h < 0) {        // vector<$a> v = e
            if (auto* l = dyn_cast<InitListExpr>(skip(i))) init_list(t, l, Weight::init, "initialiser");
            else if (Expr* k = known(i)) unify(t, k->getType(), Weight::init, "initialiser");
            return;
        }
        if (isa<InitListExpr>(skip(i)) || is_null(i)) return;
        if (QualType l = literal(i); !l.isNull()) { ask(h, l, Weight::hint, "literal"); own(h, l); return; }
        if (Expr* k = known(i)) {
            QualType u = k->getType();
            if (direct && !rules.explicit_asks) { holes[h].maybe.push_back(decay(u)); return; }
            if (t->isReferenceType()) holes[h].asks.push_back({bare(u), Weight::init, "initialiser"});
            else ask(h, u, Weight::init, "initialiser");
            return;
        }
        want(i, t, Weight::init, "initialiser");
        pending_inside(h, i);
    }

    // ─── Grabs ───

    int grab_index(LambdaExpr* l) {
        for (size_t i = 0; i < grabs.size(); i++) if (grabs[i].fn == l) return i;
        return -1;
    }

    // std::function<bool(voice&)> or a function pointer says what it will pass
    void grab_signature(LambdaExpr* l, QualType t) {
        if (is_open(t)) return;
        t = bare(t);
        const FunctionProtoType* f = nullptr;
        if (t->isPointerType()) f = t->getPointeeType()->getAs<FunctionProtoType>();
        else if (auto* r = dyn_cast_or_null<ClassTemplateSpecializationDecl>(t->getAsCXXRecordDecl()); r && r->getTemplateArgs().size() && r->getTemplateArgs()[0].getKind() == TemplateArgument::Type)
            f = r->getTemplateArgs()[0].getAsType()->getAs<FunctionProtoType>();
        if (!f) return;
        int g = grab_index(l);
        if (g >= 0) grabs[g].signature = true;
        auto* op = l->getCallOperator();
        for (unsigned i = 0; i < op->getNumParams() && i < f->getNumParams(); i++) {
            QualType t = op->getParamDecl(i)->getType();
            if (int h = hole_of(t); strict() && !rules.trust_operators && h >= 0) { if (!is_open(f->getParamType(i))) holes[h].maybe.push_back(decay(f->getParamType(i))); continue; }     // the lambda may convert, and no marker can show it
            unify(t, f->getParamType(i), strict() ? Weight::init : Weight::use, "receiver");
        }
    }

    void call_lambda(LambdaExpr* l, ArrayRef<Expr*> args) {
        auto* op = l->getCallOperator();
        for (unsigned i = 0; i < op->getNumParams() && i < args.size(); i++) {
            QualType t = op->getParamDecl(i)->getType();
            if (is_open(t)) {
                if (strict() && place(args[i]) != Place::exact) { for (int h : holes_in(t)) holes[h].marked++; continue; }
                if (QualType k = literal(args[i]); !k.isNull() && (!strict() || k->isNullPtrType())) { if (int h = hole_of(t); h >= 0) ask(h, k, Weight::hint, "literal"); }
                else if (Expr* k = known(args[i])) unify(t, k->getType(), Weight::init, "caller in this function");
            } else want(args[i], t, Weight::use, "argument");
        }
    }

    // ─── The walk ───

    void later(std::function<void()> f) { work.push_back(std::move(f)); }

    void note_holes_of(Expr* e) {
        if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e); x && x->getNumArgs() == 1) {
            int h = hole_of(x->getTypeAsWritten());
            Expr* a = x->getArg(0)->IgnoreParenImpCasts();
            if (h < 0) return;
            if (auto* i = dyn_cast<IntegerLiteral>(a)) { holes[h].literal = true; holes[h].number = llvm::APSInt(i->getValue(), i->getType()->isUnsignedIntegerType()); }
            if (auto* f = dyn_cast<FloatingLiteral>(a)) {
                holes[h].literal = holes[h].pointed = true;
                holes[h].real = f->getValueAsApproximateDouble();
                holes[h].fractional = !f->getValue().isInteger();
                if (!holes[h].fractional) holes[h].number = llvm::APSInt(llvm::APInt(64, uint64_t(int64_t(holes[h].real)), true), false);
            }
        }
        Expr* base = nullptr;            // *x and x[i]: not a number
        if (auto* u = dyn_cast<UnaryOperator>(e); u && u->getOpcode() == UO_Deref) base = u->getSubExpr();
        if (auto* a = dyn_cast<ArraySubscriptExpr>(e)) base = a->getLHS();
        if (auto* o = dyn_cast<CXXOperatorCallExpr>(e); o && ((o->getOperator() == OO_Star && o->getNumArgs() == 1) || o->getOperator() == OO_Subscript || o->getOperator() == OO_Arrow)) base = o->getArg(0);
        if (int h = base ? hole_at(base) : -1; h >= 0) holes[h].structured = true;
        if (auto* m = dyn_cast<CXXDependentScopeMemberExpr>(e); m && !m->isImplicitAccess())
            if (int h = hole_at(m->getBase()); h >= 0 && m->getMember().isIdentifier()) holes[h].members.insert((m->isArrow() ? "->" : ".") + m->getMember().getAsString());
    }

    void walk(Stmt* x, QualType result, CallExpr* around = nullptr) {
        if (!x) return;
        if (auto* f = dyn_cast<CXXForRangeStmt>(x)) {
            ranges[f->getLoopVariable()] = f->getRangeInit();
            auto* v = f->getLoopVariable();
            later([=, this] { variable(v); });
            walk(f->getInit(), result);
            walk(f->getRangeInit(), result);
            walk(f->getBody(), result);
            return;
        }
        if (auto* d = dyn_cast<DeclStmt>(x)) {
            for (auto* y : d->decls())
                if (auto* v = dyn_cast<VarDecl>(y)) {
                    later([=, this] { variable(v); });
                    walk(v->getInit(), result);
                }
            return;
        }
        if (auto* r = dyn_cast<ReturnStmt>(x)) {
            if (r->getRetValue() && !result.isNull()) later([=, this] { want(r->getRetValue(), result, Weight::use, "return"); });
            walk(r->getRetValue(), result);
            return;
        }
        if (auto* l = dyn_cast<LambdaExpr>(x)) {
            bool open = false;
            for (auto* q : l->getCallOperator()->parameters()) open |= hole_of(q->getType()) >= 0;
            if (open) {
                for (auto* q : l->getCallOperator()->parameters()) if (int h = hole_of(q->getType()); h >= 0) holes[h].pin_of = grabs.size();
                auto [f, o] = c.getSourceManager().getDecomposedLoc(l->getBeginLoc());
                grabs.push_back({l, around, o - p.body_start});
            }
            for (unsigned i = 0; i < l->capture_size(); i++)
                if (auto* y = l->capture_init_begin()[i]; y && l->isInitCapture(l->capture_begin() + i)) walk(y, result);
            walk(l->getBody(), l->hasExplicitResultType() ? l->getCallOperator()->getReturnType() : QualType());
            return;
        }
        if (auto* w = dyn_cast<SwitchStmt>(x)) later([=, this] {
            int h = hole_at(w->getCond());
            if (strict() && h >= 0) return cases_strict(w, h);
            for (auto* k = w->getSwitchCaseList(); k && h >= 0; k = k->getNextSwitchCase())
                if (auto* v = dyn_cast<CaseStmt>(k)) if (Expr* e = known(v->getLHS()); e && skip(e)->getType()->isEnumeralType()) ask(h, skip(e)->getType(), Weight::use, "case");
        });
        if (auto* e = dyn_cast<Expr>(x)) { note_holes_of(e); expression(e); }
        auto* k = dyn_cast<CallExpr>(x);
        for (auto* y : x->children()) walk(y, result, k ? k : (isa<Expr>(x) ? around : nullptr));
    }

    void expression(Expr* e) {
        if (auto* x = dyn_cast<BinaryOperator>(e)) later([=, this] { binary(x->getOpcode(), x->getLHS(), x->getRHS(), nullptr); });
        else if (auto* x = dyn_cast<CXXOperatorCallExpr>(e)) {
            auto op = x->getOperator();
            if (op == OO_Call) {
                later([=, this] {
                    if (LambdaExpr* l = lambda_behind(x->getArg(0))) return call_lambda(l, ArrayRef<Expr*>(x->getArgs() + 1, x->getNumArgs() - 1));
                    Shape sh;
                    if (shape(x, sh)) apply(sh, {});
                });
            } else if (op == OO_Subscript) later([=, this] { Shape sh; if (shape(x, sh)) apply(sh, {}, true); });
            else if (x->getNumArgs() == 2 && op != OO_PlusPlus && op != OO_MinusMinus && op != OO_Arrow && op != OO_Comma && x->isTypeDependent())
                later([=, this] { binary(BinaryOperator::getOverloadedOpcode(op), x->getArg(0), x->getArg(1), x); });
        } else if (auto* x = dyn_cast<ArraySubscriptExpr>(e)) {
            later([=, this] {
                if (int h = hole_at(x->getRHS()); h >= 0) holes[h].size_use = true;
                Expr* b = known(x->getLHS());
                if (int h = strict() ? hole_at(x->getRHS()) : -1; h >= 0 && b && decay(b->getType())->isPointerType() && place(x->getRHS()) == Place::exact) holes[h].index = true;
                if (!b || !b->getType()->isRecordType()) return;
                Shape sh;
                sh.object = b;
                sh.object_type = b->getType();
                sh.args = {x->getRHS()};
                sh.subscript = true;
                add_members(sh, b->getType(), c.DeclarationNames.getCXXOperatorName(OO_Subscript));
                if (!sh.fns.empty()) apply(sh, {}, true);
            });
        } else if (auto* x = dyn_cast<CallExpr>(e)) {
            later([=, this] {
                if (LambdaExpr* l = lambda_behind(x->getCallee())) return call_lambda(l, ArrayRef<Expr*>(x->getArgs(), x->getNumArgs()));
                bool open = x->getCallee()->isTypeDependent();
                for (auto* a : x->arguments()) open |= a->isTypeDependent() || has_open_pin(a);
                if (!open) return;
                Shape sh;
                if (!shape(x, sh)) return;
                reverse_params(sh);
                apply(sh, {});
            });
        } else if (auto* x = dyn_cast<RecoveryExpr>(e)) {
            later([=, this] {
                if (x->subExpressions().size() < 2) return;
                Shape sh;
                for (auto* a : x->subExpressions().drop_front()) sh.args.push_back(const_cast<Expr*>(a));
                if (callee(skip(const_cast<Expr*>(x->subExpressions()[0])), sh)) apply(sh, {});
            });
        } else if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e)) {
            QualType t = x->getTypeAsWritten();
            if (!is_open(t)) later([=, this] {
                std::vector<Expr*> a(x->arg_begin(), x->arg_end());
                if (a.size() == 1 && isa<InitListExpr>(a[0])) init_list(t, cast<InitListExpr>(a[0]), Weight::init, "initialiser");
                else if (t->isRecordType() && !(strict() && a.size() == 1)) construct(t, a, true);
            });
        } else if (auto* x = dyn_cast<CXXNewExpr>(e)) {
            if (auto n = x->getArraySize(); strict() && n && *n) later([=, this] { if (int h = hole_at(*n); h >= 0 && place(*n) == Place::exact) holes[h].index = true; });
            if (!is_open(x->getAllocatedType()) && x->getInitializer()) later([=, this] {
                if (auto* l = dyn_cast<ParenListExpr>(x->getInitializer())) construct(x->getAllocatedType(), ArrayRef<Expr*>(l->getExprs(), l->getNumExprs()));
                else want(x->getInitializer(), x->getAllocatedType(), Weight::init, "initialiser");
            });
        } else if (auto* x = dyn_cast<ConditionalOperator>(e)) {
            later([=, this] {
                if (strict()) return arms_strict(x);
                auto arm = [&](Expr* a, Expr* b) {
                    int h = hole_at(a);
                    if (h < 0) return;
                    Expr* k = known(b);
                    if (!literal(b).isNull() || !k || k->getType()->isArithmeticType()) operand(h, b);
                    else ask(h, k->getType(), Weight::use, "other arm");
                };
                arm(x->getTrueExpr(), x->getFalseExpr());
                arm(x->getFalseExpr(), x->getTrueExpr());
            });
        }
    }

    bool has_open_pin(Expr* a) {
        auto* l = as_lambda(a);
        return l && grab_index(l) >= 0;
    }
    LambdaExpr* lambda_behind(Expr* f) {
        f = skip(f);
        if (auto* m = dyn_cast<MemberExpr>(f)) f = skip(m->getBase());
        if (auto* l = dyn_cast<LambdaExpr>(f)) return grab_index(l) >= 0 ? l : nullptr;
        auto* d = dyn_cast<DeclRefExpr>(f);
        auto* v = d ? dyn_cast<VarDecl>(d->getDecl()) : nullptr;
        auto* l = v && v->getInit() ? dyn_cast<LambdaExpr>(skip(v->getInit())) : nullptr;
        return l && grab_index(l) >= 0 ? l : nullptr;
    }

    // Strict: the type of parameter i comes only from the open argument, or from a default that it would replace.
    bool only_from(FunctionTemplateDecl* t, FunctionDecl* fd, const Shape& sh, const std::vector<Expr*>& given, size_t i, size_t shift) {
        auto* f = t->getTemplatedDecl();
        if (i >= f->getNumParams()) return true;
        auto* ps = t->getTemplateParameters();
        auto uses = [&](size_t n) {
            llvm::SmallBitVector used(ps->size());
            TemplateArgument pattern(f->getParamDecl(n)->getType());
            s.MarkUsedTemplateParameters(ArrayRef<TemplateArgument>(pattern), ps->getDepth(), used);
            return used;
        };
        llvm::SmallBitVector mine = uses(i), others(ps->size());
        for (unsigned q = 0; q < ps->size() && sh.has_targs && q < sh.targs.size(); q++) others.set(q);
        for (size_t n = 0; n + shift < given.size() && n < f->getNumParams(); n++) if (n != i && given[n + shift]) others |= uses(n);
        for (unsigned q = 0; q < ps->size(); q++) if (mine[q] && !others[q]) return true;
        return false;
    }

    // f<$a>(x) and v.push_back(x) with v: vector<$a>: an open parameter is asked for the type of its argument
    void reverse_params(const Shape& sh) {
        if (sh.open_class.isNull() && !(sh.has_targs && any_open(sh.targs))) return;
        std::vector<Expr*> given;
        for (auto* a : sh.args) given.push_back(known(a));
        std::vector<std::vector<QualType>> seen(given.size());
        for (auto& f : sh.fns) {
            Side x = look(f, sh, given);
            if (!x.status) continue;
            for (size_t i = 0; i < given.size(); i++) {
                if (!given[i] || isa<InitListExpr>(given[i]) || x.params[i].isNull() || !is_open(x.params[i])) continue;
                bool dup = false;
                for (auto t : seen[i]) dup |= c.hasSameType(bare(t), bare(x.params[i]));
                if (!dup) seen[i].push_back(x.params[i]);
            }
        }
        for (size_t i = 0; i < given.size(); i++) {
            if (seen[i].size() != 1) continue;
            if (strict()) {
                if (place(sh.args[i]) != Place::exact) { for (int h : holes_in(seen[i][0])) holes[h].marked++; continue; }
                if (QualType k = literal(sh.args[i]); !k.isNull() && k->isNullPtrType()) continue;
                unify(seen[i][0], given[i]->getType(), Weight::init, "parameter");
                continue;
            }
            if (QualType k = literal(sh.args[i]); !k.isNull()) { if (int h = hole_of(seen[i][0]); h >= 0) ask(h, k, Weight::hint, "literal"); }
            else unify(seen[i][0], given[i]->getType(), Weight::use, "parameter");
        }
    }

    void run(std::mt19937* rng) {
        QualType r = isa<CXXConstructorDecl, CXXDestructorDecl>(svc.function()) ? c.VoidTy : svc.function()->getReturnType();
        auto references = [&](CXXMethodDecl* f) { for (auto* q : f->parameters()) if (int h = q->getType()->isReferenceType() ? hole_of(q->getType()) : -1; h >= 0) holes[h].reference = true; };
        references(p.fn->getCallOperator());
        walk(p.fn->getBody(), r);
        for (auto& g : grabs) references(g.fn->getCallOperator());
        if (rng) std::shuffle(work.begin(), work.end(), *rng);
        for (auto& f : work) f();
    }

    // ─── Removing answers ───

    bool has_members(QualType t, const Hole& h) {
        for (auto& m : h.members) {
            bool arrow = m[0] == '-';
            std::string n = m.substr(arrow ? 2 : 1);
            QualType o = bare(t);
            if (arrow && o->isPointerType()) o = o->getPointeeType();
            else if (arrow) { if (!o->isRecordType()) return false; continue; }   // operator->: do not look further
            if (!o->isRecordType()) return false;
            if (s.RequireCompleteType(loc, o, 0)) continue;
            auto* r = o->getAsCXXRecordDecl();
            LookupResult lr(s, &c.Idents.get(n), loc, Sema::LookupMemberName);
            s.LookupQualifiedName(lr, r->getDefinition() ? r->getDefinition() : r);
            lr.suppressDiagnostics();
            if (lr.empty()) return false;
        }
        return true;
    }

    bool holds(QualType t, const Hole& h) {
        if (!h.literal) return true;
        t = bare(t);
        if (t->isRealFloatingType()) return true;
        if (h.pointed && !rules.point_can_be_int) return false;
        if (h.fractional || !t->isIntegerType() || t->isEnumeralType()) return false;
        if (t->isBooleanType()) return h.number == 0 || h.number == 1;
        unsigned w = c.getIntWidth(t);
        return h.number.getActiveBits() <= (t->isSignedIntegerType() ? w - 1 : w);
    }
};

struct Proposal {
    int hole;
    QualType type;
    std::string value;
    bool preferred;
    std::string from;
};

struct Solver {
    Service& svc;
    const Request& r;
    Outcome out;
    std::vector<Meaning> mean;
    std::set<int> refused;
    std::map<unsigned, bool> grab_done;
    std::set<ProbeError> accepted;
    std::mt19937 rng;

    Solver(Service& s, const Request& q) : svc(s), r(q), rng(q.seed) {
        out.holes.resize(q.is_value.size());
        mean.resize(q.is_value.size());
        for (size_t i = 0; i < mean.size(); i++) mean[i].is_value = q.is_value[i];
    }

    // A lambda that captures an open type by copy has no size, and Clang needs one when it goes into a std::function.
    // While such a capture exists the design's generic lambda is used: there the closure is itself dependent.
    ProbeForm form = ProbeForm::generic;
    static bool captures_open(Stmt* x) {
        if (!x) return false;
        if (auto* l = dyn_cast<LambdaExpr>(x)) {
            for (auto& k : l->captures())
                if (k.capturesVariable() && k.getCaptureKind() == LCK_ByCopy && (k.getCapturedVar()->getType()->isDependentType() || k.getCapturedVar()->getType()->isUndeducedType())) return true;
            return captures_open(l->getBody());
        }
        if (auto* d = dyn_cast<DeclStmt>(x))
            for (auto* y : d->decls()) if (auto* v = dyn_cast<VarDecl>(y); v && captures_open(v->getInit())) return true;
        for (auto* y : x->children()) if (captures_open(y)) return true;
        return false;
    }
    static bool has_lambda(const std::string& body) { return body.find('[') != std::string::npos; }

    // Every place that is decided in this probe has a marker in the text, or has none in both.
    static constexpr unsigned marker_id = 1u << 29;
    Probe parse(const std::vector<Meaning>& m) {
        Probe p = plain_parse(m);
        if (r.text.reading == Text::strict && r.text.check && p.fn)
            for (auto& [at, marked] : decided(edges(svc, p, r.own_signature_open)))
                if (marked != bool(r.text.marks.count(at))) p.errors.insert({at.first, marker_id + at.second, marked ? "a marker is missing" : "nothing is converted here"});
        return p;
    }
    Probe plain_parse(const std::vector<Meaning>& m) {
        out.probes++;
        if (r.form == ProbeForm::generic) return svc.parse(r.params, r.body, m, r.form);
        if (form == ProbeForm::generic) {
            Probe p = svc.parse(r.params, r.body, m, form);
            if (p.fn && captures_open(p.fn->getBody())) return p;
            form = ProbeForm::plain;
            out.probes++;
        }
        return svc.parse(r.params, r.body, m, form);
    }

    static void unique(ASTContext& c, std::vector<QualType>& v, QualType t) {
        for (auto u : v) if (c.hasSameType(u, t)) return;
        v.push_back(t);
    }

    std::vector<Proposal> propose_strict(Collector& k) {
        auto& c = k.c;
        std::vector<Proposal> ps;
        out.reports.clear();
        for (size_t i = 0; i < k.holes.size(); i++) {
            auto& h = k.holes[i];
            auto& a = out.holes[i];
            if (!mean[i].open() || refused.count(i)) continue;
            a = {};
            a.shape = h.shape;
            a.named = h.named;
            if (h.impossible) { a.state = State::conflict; a.why_open = "refused"; continue; }
            if (mean[i].is_value) {
                if (h.values.size() == 1 && !h.value_blocked) ps.push_back({int(i), {}, *h.values.begin(), false, "constant"});
                else if (h.values.size() > 1) a.state = State::several, a.why_open = "disagree";
                continue;
            }
            auto fits = [&](QualType t) { return k.has_members(t, h) && k.holds(t, h); };
            auto leave = [&](const std::vector<QualType>& offers, const char* why) { a.state = State::several; a.offers = offers; a.why_open = why; };
            auto propose = [&](QualType t, const std::vector<Ask>& from, const char* other) {
                if (!fits(t)) { a.state = State::conflict; a.offers = {t}; a.why_open = "refused"; for (auto& q : from) out.reports.push_back({q.at, int(i), "refused"}); return; }
                if (t->isPointerType() && (h.uninitialised || (h.reference && !r.rules.trust_operators)) && !h.assigned) return leave({t}, "two answers");       // or an array
                std::string why;
                for (auto& q : from) if (c.hasSameType(q.type, t) && (why.empty() || q.why < why)) why = q.why;
                ps.push_back({int(i), t, "", true, why.empty() ? other : why});
            };
            std::vector<QualType> hard, soft;
            for (auto& q : h.exact) unique(c, hard, q.type);
            for (auto& q : h.soft) unique(c, soft, q.type);
            bool pointer_like = h.structured || h.pointer || !h.members.empty() || std::any_of(hard.begin(), hard.end(), [](QualType t) { return !t->isArithmeticType(); });
            const bool no_pointer = !h.pointer && !hard.empty() && std::none_of(hard.begin(), hard.end(), [](QualType t) { return t->isPointerType(); });
            // an operator says "a number of this type"; a pointer or a class can have the operator as well
            std::erase_if(soft, [&](QualType t) { return t->isPointerType() ? no_pointer : pointer_like; });
            const bool raw = h.pointer || !h.either.empty();        // no class: something else says that it is a pointer
            bool sure = (r.rules.trust_operators ? h.numeric : h.index) || h.literal || !hard.empty();
            for (auto t : soft) if (t->isPointerType() ? h.pointer || (raw && !r.rules.trust_operators) : sure) unique(c, hard, t);
            auto among = [&](const std::vector<QualType>& v, QualType t) { return std::any_of(v.begin(), v.end(), [&](QualType u) { return c.hasSameType(t, u); }); };
            auto disagree = [&] {
                for (auto* list : {&h.exact, &h.soft}) for (auto& q : *list) out.reports.push_back({q.at, int(i), "disagree"});
                leave(hard, "disagree");
            };
            if (hard.size() > 1) { disagree(); continue; }
            std::vector<std::vector<QualType>> sets = h.either;
            if (raw) sets.insert(sets.end(), h.soft_either.begin(), h.soft_either.end());
            sets.insert(sets.end(), h.overloads.begin(), h.overloads.end());
            if (hard.size() == 1) {
                bool inside = true;
                for (auto& o : h.either) if (!among(o, hard[0])) { for (auto t : o) unique(c, hard, t); inside = false; }
                if (!inside) { disagree(); continue; }
                std::vector<Ask> all = h.exact;
                all.insert(all.end(), h.soft.begin(), h.soft.end());
                propose(hard[0], all, "exact");
                continue;
            }
            if (!sets.empty()) {
                std::vector<QualType> both = sets[0];
                for (auto& o : sets) std::erase_if(both, [&](QualType t) { return !among(o, t); });
                std::erase_if(both, [&](QualType t) { return !fits(t); });
                std::vector<QualType> once;
                for (auto t : both) unique(c, once, t);
                if (once.size() == 1) { propose(once[0], {}, "only common option"); continue; }
                if (once.size() == 2 && once[0]->isPointerType() && c.hasSimilarType(once[0], once[1])) {
                    // T* or const T*: a use that a pointer to const cannot have decides
                    QualType loose = once[0]->getPointeeType().isConstQualified() ? once[1] : once[0], tight = c.hasSameType(loose, once[0]) ? once[1] : once[0];
                    auto m = mean;
                    m[i].type = tight;
                    const ProbeForm keep = form;         // the hole is open again afterwards
                    const bool changed = worse(parse(m));
                    form = keep;
                    if (changed) { propose(loose, {}, "changed through it"); continue; }
                }
                if (once.empty()) { for (auto& o : sets) for (auto t : o) unique(c, once, t); hard = once; disagree(); continue; }
                leave(once, "two answers");
                continue;
            }
            std::vector<QualType> offers = soft;
            for (auto& o : h.soft_either) for (auto t : o) unique(c, offers, t);
            for (auto t : h.maybe) unique(c, offers, t);
            for (auto& o : h.options) for (auto t : o) unique(c, offers, t);
            if (!offers.empty()) { leave(offers, "two answers"); continue; }
            a.why_open = h.marked ? "marked" : "silent";
        }
        return ps;
    }

    std::vector<Proposal> propose(Collector& k) {
        if (k.strict()) return propose_strict(k);
        auto& c = k.c;
        std::vector<Proposal> ps;
        std::vector<bool> waiting(k.holes.size()), hinted(k.holes.size());
        std::vector<QualType> hint(k.holes.size());
        for (size_t i = 0; i < k.holes.size(); i++) {
            auto& h = k.holes[i];
            auto& a = out.holes[i];
            if (!mean[i].open() || refused.count(i)) continue;
            a = {};
            a.shape = h.shape;
            if (h.impossible) { a.state = State::conflict; continue; }
            if (mean[i].is_value) {
                if (h.values.size() == 1 && !h.value_blocked) ps.push_back({int(i), {}, *h.values.begin(), false, "constant"});
                else if (h.values.size() > 1) a.state = State::several;
                continue;
            }
            std::vector<QualType> strong, init, use, integer, hints;
            const char *why = "", *weak = "";
            bool floating = false, removed = false, real_use = false;
            for (auto& q : h.asks) {
                if (!k.has_members(q.type, h) || !k.holds(q.type, h)) { removed = q.weight != Weight::hint; continue; }
                switch (q.weight) {
                case Weight::init: unique(c, init, q.type); unique(c, strong, q.type); why = q.why; break;
                case Weight::use: unique(c, use, q.type); unique(c, strong, q.type); real_use = true; if (init.empty()) why = q.why; break;
                case Weight::floating: unique(c, strong, q.type); floating = true; if (!real_use && init.empty()) why = "floating operand"; break;
                case Weight::integer: unique(c, integer, q.type); weak = "integer operand"; break;
                case Weight::hint: unique(c, hints, q.type); break;
                }
            }
            // which asker is named must not depend on the order in which they came
            if (!init.empty()) why = "initialiser"; else if (!use.empty()) why = "use"; else if (!strong.empty()) why = "floating operand";
            if (strong.size() == 1 && h.uninitialised && strong[0]->isPointerType()) {
                // could as well be an array
                a.state = State::several;
                a.offers = strong;
                continue;
            }
            if (floating && init.empty() && use.empty() && h.read_float && !h.wrote_float && !r.rules.reads_ask_float && !h.literal) {
                a.state = State::several;
                a.offers = strong;
                for (auto t : hints) unique(c, a.offers, t);
                if (hints.empty()) unique(c, a.offers, c.IntTy);
                continue;
            }
            if (strong.size() == 1) { ps.push_back({int(i), strong[0], "", true, why}); continue; }
            if (strong.size() > 1 && !r.rules.design && !init.empty()) {
                // a known initialiser decides if the uses can take its type: this is what `auto` would do. An arithmetic
                // conversion at a use could be meant either way.
                bool ok = init.size() == 1;
                for (auto t : strong)
                    if (ok && !c.hasSameType(t, init[0])) ok = !(t->isArithmeticType() && init[0]->isArithmeticType()) && k.convertible(init[0], t);
                if (ok) { ps.push_back({int(i), init[0], "", true, "initialiser over uses"}); continue; }
            }
            if (strong.size() > 1) { a.state = State::several; a.offers = strong; continue; }
            if (removed) { a.state = State::conflict; continue; }
            if (!h.options.empty()) {
                std::vector<QualType> both = h.options[0];
                for (auto& o : h.options) std::erase_if(both, [&](QualType t) { return std::none_of(o.begin(), o.end(), [&](QualType u) { return c.hasSameType(t, u); }); });
                std::erase_if(both, [&](QualType t) { return !k.has_members(t, h) || !k.holds(t, h); });
                if (both.size() == 1) { ps.push_back({int(i), both[0], "", true, "only common option"}); continue; }
                a.state = State::several;
                a.offers = both;
                continue;
            }
            if (!h.maybe.empty()) { a.state = State::several; for (auto t : h.maybe) unique(c, a.offers, t); continue; }
            if (h.blocked && h.literal) continue;
            if (integer.size() == 1) { ps.push_back({int(i), integer[0], "", true, weak}); continue; }
            if (integer.size() > 1) { a.state = State::several; a.offers = integer; continue; }
            if (h.pin_of >= 0) continue;
            if (r.rules.size_use_blocks_int && h.size_use && !h.literal) {
                a.state = State::several;
                a.offers = {c.IntTy, c.getSizeType()};
                continue;
            }
            // no asker: a hint or a default, if nobody can ask later
            waiting[i] = true;
            if (hints.size() == 1) hint[i] = hints[0];
            else if (hints.size() > 1) {
                bool real = false, whole = true;
                for (auto t : hints) real |= t->isRealFloatingType(), whole &= t->isArithmeticType() && !t->isBooleanType() && !t->isCharType();
                if (whole && real && (h.own_real || !h.own_hint || r.rules.reads_ask_float)) hint[i] = c.DoubleTy;
                else { a.state = State::several; a.offers = hints; waiting[i] = false; }
            }
            if (!hint[i].isNull() && !h.literal && !h.own_hint && !r.rules.operand_hints) {
                a.state = State::several;
                a.offers = {hint[i]};
                waiting[i] = false;
                continue;
            }
            if (h.pointed && hint[i].isNull() && !r.rules.point_can_be_int) {
                a.state = State::several;
                a.offers = {c.FloatTy, c.DoubleTy};
                waiting[i] = false;
                continue;
            }
            hinted[i] = !hint[i].isNull();
        }
        if (!ps.empty()) return ps;
        for (size_t i = 0; i < k.holes.size(); i++) {
            auto& h = k.holes[i];
            if (!waiting[i]) continue;
            if (hinted[i]) { ps.push_back({int(i), hint[i], "", true, "literal hint"}); continue; }
            if (!h.literal) continue;
            bool alone = true;
            for (int g : h.pending) alone &= mean[g].open() && waiting[g] && !hinted[g];
            if (alone) ps.push_back({int(i), h.fractional ? QualType(c.DoubleTy) : h.number.getActiveBits() < 32 ? QualType(c.IntTy) : QualType(c.LongTy), "", true, "default"});
        }
        return ps;
    }

    // Order B.4, rule 3: put a generic lambda in the place of the grab and read which types it was instantiated with.
    void ask_receivers(Collector& k, const Probe& p) {
        auto& s = svc.sema();
        auto& c = s.getASTContext();
        std::vector<size_t> order(k.grabs.size());
        for (size_t i = 0; i < order.size(); i++) order[i] = i;
        if (r.seed) std::shuffle(order.begin(), order.end(), rng);
        for (size_t gi : order) {
            auto& g = k.grabs[gi];
            bool open = false;
            for (auto& h : k.holes) if (h.pin_of == int(gi)) open = true;
            if (!open || !g.call || g.signature || grab_done[g.at]) continue;
            bool ready = true;
            for (auto* a : g.call->arguments()) if (Collector::as_lambda(a) != g.fn && !k.known(a)) ready = false;
            if (!ready || g.call->getCallee()->isTypeDependent()) continue;
            QualType result = grab_result(k, g.fn);
            if (result.isNull()) continue;
            grab_done[g.at] = true;
            auto* op = g.fn->getCallOperator();
            auto& sm = c.getSourceManager();
            unsigned e = sm.getDecomposedLoc(g.fn->getBody()->getEndLoc()).second - p.body_start + 1;
            std::string ps;
            for (unsigned i = 0; i < op->getNumParams(); i++) ps += (i ? ", auto&& atv" : "auto&& atv") + std::to_string(i);
            std::string text = r.body.substr(0, g.at) + "[&](" + ps + ") -> " + extra_name + (result->isVoidType() ? std::string(" {}") : std::string(" { return static_cast<") + extra_name + "&&>(*(std::remove_reference_t<" + extra_name + ">*)0); }") + r.body.substr(e);
            if (result->isVoidType() == false && !result->isReferenceType()) {
                text = r.body.substr(0, g.at) + "[&](" + ps + ") -> " + extra_name + " { " + extra_name + " (*atf)() = 0; return atf(); }" + r.body.substr(e);
            }
            out.probes++;
            Probe q = svc.parse(r.params, text, mean, r.form == ProbeForm::generic ? r.form : form, result);
            if (!q.fn) continue;
            FindLambda find;
            LambdaExpr* fn = nullptr;
            CallExpr* call = nullptr;
            find.lambda(q.fn->getBody(), nullptr, [&](LambdaExpr* l, CallExpr* a) {
                if (sm.getDecomposedLoc(l->getBeginLoc()).second - q.body_start == g.at) { fn = l; call = a; }
            });
            if (!fn) continue;
            svc.mute(true);
            if (call && call->getDirectCallee()) s.InstantiateFunctionDefinition(g.fn->getBeginLoc(), call->getDirectCallee(), true, true);
            svc.mute(false);
            auto* ft = fn->getLambdaClass()->getDependentLambdaCallOperator();
            if (!ft) continue;
            std::vector<std::vector<QualType>> seen(op->getNumParams());
            for (auto* sp : ft->specializations())
                for (unsigned i = 0; i < sp->getNumParams() && i < seen.size(); i++) unique(c, seen[i], c.getCanonicalType(k.bare(sp->getParamDecl(i)->getType())));
            for (unsigned i = 0; i < seen.size(); i++) {
                int h = k.hole_of(op->getParamDecl(i)->getType());
                if (h < 0) continue;
                if (seen[i].size() == 1) pins[h] = seen[i][0];
                else none.insert(h);
            }
        }
        for (auto& [h, t] : pins) {
            if (!mean[h].open()) continue;
            if (k.strict() && !r.rules.trust_operators) k.holes[h].maybe.push_back(t);
            else k.holes[h].asks = k.holes[h].exact = {{t, Weight::use, "receiver"}};
        }
    }
    std::map<int, QualType> pins;
    std::set<int> none;

    struct FindLambda {
        template <class F> void lambda(Stmt* x, CallExpr* around, F f) {
            if (!x) return;
            if (auto* l = dyn_cast<LambdaExpr>(x)) { f(l, around); lambda(l->getBody(), nullptr, f); return; }
            if (auto* d = dyn_cast<DeclStmt>(x)) {
                for (auto* y : d->decls()) if (auto* v = dyn_cast<VarDecl>(y)) lambda(v->getInit(), nullptr, f);
                return;
            }
            auto* k = dyn_cast<CallExpr>(x);
            for (auto* y : x->children()) lambda(y, k ? k : (isa<Expr>(x) ? around : nullptr), f);
        }
    };

    QualType grab_result(Collector& k, LambdaExpr* l) {
        if (l->hasExplicitResultType()) return l->getCallOperator()->getReturnType();
        QualType r;
        bool any = false, unknown = false;
        std::function<void(Stmt*)> go = [&](Stmt* x) {
            if (!x || isa<LambdaExpr>(x)) return;
            if (auto* q = dyn_cast<ReturnStmt>(x)) {
                if (!q->getRetValue()) return;
                any = true;
                Expr* e = k.known(q->getRetValue());
                if (e) { if (r.isNull()) r = k.decay(e->getType()); }
                else if (auto* b = dyn_cast<BinaryOperator>(Collector::skip(q->getRetValue())); b && b->isComparisonOp()) { if (r.isNull()) r = k.c.BoolTy; }
                else if (auto* o = dyn_cast<CXXOperatorCallExpr>(Collector::skip(q->getRetValue())); o && o->isComparisonOp()) { if (r.isNull()) r = k.c.BoolTy; }
                else unknown = true;
                return;
            }
            for (auto* y : x->children()) go(y);
        };
        go(l->getBody());
        if (!any) return k.c.VoidTy;
        return unknown && r.isNull() ? QualType() : r;
    }

    std::vector<unsigned> failed;       // where the last probe that was worse went wrong
    bool worse(const Probe& a) {
        failed.clear();
        for (auto& e : a.errors) if (!accepted.count(e)) failed.push_back(e.offset);
        return !a.fn || !failed.empty();
    }

    void run() {
        if (!has_lambda(r.body)) form = ProbeForm::plain;
        Probe p = parse(mean);
        if (!p.fn) return;
        accepted = p.errors;
        for (int round = 0; round < 60; round++) {
            bool open = false;
            for (auto& m : mean) open |= m.open();
            if (!open) break;
            out.rounds++;
            svc.mute(true);
            Collector k(svc, p, r.rules, mean.size(), r.text);
            k.own_signature_open = r.own_signature_open;
            k.run(r.seed ? &rng : nullptr);
            if (!k.type_goals.empty()) k.functions(k.type_goals, r.seed, true);
            svc.mute(false);
            ask_receivers(k, p);
            svc.mute(true);
            if (k.strict()) svc.mute(false);         // it may try a pointer to const
            auto ps = propose(k);
            out.questions += k.questions;
            svc.mute(false);
            if (ps.empty()) break;
            if (r.seed) std::shuffle(ps.begin(), ps.end(), rng);
            auto with = [&](const std::vector<Proposal>& some) {
                auto m = mean;
                for (auto& x : some) { m[x.hole].type = x.type; m[x.hole].value = x.value; }
                return m;
            };
            auto next = with(ps);
            const ProbeForm before = form;
            Probe q = parse(next);
            if (worse(q)) {
                if (k.strict()) form = before;
                std::sort(ps.begin(), ps.end(), [](auto& a, auto& b) { return a.hole < b.hole; });
                std::vector<Proposal> good;
                accept(ps, good, with);
                ps = good;
                next = with(ps);
                q = parse(next);
                if (ps.empty()) { p = q; continue; }
            }
            mean = next;
            for (auto& x : ps) out.holes[x.hole] = {State::solved, x.type, x.value, x.preferred, x.from, {}, {}, {}, x.from == "named"};
            p = q;
            if (round == 59) out.limit = true;
        }
        for (auto& x : refusals) out.reports.push_back(x);
        for (auto& e : p.errors) if (e.id >= marker_id && e.id < 2 * marker_id) out.reports.push_back({e.offset, -1, e.text});
        for (int h : none) if (out.holes[h].state == State::open) out.holes[h].state = State::any_type;
    }

    // Adds to `good` what holds together. Two answers that exclude each other are both refused: taking the first would
    // be a guess. By halves, in the order of the holes, so the result does not depend on the order of the questions.
    template <class F> void accept(const std::vector<Proposal>& some, std::vector<Proposal>& good, F with) {
        if (some.empty()) return;
        auto holds = [&](size_t n, const std::vector<Proposal>& more) {
            std::vector<Proposal> all(good.begin(), good.begin() + n);
            all.insert(all.end(), more.begin(), more.end());
            const ProbeForm before = form;
            const bool bad = worse(parse(with(all)));
            if (r.text.reading == Text::strict) form = before;
            return !bad;
        };
        if (holds(good.size(), some)) { good.insert(good.end(), some.begin(), some.end()); return; }
        if (some.size() > 1) {
            size_t half = some.size() / 2;
            accept(std::vector<Proposal>(some.begin(), some.begin() + half), good, with);
            accept(std::vector<Proposal>(some.begin() + half, some.end()), good, with);
            return;
        }
        refuse(some[0]);
        if (good.empty() || !holds(0, some)) return;
        size_t fits = 0, fails = good.size();        // the first of `good` that excludes it
        while (fails - fits > 1) {
            size_t n = (fits + fails) / 2;
            (holds(n, some) ? fits : fails) = n;
        }
        refuse(good[fails - 1]);
        good.erase(good.begin() + (fails - 1));
    }

    std::vector<Report> refusals;
    void refuse(const Proposal& x) {
        refused.insert(x.hole);
        for (unsigned at : failed) refusals.push_back({at, x.hole, "refused"});
        out.holes[x.hole] = {State::conflict, {}, "", false, x.from, {}, {x.type}, "refused"};
    }
};

}

Probe open_probe(Service& s, const Request& r) {
    Solver v(s, r);
    if (!Solver::has_lambda(r.body)) v.form = ProbeForm::plain;
    return v.plain_parse(v.mean);
}

Outcome solve(Service& s, const Request& r) {
    auto t = std::chrono::steady_clock::now();
    Solver v(s, r);
    v.run();
    v.out.ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
    return v.out;
}

}
