#include "engine.h"
#include "clang/AST/RecursiveASTVisitor.h"
#include "clang/Basic/Stack.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/FrontendAction.h"
#include "clang/Lex/Preprocessor.h"
#include "clang/Lex/PreprocessorOptions.h"
#include "clang/Sema/ExternalSemaSource.h"
#include "clang/Sema/Lookup.h"
#include "clang/Sema/Scope.h"
#include "clang/Tooling/Tooling.h"
#include "llvm/Support/VirtualFileSystem.h"
#include <fstream>
#include <map>
#include <sstream>
#include <sys/mman.h>
#include <ucontext.h>

using namespace clang;

namespace atto {

const char* const extra_name = "atQ_#####";

std::string hole_name(int i) {
    char b[24];
    snprintf(b, sizeof b, "atH%03d_#####", i);
    return b;
}

std::string param_name(int i) {
    char b[24];
    snprintf(b, sizeof b, "atP%03d_#####", i);
    return b;
}

Split split(QualType t) {
    Split r;
    if (auto* x = t->getAs<ReferenceType>()) {
        r.ref = isa<LValueReferenceType>(x) ? "&" : "&&";
        t = x->getPointeeTypeAsWritten();
    }
    if (!t->isArrayType()) {
        if (t.isConstQualified()) r.before += "const ";
        if (t.isVolatileQualified()) r.before += "volatile ";
        t = t.getUnqualifiedType();
    }
    r.type = t;
    return r;
}

std::string slurp(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    std::stringstream s;
    s << f.rdbuf();
    return s.str();
}

// ─── Discovery ───

namespace {

struct Finder : RecursiveASTVisitor<Finder> {
    ASTContext& ctx;
    const std::vector<std::string>& roots;
    std::map<std::pair<std::string, unsigned>, FnInfo> found;

    Finder(ASTContext& c, const std::vector<std::string>& r) : ctx(c), roots(r) {}

    bool VisitFunctionDecl(FunctionDecl* f) {
        if (!f->doesThisDeclarationHaveABody() || f->isImplicit() || f->isDefaulted()) return true;
        if (f->getParentFunctionOrMethod()) return true;     // a local class: part of the function around it
        if (auto* m = dyn_cast<CXXMethodDecl>(f); m && m->getParent()->isLambda()) return true;
        auto& sm = ctx.getSourceManager();
        Stmt* body = f->getBody();
        if (!body) return true;
        SourceLocation b = body->getBeginLoc(), e = body->getEndLoc();
        FnInfo i;
        i.name = f->getQualifiedNameAsString();
        auto fb = sm.getDecomposedExpansionLoc(b);
        auto fe = sm.getFileEntryRefForID(fb.first);
        if (!fe) return true;
        i.file = fe->getName().str();
        bool ours = false;
        for (auto& r : roots) ours |= i.file.rfind(r, 0) == 0;
        if (!ours) return true;
        i.begin = fb.second;
        i.end = sm.getDecomposedExpansionLoc(e).second + 1;
        i.line = sm.getExpansionLineNumber(b);
        i.lines = sm.getExpansionLineNumber(e) - i.line + 1;
        i.internal = f->getFormalLinkage() == Linkage::Internal || f->isInAnonymousNamespace();
        if (b.isMacroID() || e.isMacroID()) i.skip = "body from a macro";
        else if (isa<CXXTryStmt>(body)) i.skip = "function try block";
        else if (isa<CoroutineBodyStmt>(body)) i.skip = "coroutine";
        else if (f->isDependentContext()) i.skip = "template";
        else if (f->isConstexpr() || f->isConsteval()) i.skip = "constexpr";
        else if (f->getDeclaredReturnType()->getContainedDeducedType()) i.skip = "deduced return type";
        found.try_emplace({i.file, i.begin}, i);
        return true;
    }
};

struct FindAction : ASTFrontendAction {
    const std::vector<std::string>& roots;
    std::vector<FnInfo>& out;
    FindAction(const std::vector<std::string>& r, std::vector<FnInfo>& o) : roots(r), out(o) {}
    struct Consumer : ASTConsumer {
        FindAction& a;
        explicit Consumer(FindAction& x) : a(x) {}
        void HandleTranslationUnit(ASTContext& c) override {
            Finder f(c, a.roots);
            f.TraverseDecl(c.getTranslationUnitDecl());
            for (auto& [k, v] : f.found) a.out.push_back(v);
        }
    };
    std::unique_ptr<ASTConsumer> CreateASTConsumer(CompilerInstance&, StringRef) override { return std::make_unique<Consumer>(*this); }
};

std::vector<std::string> tool_args(const std::vector<std::string>& args) {
    std::vector<std::string> a = {"clang++", "-fsyntax-only", "-fno-spell-checking", "-ferror-limit=0", "-resource-dir", RES};
    a.insert(a.end(), args.begin(), args.end());
    return a;
}

// ─── Service ───

struct Quiet : DiagnosticConsumer {
    bool muted = false;
    FileID file;
    unsigned start = 0, stop = 0;
    std::set<ProbeError>* out = nullptr;
    Sema* sema = nullptr;
    std::map<const Decl*, std::string> broken;       // instantiations with an error inside
    bool fresh = false;
    void HandleDiagnostic(DiagnosticsEngine::Level l, const Diagnostic& d) override {
        if (l < DiagnosticsEngine::Error) return;
        SmallString<128> s;
        d.FormatDiagnostic(s);
        if (note_broken(s.str().str()) || muted || !out) return;
        if (s.str().contains("atto_")) return;       // the names that bring the parser here
        unsigned at = 0;
        if (d.getLocation().isValid()) {
            auto [f, o] = d.getSourceManager().getDecomposedExpansionLoc(d.getLocation());
            if (f == file) {
                if (o >= stop) return;       // the step name behind the probe
                at = o < start ? 0 : o - start;
            }
        }
        out->insert({at, d.getID(), s.str().str()});
    }
    // Clang reports an error inside an instantiation once, whoever needs that instantiation later. So it is kept
    // with the instantiation, and every probe that uses it is charged with it.
    bool note_broken(const std::string& text) {
        if (!sema) return false;
        bool any = false;
        for (auto& x : sema->CodeSynthesisContexts)
            if (x.Kind == Sema::CodeSynthesisContext::TemplateInstantiation && x.Entity) any |= broken.try_emplace(x.Entity->getCanonicalDecl(), text).second;
        fresh |= any;
        return any;
    }
};

struct UsesBroken : RecursiveASTVisitor<UsesBroken> {
    const std::map<const Decl*, std::string>& broken;
    std::vector<std::pair<SourceLocation, std::string>> found;
    std::set<const Type*> seen;
    explicit UsesBroken(const std::map<const Decl*, std::string>& b) : broken(b) {}
    bool shouldVisitImplicitCode() const { return true; }
    void check(const Decl* d, SourceLocation l) {
        if (!d) return;
        if (auto i = broken.find(d->getCanonicalDecl()); i != broken.end()) found.push_back({l, i->second});
    }
    void check(QualType t, SourceLocation l) {
        if (t.isNull()) return;
        t = t.getNonReferenceType().getCanonicalType();
        while (t->isPointerType() || t->isArrayType()) t = t->isPointerType() ? t->getPointeeType() : QualType(t->getArrayElementTypeNoTypeQual(), 0);
        if (!seen.insert(t.getTypePtr()).second) return;
        auto* r = t->getAsCXXRecordDecl();
        if (!r) return;
        check(r, l);
        if (r->hasDefinition()) check(r->getDestructor(), l);
    }
    bool VisitExpr(Expr* e) {
        check(e->getType(), e->getExprLoc());
        if (auto* x = dyn_cast<DeclRefExpr>(e)) check(x->getDecl(), e->getExprLoc());
        else if (auto* x = dyn_cast<MemberExpr>(e)) check(x->getMemberDecl(), e->getExprLoc());
        else if (auto* x = dyn_cast<CXXConstructExpr>(e)) check(x->getConstructor(), e->getExprLoc());
        return true;
    }
    bool VisitVarDecl(VarDecl* v) { check(v->getType(), v->getLocation()); return true; }
};

struct Host : ExternalSemaSource, Service {
    CompilerInstance* ci = nullptr;
    const std::vector<FnInfo>* all = nullptr;
    const std::set<int>* wanted = nullptr;
    const std::map<int, std::string>* bodies = nullptr;
    Driver driver;
    Quiet* quiet = nullptr;
    std::map<std::string, int> seen;
    Scope* here = nullptr;
    ucontext_t parser, side;
    void* stack = nullptr;
    int step = 0, current = -1;
    bool in_driver = false, pending = false;
    std::string text;
    FileID file;
    static constexpr unsigned broken_id = 1u << 30;
    static constexpr size_t stack_size = 256u << 20;

    Sema& sema() override { return ci->getSema(); }
    Scope* scope() override { return here; }
    FunctionDecl* function() override { return ci->getSema().getCurFunctionDecl(/*AllowLambda=*/true); }
    void mute(bool on) override { quiet->muted = on; }
    void forgive() override { quiet->broken.clear(); }

    static void enter(unsigned lo, unsigned hi) {
        auto* h = reinterpret_cast<Host*>(uintptr_t(lo) | uintptr_t(hi) << 32);
        noteBottomOfStack(true);
        h->driver(*h, (*h->all)[h->current], h->bodies->at(h->current));
        h->in_driver = false;
        swapcontext(&h->side, &h->parser);
    }

    // A name that nothing declares brings the parser here. The second lookup of the same name is the one after the
    // parser has consumed it, so new text can be entered behind it.
    bool LookupUnqualified(LookupResult& r, Scope* s) override {
        std::string n = r.getLookupName().getAsString();
        bool cut = n.rfind("atto_cut_", 0) == 0, next = n.rfind("atto_step_", 0) == 0;
        if ((!cut && !next) || ++seen[n] != 2) return false;
        here = s;
        if (cut) {
            current = std::stoi(n.substr(9));
            if (!wanted->count(current)) return false;
            if (!stack) stack = mmap(nullptr, stack_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
            getcontext(&side);
            side.uc_stack.ss_sp = stack;
            side.uc_stack.ss_size = stack_size;
            side.uc_link = nullptr;
            auto p = reinterpret_cast<uintptr_t>(this);
            makecontext(&side, reinterpret_cast<void (*)()>(enter), 2, unsigned(p), unsigned(p >> 32));
            in_driver = true;
        }
        if (!in_driver) return false;
        quiet->out = nullptr;
        pending = false;
        swapcontext(&parser, &side);
        noteBottomOfStack(true);
        if (pending) ci->getPreprocessor().EnterSourceFile(file, nullptr, r.getNameLoc());
        return false;
    }

    template <class D> void declare(D* d) {
        here->AddDecl(d);
        sema().IdResolver.AddDecl(d);
    }

    void name_type(const std::string& n, QualType t, SourceLocation l) {
        auto& c = sema().getASTContext();
        declare(TypedefDecl::Create(c, sema().CurContext, l, l, &c.Idents.get(n), c.getTrivialTypeSourceInfo(t)));
    }

    Probe parse(const std::string& params, const std::string& body, const std::vector<Meaning>& holes, ProbeForm form,
                QualType extra) override {
        auto& s = sema();
        auto& c = s.getASTContext();
        ++step;
        char tag[8];
        snprintf(tag, sizeof tag, "%05d", step);
        auto stamp = [&](std::string t) {
            for (size_t p = 0; (p = t.find("_#####", p)) != std::string::npos; p += 6) t.replace(p, 6, std::string("_") + tag);
            return t;
        };
        SourceLocation l = function()->getLocation();
        std::vector<QualType> open(holes.size());
        std::vector<const NonTypeTemplateParmDecl*> values(holes.size());
        std::string b = body, p = params, generic;
        for (size_t i = 0; i < holes.size(); i++) {
            std::string n = stamp(hole_name(i));
            if (holes[i].is_value) {
                if (holes[i].value.empty()) {
                    auto* d = NonTypeTemplateParmDecl::Create(c, s.CurContext, l, l, 40, i, &c.Idents.get(n), c.IntTy, false,
                                                              c.getTrivialTypeSourceInfo(c.IntTy));
                    declare(d);
                    values[i] = d;
                } else {
                    std::string v = holes[i].value, from = hole_name(i);
                    v.resize(from.size(), ' ');
                    for (size_t q = 0; (q = b.find(from, q)) != std::string::npos;) b.replace(q, from.size(), v);
                }
            } else if (!holes[i].type.isNull()) {
                name_type(n, holes[i].type, l);
            } else if (form == ProbeForm::plain) {
                auto* d = TemplateTypeParmDecl::Create(c, s.CurContext, l, l, 40, i, &c.Idents.get(n), true, false);
                declare(d);
                open[i] = c.getTypeDeclType(d);
            } else {
                generic += (generic.empty() ? "<class " : ", class ") + n;
            }
        }
        if (!generic.empty()) generic += ">";
        name_type(stamp("atR_#####"), isa<CXXConstructorDecl, CXXDestructorDecl>(function()) ? c.VoidTy : function()->getReturnType(), l);
        for (unsigned i = 0; i < function()->getNumParams(); i++) name_type(stamp(param_name(i)), split(function()->getParamDecl(i)->getType()).type, l);
        if (!extra.isNull()) name_type(stamp(extra_name), extra, l);

        Probe r;
        r.hole_values = values;
        std::string head = stamp(" auto atp_##### = [&]" + generic + "(" + p + ") -> atR_##### {");
        text = head + stamp(b) + "};";
        r.body_start = quiet->start = head.size();
        quiet->stop = text.size();
        text += " atto_step_" + std::string(tag) + ";";
        r.file = file = quiet->file = ci->getSourceManager().createFileID(llvm::MemoryBuffer::getMemBufferCopy(text, "probe"));
        quiet->out = &r.errors;
        quiet->sema = &s;
        quiet->fresh = false;
        ci->getDiagnostics().Reset(true);
        pending = true;
        // Bodies that this probe is the first to need are made now: Clang would do it at the end of the file.
        auto waiting = std::move(s.PendingInstantiations);
        s.PendingInstantiations.clear();
        swapcontext(&side, &parser);
        s.PerformPendingInstantiations();
        s.PendingInstantiations = std::move(waiting);

        std::string want = stamp("atp_#####");
        for (auto* d : here->decls())
            if (auto* v = dyn_cast<VarDecl>(d); v && v->getName() == want && v->getInit())
                r.fn = dyn_cast<LambdaExpr>(v->getInit()->IgnoreImplicit());
        if (r.fn && !quiet->broken.empty()) {
            UsesBroken u(quiet->broken);
            u.TraverseStmt(r.fn->getBody());
            for (auto& [at, what] : u.found) {
                auto [f, o] = ci->getSourceManager().getDecomposedExpansionLoc(at);
                r.errors.insert({f == r.file && o >= r.body_start ? o - r.body_start : 0, broken_id, what});
            }
            if (u.found.empty() && quiet->fresh) r.errors.insert({0, broken_id, "error in an instantiation"});
        }
        r.hole_types.resize(holes.size());
        if (form == ProbeForm::generic && r.fn && r.fn->getTemplateParameterList())
            for (auto* d : *r.fn->getTemplateParameterList())
                if (auto* t = dyn_cast<TemplateTypeParmDecl>(d)) open[std::stoi(t->getName().substr(3, 3).str())] = c.getTypeDeclType(t);
        for (size_t i = 0; i < holes.size(); i++)
            if (!open[i].isNull()) r.hole_types[i] = c.getCanonicalType(open[i]).getTypePtr();
        return r;
    }
};

struct RunAction : ASTFrontendAction {
    Host& h;
    explicit RunAction(Host& x) : h(x) {}
    std::unique_ptr<ASTConsumer> CreateASTConsumer(CompilerInstance&, StringRef) override { return std::make_unique<ASTConsumer>(); }
    void ExecuteAction() override {
        auto& ci = getCompilerInstance();
        if (!ci.hasSema()) ci.createSema(getTranslationUnitKind(), nullptr);
        h.ci = &ci;
        h.quiet = new Quiet;
        ci.getDiagnostics().setClient(h.quiet, true);
        ci.getSema().addExternalSource(&h);
        h.Retain();
        ASTFrontendAction::ExecuteAction();
    }
};

}

std::vector<FnInfo> discover(const std::vector<std::string>& args, const std::vector<std::string>& roots, bool& parsed) {
    std::vector<FnInfo> out;
    IntrusiveRefCntPtr<FileManager> fm(new FileManager(FileSystemOptions()));
    tooling::ToolInvocation t(tool_args(args), std::make_unique<FindAction>(roots, out), fm.get());
    parsed = t.run();
    return out;
}

bool run(const std::vector<std::string>& args, const std::vector<FnInfo>& all, const std::set<int>& wanted, const Driver& driver) {
    std::map<std::string, std::vector<int>> by_file;
    for (int i = 0; i < int(all.size()); i++)
        if (all[i].skip.empty()) by_file[all[i].file].push_back(i);
    std::map<int, std::string> bodies;
    std::map<std::string, std::string> cut;
    for (auto& [f, list] : by_file) {
        std::string s = slurp(f);
        std::sort(list.begin(), list.end(), [&](int a, int b) { return all[a].begin > all[b].begin; });
        for (int i : list) {
            bodies[i] = s.substr(all[i].begin + 1, all[i].end - all[i].begin - 2);
            s.replace(all[i].begin, all[i].end - all[i].begin, "{ atto_cut_" + std::to_string(i) + "; }");
        }
        cut[f] = s;
    }
    Host h;
    h.all = &all;
    h.wanted = &wanted;
    h.bodies = &bodies;
    h.driver = driver;
    h.Retain();
    auto files = llvm::makeIntrusiveRefCnt<llvm::vfs::InMemoryFileSystem>();
    auto over = llvm::makeIntrusiveRefCnt<llvm::vfs::OverlayFileSystem>(llvm::vfs::getRealFileSystem());
    for (auto& [f, s] : cut) files->addFile(f, 0, llvm::MemoryBuffer::getMemBufferCopy(s, f));
    over->pushOverlay(files);
    IntrusiveRefCntPtr<FileManager> fm(new FileManager(FileSystemOptions(), over));
    tooling::ToolInvocation t(tool_args(args), std::make_unique<RunAction>(h), fm.get());
    return t.run();
}

}
