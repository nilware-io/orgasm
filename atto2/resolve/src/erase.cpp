#include "erase.h"
#include "clang/Basic/SourceManager.h"
#include "clang/AST/RecursiveASTVisitor.h"
#include "clang/Lex/Lexer.h"

using namespace clang;

namespace atto {

const char* kind_name(Kind k) {
    switch (k) {
    case Kind::local: return "local";
    case Kind::param: return "param";
    case Kind::pin: return "pin";
    case Kind::literal: return "literal";
    case Kind::targ: return "targ";
    case Kind::type_targ: return "type_targ";
    case Kind::value_targ: return "value_targ";
    }
    return "?";
}

std::string type_text(QualType t, ASTContext& c) {
    if (t.isNull()) return "?";
    PrintingPolicy p(c.getLangOpts());
    p.PrintAsCanonical = true;
    p.FullyQualifiedName = true;
    std::string s = QualType(c.getCanonicalType(t)).getAsString(p);
    // "(lambda at probe:1:40)" is stable between probes of one layout, except for the width of the step number
    return s;
}

namespace {

// ─── Sites ───

struct Finder : RecursiveASTVisitor<Finder> {
    Service& s;
    const Probe& p;
    ASTContext& c;
    SourceManager& sm;
    Found out;
    int no_literals = 0;

    Finder(Service& x, const Probe& q) : s(x), p(q), c(x.sema().getASTContext()), sm(c.getSourceManager()) {}

    // Clang gives the two halves of a split `>>` locations like those of a macro.
    bool half_token(SourceLocation l) {
        if (!l.isMacroID()) return false;
        auto& e = sm.getSLocEntry(sm.getFileID(l)).getExpansion();
        return !e.isExpansionTokenRange();
    }

    // Offset in the body, or -1 for text that comes from a macro.
    long at(SourceLocation l) {
        if (half_token(l)) l = sm.getExpansionLoc(l);
        if (l.isInvalid() || l.isMacroID()) return -1;
        auto [f, o] = sm.getDecomposedLoc(l);
        return f == p.file && o >= p.body_start ? long(o) - p.body_start : -1;
    }
    long past(SourceLocation l) {
        long a = at(l);
        if (a >= 0 && half_token(l)) return a + 1;
        return a < 0 ? -1 : a + Lexer::MeasureTokenLength(l, sm, c.getLangOpts());
    }
    void exclude(const std::string& why) { out.excluded[why]++; }

    static void split(QualType t, std::string& before, std::string& ref, QualType& hole) {
        Split x = atto::split(t);
        before += x.before;
        ref = x.ref;
        hole = x.type;
    }

    // A class declared in the body is a new class in every probe.
    bool local_class(QualType t) {
        t = c.getCanonicalType(t).getNonReferenceType();
        while (t->isPointerType() || t->isArrayType()) t = QualType(t->getPointeeOrArrayElementType(), 0).getCanonicalType();
        if (auto* f = t->getAs<FunctionProtoType>()) {
            for (auto q : f->getParamTypes()) if (local_class(q)) return true;
            return local_class(f->getReturnType());
        }
        auto* d = t->getAsTagDecl();
        if (!d) return false;
        if (d->getParentFunctionOrMethod()) return true;
        if (auto* k = dyn_cast<ClassTemplateSpecializationDecl>(d))
            for (auto& a : k->getTemplateArgs().asArray()) if (a.getKind() == TemplateArgument::Type && local_class(a.getAsType())) return true;
        return false;
    }

    bool variable(VarDecl* v, Kind k) {
        long b = at(v->getBeginLoc()), e = past(v->getLocation());
        if (b < 0 || e < 0) { exclude("inside a macro"); return false; }
        if (auto* t = v->getTypeSourceInfo()) {
            if (t->getType()->getContainedDeducedType() || v->getType()->isDependentType()) return false;     // `auto` is not a hole
            long te = past(t->getTypeLoc().getEndLoc());
            if (te < 0) { exclude("inside a macro"); return false; }
            e = std::max(e, te);
        }
        if (v->hasAttrs()) { exclude("declaration with an attribute"); return false; }
        Site x{k};
        x.begin = b;
        x.end = e;
        if (v->getStorageClass() == SC_Static) x.before += "static ";
        if (v->getTSCSpec() == TSCS_thread_local) x.before += "thread_local ";
        if (v->isConstexpr()) x.before += "constexpr ";
        std::string ref;
        QualType written = v->getTypeSourceInfo() ? v->getTypeSourceInfo()->getType() : v->getType();
        split(written, x.before, ref, x.truth);
        if (local_class(x.truth)) { exclude("type declared in the function"); return false; }
        x.after = " " + ref + v->getNameAsString();
        x.name = v->getNameAsString();
        x.has_init = v->getInit() != nullptr && !isa<ParmVarDecl>(v);
        if (auto* cc = dyn_cast_or_null<CXXConstructExpr>(v->getInit() ? v->getInit()->IgnoreImplicit() : nullptr))
            if (cc->getNumArgs() == 0 || cc->getArg(0)->isDefaultArgument()) x.has_init = cc->getParenOrBraceRange().isValid();
        out.sites.push_back(x);
        return true;
    }

    bool VisitDeclStmt(DeclStmt* d) {
        std::vector<VarDecl*> vs;
        for (auto* x : d->decls()) {
            auto* v = dyn_cast<VarDecl>(x);
            if (!v || isa<DecompositionDecl>(v) || v->isImplicit()) return true;
            vs.push_back(v);
        }
        if (vs.size() == 1) {
            if (vs[0]->hasExternalStorage()) { exclude("extern"); return true; }
            variable(vs[0], Kind::local);
            return true;
        }
        if (vs.empty() || !vs[0]->getTypeSourceInfo() || vs[0]->getType()->getContainedDeducedType()) return true;
        QualType t = vs[0]->getType();
        long b = at(vs[0]->getBeginLoc()), e = at(vs[0]->getLocation());
        bool plain = b >= 0 && e >= 0 && !t->isReferenceType() && !t->isPointerType();
        for (auto* v : vs) plain &= v->getType() == t && !v->hasAttrs() && past(v->getTypeSourceInfo()->getTypeLoc().getEndLoc()) <= e;
        if (!plain) { exclude("several declarators of different shape"); return true; }
        Site x{Kind::local};
        x.begin = b;
        x.end = e;
        if (vs[0]->getStorageClass() == SC_Static) x.before += "static ";
        std::string ref;
        split(t, x.before, ref, x.truth);
        if (local_class(x.truth)) { exclude("type declared in the function"); return true; }
        x.after = " ";
        x.name = vs[0]->getNameAsString();
        x.group = true;
        for (auto* v : vs) x.has_init |= v->getInit() && !(isa<CXXConstructExpr>(v->getInit()) && !cast<CXXConstructExpr>(v->getInit())->getNumArgs());
        out.sites.push_back(x);
        return true;
    }

    bool TraverseLambdaExpr(LambdaExpr* l, DataRecursionQueue* = nullptr) {
        if (l != p.fn && l->hasExplicitParameters())
            for (auto* q : l->getCallOperator()->parameters()) {
                if (!q->getIdentifier()) exclude("parameter without a name");
                else if (variable(q, Kind::pin)) out.sites.back().internal = true;
            }
        for (unsigned i = 0; i < l->capture_size(); i++) {
            auto cap = l->capture_begin() + i;
            if (l->isInitCapture(cap)) TraverseStmt(l->capture_init_begin()[i]);
        }
        return TraverseStmt(l->getBody());
    }

    bool TraverseCXXRecordDecl(CXXRecordDecl*) { return true; }       // local classes keep their types
    bool TraverseEnumDecl(EnumDecl*) { return true; }
    bool TraverseStaticAssertDecl(StaticAssertDecl*) { return true; }
    bool TraverseCaseStmt(CaseStmt* x, DataRecursionQueue* = nullptr) { return TraverseStmt(x->getSubStmt()); }
    bool TraverseIfStmt(IfStmt* x, DataRecursionQueue* q = nullptr) {
        if (!x->isConstexpr()) return RecursiveASTVisitor::TraverseIfStmt(x, q);
        return TraverseStmt(x->getThen()) && (!x->getElse() || TraverseStmt(x->getElse()));
    }
    bool TraverseUserDefinedLiteral(UserDefinedLiteral*, DataRecursionQueue* = nullptr) { return true; }

    void literal(Expr* e) {
        long b = at(e->getBeginLoc()), z = past(e->getBeginLoc());
        if (b < 0 || z < 0) { exclude("inside a macro"); return; }
        std::string w = text(b, z);
        Site x{Kind::literal};
        x.begin = b;
        x.end = z;
        x.name = w;
        x.truth = e->getType();
        std::string n = w;
        bool hex = n.size() > 1 && n[0] == '0' && (n[1] == 'x' || n[1] == 'X');
        while (!n.empty() && strchr(hex ? "uUlLzZ" : "uUlLzZfF", n.back())) n.pop_back();
        x.after = "(" + n + ")";
        out.sites.push_back(x);
    }
    bool VisitIntegerLiteral(IntegerLiteral* e) { literal(e); return true; }
    bool VisitFloatingLiteral(FloatingLiteral* e) { literal(e); return true; }

    std::string text(long b, long e) { return sm.getBufferData(p.file).substr(p.body_start + b, e - b).str(); }

    void args(ArrayRef<TemplateArgumentLoc> a, Kind types) {
        for (auto& x : a) {
            long b = at(x.getSourceRange().getBegin()), e = past(x.getSourceRange().getEnd());
            if (b < 0 || e < 0) { exclude("inside a macro"); continue; }
            std::string w = text(b, e);
            if (x.getArgument().getKind() == TemplateArgument::Type) {
                // the last token of `vector<vector<int>>` is '>>' for the lexer
                if (std::count(w.begin(), w.end(), '>') > std::count(w.begin(), w.end(), '<') && w.ends_with(">")) w.pop_back(), e--;
                Site s{types};
                s.begin = b;
                s.end = e;
                s.truth = x.getArgument().getAsType();
                if (local_class(s.truth)) { exclude("type declared in the function"); continue; }
                s.name = w;
                out.sites.push_back(s);
            } else if (x.getArgument().getKind() == TemplateArgument::Expression || x.getArgument().getKind() == TemplateArgument::Integral) {
                Expr* v = x.getSourceExpression();
                Expr::EvalResult r;
                if (!v || v->isValueDependent() || !v->EvaluateAsInt(r, c)) { exclude("template argument that is no number"); continue; }
                Site s{Kind::value_targ};
                s.begin = b;
                s.end = e;
                s.truth = v->getType();
                s.value = toString(r.Val.getInt(), 10);
                s.name = w;
                out.sites.push_back(s);
            } else exclude("template argument that is no type or number");
        }
    }
    void note_own_name(const Decl* d) { out.names_itself |= d->getCanonicalDecl() == s.function()->getCanonicalDecl(); }
    bool VisitCXXConstructExpr(CXXConstructExpr* e) { note_own_name(e->getConstructor()); return true; }
    bool VisitDeclRefExpr(DeclRefExpr* e) {
        note_own_name(e->getDecl());
        if (e->hasExplicitTemplateArgs() && isa<FunctionDecl>(e->getDecl())) args(e->template_arguments(), Kind::targ);
        return true;
    }
    bool VisitMemberExpr(MemberExpr* e) {
        note_own_name(e->getMemberDecl());
        if (e->hasExplicitTemplateArgs()) args(e->template_arguments(), Kind::targ);
        return true;
    }
    // Template arguments anywhere in a written type: X<$>, X<Y<$>>, X<$>::type, X<Y<$>::value>.
    bool TraverseTypeLoc(TypeLoc t, bool = true) {
        for (; t; t = t.getNextTypeLoc()) {
            if (auto q = t.getPrefix()) if (auto y = q.getAsTypeLoc()) TraverseTypeLoc(y);
            if (auto x = t.getAs<TemplateSpecializationTypeLoc>()) {
                std::vector<TemplateArgumentLoc> a;
                for (unsigned i = 0; i < x.getNumArgs(); i++) a.push_back(x.getArgLoc(i));
                args(a, Kind::type_targ);
                for (auto& y : a) {
                    if (y.getArgument().getKind() == TemplateArgument::Type && y.getTypeSourceInfo()) TraverseTypeLoc(y.getTypeSourceInfo()->getTypeLoc());
                    else if (y.getArgument().getKind() == TemplateArgument::Expression)
                        if (auto* d = dyn_cast<DeclRefExpr>(y.getSourceExpression()->IgnoreParenImpCasts()); d && d->getQualifierLoc())
                            if (auto z = d->getQualifierLoc().getAsTypeLoc()) TraverseTypeLoc(z);
                }
                return true;
            }
        }
        return true;
    }
    // X<$>::name in an expression is not erased, only counted.
    bool TraverseNestedNameSpecifierLoc(NestedNameSpecifierLoc q) {
        for (; q; q = q.getAsTypeLoc() ? q.getAsTypeLoc().getPrefix() : q.getAsNamespaceAndPrefix().Prefix) {
            auto x = q.getAsTypeLoc() ? q.getAsTypeLoc().getAs<TemplateSpecializationTypeLoc>() : TemplateSpecializationTypeLoc();
            for (unsigned i = 0; x && i < x.getNumArgs(); i++) exclude("template argument in the qualifier of a name");
        }
        return true;
    }
};

}

Found find_sites(Service& s, const Probe& original) {
    Finder f(s, original);
    auto* fd = s.function();
    for (unsigned i = 0; i < fd->getNumParams(); i++) {
        auto* q = fd->getParamDecl(i);
        if (!q->getIdentifier()) { f.exclude("parameter without a name"); continue; }
        if (q->getBeginLoc().isMacroID()) { f.exclude("inside a macro"); continue; }
        if (q->getTypeSourceInfo() && q->getTypeSourceInfo()->getType()->getContainedDeducedType()) continue;
        Site x{Kind::param};
        std::string ref;
        QualType t = q->getType();
        Finder::split(t, x.before, ref, x.truth);
        x.after = " " + ref + q->getNameAsString();
        x.name = q->getNameAsString();
        x.internal = fd->getFormalLinkage() == Linkage::Internal || fd->isInAnonymousNamespace();
        x.index = i;
        f.out.sites.push_back(x);
    }
    f.TraverseStmt(original.fn->getBody());
    // implicit copies of one expression are visited twice
    std::vector<Site> u;
    std::set<std::pair<unsigned, unsigned>> seen;
    for (auto& x : f.out.sites)
        if (x.kind == Kind::param || seen.insert({x.begin, x.end}).second) u.push_back(x);
    f.out.sites = u;
    return f.out;
}

Erased write_probe(FunctionDecl* f, const std::string& body, const std::vector<Site>& sites, const std::vector<int>& chosen) {
    Erased r{"", body};
    std::vector<std::pair<unsigned, int>> order;
    std::map<unsigned, int> open;
    for (int i = 0; i < int(chosen.size()); i++) {
        auto& x = sites[chosen[i]];
        if (x.kind == Kind::param) open[x.index] = i;
        else order.push_back({x.begin, i});
    }
    for (unsigned i = 0; i < f->getNumParams(); i++) {
        if (!f->getParamDecl(i)->getIdentifier()) continue;
        Split t = split(f->getParamDecl(i)->getType());
        r.params += (r.params.empty() ? "" : ", ") + t.before + (open.count(i) ? hole_name(open[i]) : param_name(i)) + " " + t.ref + f->getParamDecl(i)->getNameAsString();
    }
    std::sort(order.rbegin(), order.rend());
    for (auto [at, i] : order) {
        auto& x = sites[chosen[i]];
        r.body.replace(x.begin, x.end - x.begin, x.before + hole_name(i) + x.after);
    }
    return r;
}

// ─── Facts ───

namespace {

struct Facter {
    Service& s;
    const Probe& p;
    ASTContext& c;
    Facts out;

    std::string type(QualType t) { return type_text(t.getNonReferenceType().getUnqualifiedType(), c); }

    std::string callee(const FunctionDecl* f) {
        std::string r;
        llvm::raw_string_ostream o(r);
        PrintingPolicy pp(c.getLangOpts());
        pp.PrintAsCanonical = true;
        pp.FullyQualifiedName = true;
        f->getNameForDiagnostic(o, pp, true);
        o << " : " << type_text(f->getType(), c);
        return r;
    }

    void constant(const Expr* e, const Expr::EvalResult& r) {
        // where it is used decides its type; the value alone says nothing about 1 and 1.0
        out.values.push_back("const " + type(e->getType()) + " " + r.Val.getAsString(c, e->getType()));
    }

    void visit(const Stmt* x) {
        if (!x) return;
        if (auto* e = dyn_cast<Expr>(x)) {
            if (e->isValueDependent() || e->containsErrors()) return;
            QualType t = e->getType();
            if (e->isPRValue() && (t->isArithmeticType() || t->isEnumeralType()) && !isa<InitListExpr>(e)) {
                Expr::EvalResult r;
                if (e->EvaluateAsRValue(r, c) && !r.HasSideEffects && !r.HasUndefinedBehavior && !r.Val.isAbsent()) { constant(e, r); return; }
            }
            if (auto* k = dyn_cast<CallExpr>(e)) {
                if (auto* f = k->getDirectCallee()) out.calls.push_back(callee(f));
            } else if (auto* k = dyn_cast<CXXConstructExpr>(e)) {
                // a copy or move is a call only if the class wrote it; C++ may also drop it
                if (!k->getConstructor()->isTrivial()) out.calls.push_back(callee(k->getConstructor()));
            } else if (auto* k = dyn_cast<BinaryOperator>(e)) {
                if (k->getLHS()->getType()->isArithmeticType() && !k->isAssignmentOp()) out.values.push_back((k->getOpcodeStr() + " " + type(k->getLHS()->getType())).str());
                if (auto* a = dyn_cast<CompoundAssignOperator>(k)) out.values.push_back((k->getOpcodeStr() + " " + type(a->getComputationLHSType()) + " " + type(a->getType())).str());
            } else if (auto* k = dyn_cast<UnaryOperator>(e)) {
                if (k->getType()->isArithmeticType() && k->getOpcode() != UO_Deref) out.values.push_back((UnaryOperator::getOpcodeStr(k->getOpcode()) + " " + type(k->getType())).str());
            } else if (auto* k = dyn_cast<CastExpr>(e)) {
                if (e->getType()->isArithmeticType() && k->getSubExpr()->getType()->isArithmeticType() && k->getCastKind() != CK_LValueToRValue && k->getCastKind() != CK_NoOp)
                    out.values.push_back(std::string(k->getCastKindName()) + " " + type(e->getType()));
            } else if (auto* k = dyn_cast<LambdaExpr>(e)) {
                visit(k->getBody());
                return;
            } else if (auto* k = dyn_cast<CXXDefaultArgExpr>(e)) {
                (void)k;
                return;
            }
        }
        if (auto* d = dyn_cast<DeclStmt>(x))
            for (auto* y : d->decls())
                if (auto* v = dyn_cast<VarDecl>(y)) {
                    // the size of a buffer and the width of a number are part of what the program does
                    if (v->getType()->isArithmeticType()) out.values.push_back("var " + type(v->getType()));
                    if (v->getType()->isArrayType()) out.values.push_back("var " + type(v->getType()));
                }
        for (auto* y : x->children()) visit(y);
    }
};

}

Facts facts(Service& s, const Probe& p) {
    Facter f{s, p, s.sema().getASTContext(), {}};
    if (p.fn) f.visit(p.fn->getBody());
    return f.out;
}

}
