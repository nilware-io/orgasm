#include "marks.h"
#include "clang/AST/StmtCXX.h"
#include "clang/Basic/SourceManager.h"
#include "clang/Lex/Lexer.h"

using namespace clang;

namespace atto {

// ─── Places ───

Expr* Places::written(Expr* e) {
    auto inner = [](Expr* x) {
        for (;;) {
            if (auto* z = dyn_cast<CXXBindTemporaryExpr>(x)) x = z->getSubExpr();
            else if (auto* z = dyn_cast<FullExpr>(x)) x = z->getSubExpr();
            else if (auto* z = dyn_cast<MaterializeTemporaryExpr>(x)) x = z->getSubExpr();
            else return x;
        }
    };
    for (;;) {
        Expr* before = e;
        e = inner(e);
        if (auto* x = dyn_cast<SubstNonTypeTemplateParmExpr>(e)) e = x->getReplacement();
        else if (auto* x = dyn_cast<ImplicitCastExpr>(e)) {
            if (x->getCastKind() == CK_UserDefinedConversion) e = x->getSubExprAsWritten();
            else if (x->getCastKind() == CK_ConstructorConversion) {
                e = inner(x->getSubExpr());
                if (auto* k = dyn_cast<CXXConstructExpr>(e); k && k->getNumArgs() && !k->isListInitialization()) e = k->getArg(0);
            } else e = x->getSubExpr();
        } else if (auto* k = dyn_cast<CXXConstructExpr>(e); k && !isa<CXXTemporaryObjectExpr>(k) && k->getParenOrBraceRange().isInvalid() &&
                   !k->isListInitialization() && k->getNumArgs() && !isa<CXXDefaultArgExpr>(k->getArg(0)) &&
                   (k->getNumArgs() == 1 || isa<CXXDefaultArgExpr>(k->getArg(1))))
            e = k->getArg(0);        // a copy, or a conversion that C++ builds in place
        if (e == before) return e;
    }
}

bool Places::span(const Expr* e, Span& at) const {
    auto& sm = c.getSourceManager();
    SourceRange r = e->getSourceRange();
    if (r.isInvalid()) return false;
    SourceLocation b = r.getBegin(), z = r.getEnd();
    if (b.isMacroID() && z.isMacroID() && sm.isMacroArgExpansion(b) && sm.isMacroArgExpansion(z)) return false;
    if (b.isMacroID() && !Lexer::isAtStartOfMacroExpansion(b, sm, c.getLangOpts(), &b)) return false;
    if (z.isMacroID()) {
        if (!Lexer::isAtEndOfMacroExpansion(z, sm, c.getLangOpts())) return false;
        z = sm.getExpansionRange(z).getEnd();
    }
    if (b.isMacroID() || z.isMacroID()) return false;
    auto [fb, ob] = sm.getDecomposedLoc(b);
    auto [fz, oz] = sm.getDecomposedLoc(z);
    if (fb != p.file || fz != p.file || ob < p.body_start) return false;
    at = {ob - p.body_start, oz + Lexer::MeasureTokenLength(z, sm, c.getLangOpts()) - p.body_start};
    return true;
}

QualType Places::plain(QualType t) const {
    t = c.getCanonicalType(t).getNonReferenceType();
    if (t->isArrayType()) t = c.getArrayDecayedType(t);
    if (t->isFunctionType()) t = c.getPointerType(t);
    return c.getCanonicalType(t).getUnqualifiedType();
}

bool Places::same(QualType a, QualType b) const { return c.hasSameType(plain(a), plain(b)); }

bool Places::free_pair(QualType from, QualType to) const {
    from = plain(from);
    to = plain(to);
    if (from->isNullPtrType()) return to->isAnyPointerType() || to->isMemberPointerType();
    // only `T*` to `const T*`: `volatile`, `const` further inside and a dropped `noexcept` would each be a third possible type
    return from->isPointerType() && to->isPointerType() && to->getPointeeType().isConstQualified() && !from->getPointeeType()->isFunctionType() &&
           c.hasSameType(c.getConstType(from->getPointeeType()), to->getPointeeType());
}

std::map<Span, bool> decided(const std::vector<Edge>& e) {
    std::map<Span, bool> r;
    std::set<Span> open;
    for (auto& x : e) {
        if (!x.text) continue;
        if (!x.decided) open.insert(x.at);
        else r[x.at] |= x.marked;
    }
    for (auto& s : open) r.erase(s);
    return r;
}

// ─── The walk ───

namespace {

enum class Role {
    exact,      // the wanted type is fixed: a difference is marked
    free,       // tests, counts, operands on their own, objects of member calls: never marked
    pair,       // operand of a binary operator with a second operand of the same type
};

struct Walk {
    Service& svc;
    ASTContext& c;
    Places at;
    std::vector<Edge> out;
    QualType result;
    bool own_open;

    Walk(Service& s, const Probe& p, bool own) : svc(s), c(s.sema().getASTContext()), at{c, p}, own_open(own) {}
    bool closed(const FunctionDecl* f) const { return own_open && f && f->getCanonicalDecl() == svc.function()->getCanonicalDecl(); }

    static bool open(QualType t) { return t.isNull() || t->isDependentType() || t->isUndeducedType() || t->containsErrors(); }
    static bool open(const Expr* e) { return e->isTypeDependent() || e->containsErrors() || (!isa<InitListExpr, ParenListExpr>(e) && open(e->getType())); }

    void put(Expr* w, QualType from, QualType to, QualType receiver, bool known, bool marked, const char* role, bool fixed = true) {
        Edge x;
        x.text = at.span(w, x.at);
        x.decided = known && !open(from) && !open(to);
        x.marked = x.decided && marked;
        x.role = role;
        x.fixed = fixed;
        x.from = from;
        x.to = to;
        x.receiver = receiver;
        out.push_back(x);
    }

    // `known`: the operator, call or declaration around it is typed, so C++ has already added its conversions.
    void edge(Expr* top, Role role, const char* name, bool known, QualType receiver = {}) {
        if (!top) return;
        auto nothing = [](Expr* e) { return isa<CXXDefaultArgExpr, CXXDefaultInitExpr, ImplicitValueInitExpr, OpaqueValueExpr, NoInitExpr, CXXScalarValueInitExpr>(e); };
        if (nothing(top)) return;
        Expr* w = Places::written(top);
        if (nothing(w)) return;
        QualType from = w->getType(), to = top->getType();
        bool list = isa<InitListExpr, CXXStdInitializerListExpr, ParenListExpr>(w);
        if (auto* k = dyn_cast<CXXConstructExpr>(w)) list |= k->isListInitialization() && !isa<CXXTemporaryObjectExpr>(k) && k->getBeginLoc() == k->getParenOrBraceRange().getBegin();
        if (!list && !from.isNull() && !to.isNull() && !from->isVoidType() && !to->isVoidType()) {
            known &= !open(top) && !open(w);
            bool differ = known && !from->isPlaceholderType() && !to->isPlaceholderType() && role == Role::exact && !at.same(from, to) && !at.free_pair(from, to);
            put(w, from, to, receiver, known, differ, name, role != Role::free);
        }
        inside(w);
    }

    // An index or a count is free between number types. An enum or a class that becomes one is converted.
    void count(Expr* e, const char* name, bool known) {
        QualType t = Places::written(e)->getType();
        edge(e, !open(t) && !at.plain(t)->isArithmeticType() ? Role::exact : Role::free, name, known);
    }

    void args(const FunctionProtoType* t, ArrayRef<Expr*> a, bool known, const char* name = "argument") {
        for (unsigned i = 0; i < a.size(); i++) edge(a[i], Role::exact, name, known, t && i < t->getNumParams() ? t->getParamType(i) : QualType());
    }

    // The two operands of a built-in or not yet decided operator.
    void operands(BinaryOperatorKind op, Expr* a, Expr* b, bool known, CompoundAssignOperator* assign) {
        Expr *l = Places::written(a), *r = Places::written(b);
        QualType tl = l->getType(), tr = r->getType();
        if (op == BO_LAnd || op == BO_LOr) { edge(a, Role::free, "test", known); edge(b, Role::free, "test", known); return; }
        if (op == BO_Comma) { edge(a, Role::free, "dropped", known); edge(b, Role::free, "comma", known); return; }
        if (op == BO_Assign) { edge(a, Role::free, "target", known); edge(b, Role::exact, "assignment", known, tl); return; }
        if (BinaryOperator::isShiftOp(op) || BinaryOperator::isShiftAssignOp(op)) { edge(a, Role::free, "shift", known); edge(b, Role::free, "shift", known); return; }
        bool same = known && !open(tl) && !open(tr) && at.same(tl, tr);
        bool counts = known && !open(tl) && !open(tr) && at.plain(tl)->isPointerType() != at.plain(tr)->isPointerType() && (BinaryOperator::isAdditiveOp(op) || op == BO_AddAssign || op == BO_SubAssign);
        Role role = counts ? Role::free : same ? Role::pair : Role::exact;
        if (assign || BinaryOperator::isCompoundAssignmentOp(op)) {
            // the left side is computed in another type and converted back
            bool wider = assign && known && !same && !counts && tl->isArithmeticType() && !at.same(tl, assign->getComputationLHSType());
            put(l, tl, wider ? assign->getComputationLHSType() : tl, tr, known, wider, "left of compound");
            inside(l);
        } else edge(a, role, "operand", known, tr);
        edge(b, role, "operand", known, tl);
    }

    void inside(Expr* e) {
        if (!e) return;
        bool known = !open(e);
        if (auto* x = dyn_cast<ParenExpr>(e)) return edge(x->getSubExpr(), Role::free, "paren", known);
        if (auto* x = dyn_cast<ExplicitCastExpr>(e)) return edge(x->getSubExprAsWritten(), Role::free, "cast", known);
        if (auto* x = dyn_cast<CXXUnresolvedConstructExpr>(e)) { for (auto* a : x->arguments()) edge(a, Role::free, "cast", false); return; }
        if (auto* x = dyn_cast<CXXRewrittenBinaryOperator>(e)) return inside(Places::written(x->getSemanticForm()));
        if (isa<UserDefinedLiteral, UnaryExprOrTypeTraitExpr, CXXTypeidExpr, CXXNoexceptExpr, RequiresExpr, ConceptSpecializationExpr, StringLiteral, CXXThisExpr, SizeOfPackExpr, OffsetOfExpr>(e)) return;
        if (auto* x = dyn_cast<LambdaExpr>(e)) {
            for (unsigned i = 0; i < x->capture_size(); i++) if (x->isInitCapture(x->capture_begin() + i)) edge(x->capture_init_begin()[i], Role::free, "capture", true);
            QualType keep = result;
            result = x->hasExplicitResultType() ? x->getCallOperator()->getReturnType() : QualType();
            statement(x->getBody());
            result = keep;
            return;
        }
        if (auto* x = dyn_cast<BinaryOperator>(e)) return operands(x->getOpcode(), x->getLHS(), x->getRHS(), known, dyn_cast<CompoundAssignOperator>(e));
        if (auto* x = dyn_cast<UnaryOperator>(e)) return edge(x->getSubExpr(), Role::free, "unary", known);
        if (auto* x = dyn_cast<ConditionalOperator>(e)) {
            Expr *l = Places::written(x->getTrueExpr()), *r = Places::written(x->getFalseExpr());
            edge(x->getCond(), Role::free, "test", known);
            edge(x->getTrueExpr(), Role::exact, "arm", known, r->getType());
            edge(x->getFalseExpr(), Role::exact, "arm", known, l->getType());
            return;
        }
        if (auto* x = dyn_cast<ArraySubscriptExpr>(e)) { edge(x->getBase(), Role::free, "object", known); count(x->getIdx(), "index", known); return; }
        if (auto* x = dyn_cast<CXXOperatorCallExpr>(e)) return operator_call(x, known);
        if (auto* x = dyn_cast<CallExpr>(e)) {
            auto* m = dyn_cast<MemberExpr>(x->getCallee()->IgnoreParens());
            if (m && isa<CXXMemberCallExpr>(x)) { if (!m->isImplicitAccess()) edge(m->getBase(), Role::free, "object", known); }
            else edge(x->getCallee(), Role::free, "callee", known);
            const FunctionProtoType* t = nullptr;
            if (auto* f = x->getDirectCallee()) t = f->getType()->getAs<FunctionProtoType>();
            else if (QualType q = x->getCallee()->getType(); !open(q)) {
                if (q->isPointerType()) q = q->getPointeeType();
                if (auto* mp = q->getAs<MemberPointerType>()) q = mp->getPointeeType();
                t = q->getAs<FunctionProtoType>();
            }
            return args(t, ArrayRef<Expr*>(x->getArgs(), x->getNumArgs()), known && !closed(x->getDirectCallee()));
        }
        if (auto* x = dyn_cast<CXXConstructExpr>(e))
            return args(x->getConstructor()->getType()->getAs<FunctionProtoType>(), ArrayRef<Expr*>(x->getArgs(), x->getNumArgs()), known && !closed(x->getConstructor()));
        if (auto* x = dyn_cast<InitListExpr>(e)) {
            if (auto* s = x->getSemanticForm()) x = s;
            bool typed = !open(x->getType()) && !x->getType()->isVoidType();
            for (auto* i : x->inits()) if (i) edge(i, Role::exact, "field", typed);
            return;
        }
        if (auto* x = dyn_cast<CXXNewExpr>(e)) {
            if (auto n = x->getArraySize(); n && *n) count(*n, "count", known);
            for (unsigned i = 0; i < x->getNumPlacementArgs(); i++) edge(x->getPlacementArg(i), Role::exact, "argument", known);
            if (auto* i = x->getInitializer()) edge(i, Role::exact, "initialiser", known && !x->isInstantiationDependent(), x->getAllocatedType());
            return;
        }
        if (auto* x = dyn_cast<StmtExpr>(e)) return statement(x->getSubStmt());
        if (auto* x = dyn_cast<MemberExpr>(e)) { if (!x->isImplicitAccess()) edge(x->getBase(), Role::free, "object", known); return; }
        if (auto* x = dyn_cast<CXXDependentScopeMemberExpr>(e)) { if (!x->isImplicitAccess()) edge(x->getBase(), Role::free, "object", false); return; }
        for (auto* s : e->children()) if (auto* y = dyn_cast_or_null<Expr>(s)) edge(y, Role::exact, "other", known);
    }

    void operator_call(CXXOperatorCallExpr* x, bool known) {
        auto* f = x->getDirectCallee();
        auto op = x->getOperator();
        std::vector<Expr*> a(x->arg_begin(), x->arg_end());
        if (!known || !f || closed(f)) {
            if (a.size() == 2 && op != OO_Subscript && op != OO_Call && op != OO_Arrow && op != OO_PlusPlus && op != OO_MinusMinus)
                return operands(BinaryOperator::getOverloadedOpcode(op), a[0], a[1], false, nullptr);
            for (auto* y : a) edge(y, Role::exact, "operand", false);
            return;
        }
        auto* m = dyn_cast<CXXMethodDecl>(f);
        bool member = m && !m->isStatic() && !m->isExplicitObjectMemberFunction();
        if (member && !a.empty()) { edge(a[0], Role::free, "object", known); a.erase(a.begin()); }
        if ((op == OO_PlusPlus || op == OO_MinusMinus) && a.size() > (member ? 0 : 1)) a.pop_back();
        if (op == OO_Subscript && a.size() == 1 && at.plain(a[0]->getType())->isIntegerType()) return count(a[0], "index", known);
        auto* t = f->getType()->getAs<FunctionProtoType>();
        if (!member && a.size() == 2) {          // `out << x`: the left side is only seen as its base
            auto *to = at.plain(a[0]->getType())->getAsCXXRecordDecl(), *from = at.plain(Places::written(a[0])->getType())->getAsCXXRecordDecl();
            if (to && from && to != from && to->hasDefinition() && from->hasDefinition() && from->isDerivedFrom(to)) {
                edge(a[0], Role::free, "object", known);
                return edge(a[1], Role::exact, "argument", known, t ? t->getParamType(1) : QualType());
            }
        }
        args(t, a, known, "operator");
    }

    void variable(VarDecl* v) {
        Expr* i = v->getInit();
        if (!i) return;
        QualType t = v->getType();
        bool known = !open(t);
        Expr* k = i;
        for (;;) {
            if (auto* z = dyn_cast<FullExpr>(k)) k = z->getSubExpr();
            else if (auto* z = dyn_cast<CXXBindTemporaryExpr>(k)) k = z->getSubExpr();
            else break;
        }
        // `T v(x)` with a class T is a written constructor call, not a conversion
        if (isa<CXXConstructExpr>(k) && v->getInitStyle() != VarDecl::CInit) return inside(k);
        if (auto* l = dyn_cast<ParenListExpr>(k)) { for (unsigned n = 0; n < l->getNumExprs(); n++) edge(l->getExpr(n), Role::exact, "argument", false); return; }
        edge(i, Role::exact, "initialiser", known, t);
    }

    void condition(VarDecl* v, Expr* e) {
        if (v) variable(v);
        else if (e) edge(e, Role::free, "test", true);
    }

    void statement(Stmt* s) {
        if (!s) return;
        if (auto* x = dyn_cast<Expr>(s)) return edge(x, Role::free, "dropped", true);
        if (auto* x = dyn_cast<DeclStmt>(s)) { for (auto* d : x->decls()) if (auto* v = dyn_cast<VarDecl>(d)) variable(v); return; }
        if (auto* x = dyn_cast<ReturnStmt>(s)) {
            if (auto* r = x->getRetValue()) edge(r, Role::exact, "return", result.isNull() || !open(result), result);
            return;
        }
        if (auto* x = dyn_cast<IfStmt>(s)) {
            statement(x->getInit());
            if (!x->isConsteval()) condition(x->getConditionVariable(), x->getCond());
            statement(x->getThen());
            return statement(x->getElse());
        }
        if (auto* x = dyn_cast<WhileStmt>(s)) { condition(x->getConditionVariable(), x->getCond()); return statement(x->getBody()); }
        if (auto* x = dyn_cast<DoStmt>(s)) { edge(x->getCond(), Role::free, "test", true); return statement(x->getBody()); }
        if (auto* x = dyn_cast<ForStmt>(s)) {
            statement(x->getInit());
            condition(x->getConditionVariable(), x->getCond());
            if (x->getInc()) edge(x->getInc(), Role::free, "dropped", true);
            return statement(x->getBody());
        }
        if (auto* x = dyn_cast<CXXForRangeStmt>(s)) {
            statement(x->getInit());
            Expr* range = x->getRangeInit();
            if (range) edge(range, Role::free, "range", true);
            // the marker of an element that is converted stands around the range
            if (auto* v = x->getLoopVariable(); v && range && !isa<DecompositionDecl>(v)) {
                Expr* i = v->getInit();
                bool known = i && !open(i) && !open(v->getType());
                Expr* w = known ? Places::written(i) : nullptr;
                put(Places::written(range), known ? w->getType() : QualType(), v->getType(), v->getType(), known, known && !at.same(w->getType(), i->getType()) && !at.free_pair(w->getType(), i->getType()), "element");
            }
            return statement(x->getBody());
        }
        if (auto* x = dyn_cast<SwitchStmt>(s)) {
            statement(x->getInit());
            if (x->getConditionVariable()) variable(x->getConditionVariable());
            Expr* w = Places::written(x->getCond());
            for (auto* k = x->getSwitchCaseList(); k; k = k->getNextSwitchCase())
                if (auto* v = dyn_cast<CaseStmt>(k)) {
                    Expr* l = Places::written(v->getLHS());
                    bool known = !open(w) && !open(l);
                    put(l, l->getType(), w->getType(), w->getType(), known, known && !at.same(l->getType(), w->getType()), "case");
                }
            if (!x->getConditionVariable()) edge(x->getCond(), Role::free, "switch", true);
            return statement(x->getBody());
        }
        if (auto* x = dyn_cast<SwitchCase>(s)) return statement(x->getSubStmt());
        for (auto* y : s->children()) statement(y);
    }
};

}

std::vector<Edge> edges(Service& s, const Probe& p, bool own_open) {
    if (!p.fn) return {};
    Walk w(s, p, own_open);
    w.result = isa<CXXConstructorDecl, CXXDestructorDecl>(s.function()) ? s.sema().getASTContext().VoidTy : s.function()->getReturnType();
    w.statement(p.fn->getBody());
    return w.out;
}

}
