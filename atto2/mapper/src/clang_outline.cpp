#include "clang_outline.h"
#include "clang/AST/ASTConsumer.h"
#include "clang/AST/ASTContext.h"
#include "clang/AST/DeclFriend.h"
#include "clang/AST/DeclOpenMP.h"
#include "clang/AST/DeclTemplate.h"
#include "clang/AST/ExprCXX.h"
#include "clang/AST/RecursiveASTVisitor.h"
#include "clang/AST/StmtCXX.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/FrontendAction.h"
#include "clang/Frontend/TextDiagnosticPrinter.h"
#include "clang/Basic/LangStandard.h"
#include "clang/Lex/Lexer.h"
#include "clang/Lex/PPCallbacks.h"
#include "clang/Lex/Preprocessor.h"
#include "clang/Tooling/CompilationDatabase.h"
#include "clang/Tooling/Tooling.h"
#include <algorithm>
#include <cstdlib>
#include <functional>
#include <set>

namespace atto2 {

namespace {

using Shape = Item::Shape;

struct Outliner {
    clang::ASTContext& context;
    const clang::SourceManager& sources;

    explicit Outliner(clang::ASTContext& c) : context(c), sources(c.getSourceManager()) {}

    // ─── Offsets in the main file; NONE for every other file ───

    size_t begin_of(clang::SourceLocation at) const {
        if (at.isInvalid()) return Item::NONE;
        at = sources.getExpansionLoc(at);
        return sources.isInMainFile(at) ? sources.getFileOffset(at) : Item::NONE;
    }
    size_t end_of(clang::SourceLocation at) const {
        if (at.isInvalid()) return Item::NONE;
        at = sources.getExpansionRange(at).getEnd();
        if (!sources.isInMainFile(at)) return Item::NONE;
        return sources.getFileOffset(at) + clang::Lexer::MeasureTokenLength(at, sources, context.getLangOpts());
    }
    // As above, but NONE for a token that a macro supplies.
    size_t written_begin(clang::SourceLocation at) const { return at.isMacroID() ? Item::NONE : begin_of(at); }
    size_t written_end(clang::SourceLocation at) const { return at.isMacroID() ? Item::NONE : end_of(at); }

    bool is_written(const clang::CompoundStmt* s) const {
        return s && written_begin(s->getLBracLoc()) != Item::NONE && written_begin(s->getRBracLoc()) != Item::NONE;
    }
    bool is_one_call(clang::SourceLocation begin, clang::SourceLocation end) const {
        if (!begin.isMacroID() || !end.isMacroID()) return false;
        return sources.getExpansionRange(begin).getAsRange() == sources.getExpansionRange(end).getAsRange();
    }

    static const clang::Stmt* plain_body(const clang::Stmt* body) {
        auto* coroutine = llvm::dyn_cast_or_null<clang::CoroutineBodyStmt>(body);
        return coroutine ? coroutine->getBody() : body;
    }
    static const clang::CompoundStmt* compound_body(const clang::Stmt* body) {
        return llvm::dyn_cast_or_null<clang::CompoundStmt>(plain_body(body));
    }

    // ─── Items ───

    Item make(Kind kind, clang::SourceLocation begin, clang::SourceLocation end) const {
        Item item;
        item.kind = kind;
        item.begin = begin_of(begin);
        item.end = end_of(end);
        return item;
    }
    Item make_raw(clang::SourceLocation begin, clang::SourceLocation end, const char* cause) const {
        Item item = make(Kind::Raw, begin, end);
        item.cause = cause;
        return item;
    }
    Item make_call(clang::SourceLocation begin, clang::SourceLocation end, Shape shape = Shape::Call) const {
        Item item = make(Kind::Mac, begin, end);
        item.shape = shape;
        return item;
    }
    void set_braces(Item& item, clang::SourceLocation open, clang::SourceLocation close) const {
        item.open_brace = written_begin(open);
        item.close_brace = written_begin(close);
    }

    // ─── Lambdas ───

    struct LambdaFinder : clang::RecursiveASTVisitor<LambdaFinder> {
        using Base = clang::RecursiveASTVisitor<LambdaFinder>;
        Outliner& outliner;
        std::set<const clang::Stmt*> closed = {};
        std::map<size_t, const clang::CompoundStmt*> found = {};

        explicit LambdaFinder(Outliner& o) : outliner(o) {}

        bool dataTraverseStmtPre(clang::Stmt* s) { return !closed.count(s); }

        bool TraverseLambdaExpr(clang::LambdaExpr* lambda) {
            const clang::Stmt* body = lambda->getBody();
            const clang::CompoundStmt* braces = compound_body(body);
            if (outliner.is_written(braces) && !outliner.stays_in_text(braces)) {
                found[outliner.begin_of(braces->getLBracLoc())] = braces;
                closed.insert(body);
                closed.insert(braces);
            }
            return Base::TraverseLambdaExpr(lambda);
        }
    };

    // kernel.md, section 8: no statement, or one that is a return, an expression or a whole macro call.
    bool stays_in_text(const clang::CompoundStmt* body) const {
        if (body->body_empty()) return true;
        if (body->size() != 1) return false;
        const clang::Stmt* only = body->body_front();
        return llvm::isa<clang::Expr>(only) || llvm::isa<clang::ReturnStmt>(only) ||
               is_one_call(only->getBeginLoc(), only->getEndLoc());
    }

    std::vector<Item> take_lambdas(const LambdaFinder& finder) {
        std::vector<Item> lambdas;
        for (auto& [begin, body] : finder.found) {
            Item item = make(Kind::Lam, body->getLBracLoc(), body->getRBracLoc());
            item.shape = Shape::Lambda;
            set_braces(item, body->getLBracLoc(), body->getRBracLoc());
            add_statements(item.children, body);
            lambdas.push_back(std::move(item));
        }
        return lambdas;
    }
    std::vector<Item> lambdas_in(const clang::Stmt* s, std::initializer_list<const clang::Stmt*> closed = {}) {
        LambdaFinder finder(*this);
        finder.closed.insert(closed.begin(), closed.end());
        finder.TraverseStmt(const_cast<clang::Stmt*>(s));
        return take_lambdas(finder);
    }
    std::vector<Item> lambdas_in(const std::vector<const clang::Decl*>& decls, const clang::Stmt* closed) {
        LambdaFinder finder(*this);
        if (closed) finder.closed.insert(closed);
        for (const clang::Decl* d : decls) {
            if (llvm::isa<clang::TagDecl, clang::ExplicitInstantiationDecl>(described(d))) continue;
            finder.TraverseDecl(const_cast<clang::Decl*>(d));
        }
        return take_lambdas(finder);
    }

    // ─── Statements ───

    void add_statements(std::vector<Item>& out, const clang::CompoundStmt* body) {
        for (auto s = body->body_begin(); s != body->body_end(); ++s) {
            // An invocation can supply whole statements and then the head of the next one: that is one line, the last.
            size_t begin = begin_of((*s)->getBeginLoc());
            auto next = std::next(s);
            bool goes_on = begin != Item::NONE && next != body->body_end() && begin_of((*next)->getBeginLoc()) == begin;
            if (goes_on && is_one_call((*s)->getBeginLoc(), (*s)->getEndLoc()) &&
                !is_one_call((*next)->getBeginLoc(), (*next)->getEndLoc())) {
                continue;
            }
            add_statement(out, *s);
        }
    }

    Item make_body(const clang::Stmt* s) {
        Item body = make(Kind::Block, s->getBeginLoc(), s->getEndLoc());
        body.shape = Shape::Body;
        auto* braces = llvm::dyn_cast<clang::CompoundStmt>(s);
        body.braced = is_written(braces);
        if (body.braced) {
            set_braces(body, braces->getLBracLoc(), braces->getRBracLoc());
            add_statements(body.children, braces);
        } else {
            add_statement(body.children, s);
        }
        return body;
    }

    // The one body that the source writes behind a macro that supplies the head, through nested heads of that macro.
    const clang::Stmt* body_after_call(const clang::Stmt* s, size_t call_end) const {
        std::vector<const clang::Stmt*> inside;
        if (auto* x = llvm::dyn_cast<clang::IfStmt>(s)) inside = {x->getThen(), x->getElse()};
        else if (auto* x = llvm::dyn_cast<clang::ForStmt>(s)) inside = {x->getBody()};
        else if (auto* x = llvm::dyn_cast<clang::CXXForRangeStmt>(s)) inside = {x->getBody()};
        else if (auto* x = llvm::dyn_cast<clang::WhileStmt>(s)) inside = {x->getBody()};
        else if (auto* x = llvm::dyn_cast<clang::SwitchStmt>(s)) inside = {x->getBody()};
        else if (auto* x = llvm::dyn_cast<clang::SwitchCase>(s)) inside = {x->getSubStmt()};
        else if (auto* x = llvm::dyn_cast<clang::LabelStmt>(s)) inside = {x->getSubStmt()};
        else if (auto* x = llvm::dyn_cast<clang::AttributedStmt>(s)) inside = {x->getSubStmt()};
        const clang::Stmt* found = nullptr;
        for (const clang::Stmt* body : inside) {
            if (!body) continue;
            size_t begin = begin_of(body->getBeginLoc());
            if (begin == Item::NONE) continue;
            const clang::Stmt* candidate = begin >= call_end ? body : body_after_call(body, call_end);
            if (candidate && found) return nullptr;
            if (candidate) found = candidate;
        }
        return found;
    }

    Item make_frame(Kind kind, const clang::Stmt* s, clang::SourceLocation paren,
                    std::initializer_list<const clang::Stmt*> bodies) {
        Item item = make(kind, s->getBeginLoc(), s->getEndLoc());
        item.paren_end = written_end(paren);
        item.lambdas = lambdas_in(s, bodies);
        for (const clang::Stmt* body : bodies) {
            if (body) item.children.push_back(make_body(body));
        }
        return item;
    }

    void add_try_bodies(std::vector<Item>& out, const clang::CXXTryStmt* s) {
        out.push_back(make_body(s->getTryBlock()));
        for (unsigned i = 0; i < s->getNumHandlers(); i++) out.push_back(make_body(s->getHandler(i)->getHandlerBlock()));
    }

    void add_statement(std::vector<Item>& out, const clang::Stmt* s) {
        size_t first = out.size();
        add_statement_items(out, s);
        for (size_t i = first; i < out.size(); i++) {
            switch (out[i].kind) {
            case Kind::Let: case Kind::Use: case Kind::Decl: case Kind::Type: break;
            default: out[i].is_statement = true;
            }
        }
    }

    void add_statement_items(std::vector<Item>& out, const clang::Stmt* s) {
        clang::SourceLocation begin = s->getBeginLoc();
        clang::SourceLocation end = s->getEndLoc();
        if (begin_of(begin) == Item::NONE) {
            // A label can come from an included file and its statement from this one.
            if (auto* x = llvm::dyn_cast<clang::SwitchCase>(s); x && x->getSubStmt()) add_statement(out, x->getSubStmt());
            return;
        }
        if (is_one_call(begin, end)) {
            out.push_back(make_call(begin, end));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::DeclStmt>(s)) {
            add_group(out, {x->decl_begin(), x->decl_end()}, begin, end, true);
            return;
        }
        if (begin.isMacroID() && !llvm::isa<clang::Expr>(s)) {
            size_t call_end = end_of(begin);
            const clang::Stmt* body = body_after_call(s, call_end);
            if (body && end_of(body->getEndLoc()) == end_of(end)) {
                Item item = make_call(begin, end, Shape::MacroHead);
                item.lambdas = lambdas_in(s, {body});
                item.children.push_back(make_body(body));
                out.push_back(std::move(item));
                return;
            }
        }
        if (auto* x = llvm::dyn_cast<clang::AttributedStmt>(s)) {
            Item item = make(Kind::Attr, begin, begin);
            item.end = begin_of(x->getSubStmt()->getBeginLoc());
            out.push_back(std::move(item));
            add_statement(out, x->getSubStmt());
            return;
        }
        if (begin.isMacroID() && !llvm::isa<clang::Expr>(s)) {
            out.push_back(make_raw(begin, end, "a macro supplies part of a statement"));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::CompoundStmt>(s)) {
            if (!is_written(x)) {
                out.push_back(make_raw(begin, end, "a brace from a macro"));
                return;
            }
            Item item = make(Kind::Block, begin, end);
            set_braces(item, x->getLBracLoc(), x->getRBracLoc());
            add_statements(item.children, x);
            out.push_back(std::move(item));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::IfStmt>(s)) {
            clang::SourceLocation paren = x->isConsteval() ? clang::SourceLocation() : x->getRParenLoc();
            out.push_back(make_frame(Kind::If, s, paren, {x->getThen(), x->getElse()}));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::ForStmt>(s)) {
            out.push_back(make_frame(Kind::For, s, x->getRParenLoc(), {x->getBody()}));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::CXXForRangeStmt>(s)) {
            out.push_back(make_frame(Kind::For, s, x->getRParenLoc(), {x->getBody()}));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::WhileStmt>(s)) {
            out.push_back(make_frame(Kind::While, s, x->getRParenLoc(), {x->getBody()}));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::SwitchStmt>(s)) {
            out.push_back(make_frame(Kind::Switch, s, x->getRParenLoc(), {x->getBody()}));
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::DoStmt>(s)) {
            out.push_back(make_frame(Kind::Repeat, s, x->getRParenLoc(), {x->getBody()}));
            out.back().while_word = written_begin(x->getWhileLoc());
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::CXXTryStmt>(s)) {
            out.push_back(make(Kind::Try, begin, end));
            add_try_bodies(out.back().children, x);
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::SwitchCase>(s)) {
            Item item = make(llvm::isa<clang::DefaultStmt>(s) ? Kind::Default : Kind::Case, begin, begin);
            item.end = written_begin(x->getColonLoc());
            if (item.end == Item::NONE) {
                out.push_back(make_raw(begin, end, "a label from a macro"));
                return;
            }
            out.push_back(std::move(item));
            if (x->getSubStmt()) add_statement(out, x->getSubStmt());
            return;
        }
        if (auto* x = llvm::dyn_cast<clang::LabelStmt>(s)) {
            out.push_back(make(Kind::Label, begin, x->getIdentLoc()));
            add_statement(out, x->getSubStmt());
            return;
        }
        if (llvm::isa<clang::AsmStmt>(s)) {
            out.push_back(make_raw(begin, end, "asm"));
            return;
        }
        Kind kind = llvm::isa<clang::ReturnStmt>(s) ? Kind::Return
                  : llvm::isa<clang::CoreturnStmt>(s) ? Kind::CoReturn
                  : llvm::isa<clang::BreakStmt>(s) ? Kind::Break
                  : llvm::isa<clang::ContinueStmt>(s) ? Kind::Continue
                  : llvm::isa<clang::GotoStmt, clang::IndirectGotoStmt>(s) ? Kind::Goto
                  : llvm::isa<clang::NullStmt>(s) ? Kind::Nop
                  : llvm::isa<clang::Expr>(s) ? Kind::Do
                  : Kind::Raw;
        Item item = make(kind, begin, end);
        if (kind == Kind::Raw) item.cause = std::string("a statement without a kind: ") + s->getStmtClassName();
        else item.lambdas = lambdas_in(s);
        out.push_back(std::move(item));
    }

    // ─── Declarations ───

    // The declaration that a friend or template declaration is about.
    static const clang::Decl* described(const clang::Decl* d) {
        if (auto* x = llvm::dyn_cast<clang::FriendDecl>(d); x && x->getFriendDecl()) d = x->getFriendDecl();
        if (auto* x = llvm::dyn_cast<clang::TemplateDecl>(d); x && x->getTemplatedDecl()) d = x->getTemplatedDecl();
        return d;
    }

    static bool is_implicit_instance(const clang::Decl* d) {
        auto implicit = [](clang::TemplateSpecializationKind k) { return k == clang::TSK_ImplicitInstantiation; };
        if (auto* x = llvm::dyn_cast<clang::ClassTemplateSpecializationDecl>(d)) return implicit(x->getSpecializationKind());
        if (auto* x = llvm::dyn_cast<clang::VarTemplateSpecializationDecl>(d)) return implicit(x->getSpecializationKind());
        if (auto* x = llvm::dyn_cast<clang::FunctionDecl>(d)) return implicit(x->getTemplateSpecializationKind());
        return false;
    }

    static bool is_explicit_instance(const clang::Decl* d) {
        clang::TemplateSpecializationKind kind = clang::TSK_Undeclared;
        if (auto* x = llvm::dyn_cast<clang::ClassTemplateSpecializationDecl>(d)) kind = x->getSpecializationKind();
        if (auto* x = llvm::dyn_cast<clang::VarTemplateSpecializationDecl>(d)) kind = x->getSpecializationKind();
        return kind == clang::TSK_ExplicitInstantiationDefinition || kind == clang::TSK_ExplicitInstantiationDeclaration ||
               llvm::isa<clang::ExplicitInstantiationDecl>(d);
    }

    bool is_item(const clang::Decl* d) const {
        if (d->isImplicit() || is_implicit_instance(d) || begin_of(d->getBeginLoc()) == Item::NONE) return false;
        // Module lines are read from the tokens: `module` has no declaration, and that of `import` has no end.
        if (llvm::isa<clang::ImportDecl, clang::BindingDecl, clang::ParmVarDecl, clang::PragmaCommentDecl,
                      clang::PragmaDetectMismatchDecl, clang::OMPThreadPrivateDecl, clang::RequiresExprBodyDecl,
                      clang::UsingShadowDecl>(d)) {
            return false;
        }
        auto* tag = llvm::dyn_cast<clang::TagDecl>(d);
        return !(tag && !tag->isThisDeclarationADefinition() && tag->isEmbeddedInDeclarator());
    }

    // Declarations that start at one offset are one item, and so are `static struct {..}` and the variable behind it.
    void add_context(std::vector<Item>& out, const clang::DeclContext* scope) {
        struct Group {
            std::vector<const clang::Decl*> decls;
            clang::SourceLocation begin;
            clang::SourceLocation end;
        };
        std::vector<Group> groups;
        for (const clang::Decl* d : scope->decls()) {
            if (!is_item(d)) continue;
            clang::SourceLocation begin = d->getBeginLoc();
            if (groups.empty() || begin_of(begin) > begin_of(groups.back().begin)) {
                groups.push_back({{d}, begin, d->getEndLoc()});
                continue;
            }
            Group& last = groups.back();
            if (begin_of(begin) < begin_of(last.begin)) last.begin = begin;
            last.decls.push_back(d);
            last.end = d->getEndLoc();
        }
        for (Group& g : groups) add_group(out, g.decls, g.begin, g.end, false);
    }

    Kind kind_of(const std::vector<const clang::Decl*>& group, bool is_local) const {
        for (const clang::Decl* d : group) {
            if (llvm::isa<clang::FriendDecl, clang::FriendTemplateDecl>(d) || is_explicit_instance(d)) return Kind::Decl;
        }
        for (const clang::Decl* d : group) {
            const clang::Decl* x = described(d);
            if (llvm::isa<clang::TagDecl>(x)) continue;
            if (llvm::isa<clang::AccessSpecDecl>(x)) return Kind::Access;
            if (llvm::isa<clang::EmptyDecl>(x)) return Kind::Nop;
            if (llvm::isa<clang::FileScopeAsmDecl>(x)) return Kind::Raw;
            if (llvm::isa<clang::VarDecl, clang::FieldDecl>(x)) return is_local ? Kind::Let : Kind::Var;
            if (llvm::isa<clang::TypedefNameDecl, clang::TypeAliasTemplateDecl, clang::BaseUsingDecl,
                          clang::UsingDirectiveDecl, clang::NamespaceAliasDecl, clang::UnresolvedUsingValueDecl,
                          clang::UnresolvedUsingTypenameDecl, clang::UsingPackDecl>(x)) {
                return Kind::Use;
            }
            return Kind::Decl;
        }
        return Kind::Decl;
    }

    void add_scope(std::vector<Item>& out, const clang::DeclContext* scope, clang::SourceLocation begin,
                   clang::SourceLocation end, clang::SourceLocation close) {
        if (begin.isMacroID() && close.isMacroID()) {
            out.push_back(make_call(begin, begin, Shape::MacroEdge));
            add_context(out, scope);
            out.push_back(make_call(close, close, Shape::MacroEdge));
            return;
        }
        if (begin.isMacroID() || close.isMacroID()) {
            out.push_back(make_raw(begin, end, "a macro supplies one end of a namespace"));
            return;
        }
        Item item = make(Kind::Ns, begin, end);
        item.close_brace = written_begin(close);
        add_context(item.children, scope);
        out.push_back(std::move(item));
    }

    // Whether one invocation supplies the name and the parameters: TEST(adds) { .. }, but not API void f() { .. }.
    bool head_from_macro(const clang::FunctionDecl* f) const {
        clang::SourceLocation name = f->getLocation();
        clang::FunctionTypeLoc type = f->getFunctionTypeLoc();
        return name.isMacroID() && type && is_one_call(name, type.getRParenLoc());
    }

    bool add_function(std::vector<Item>& out, const std::vector<const clang::Decl*>& group, clang::SourceLocation begin,
                      clang::SourceLocation end) {
        bool brace_from_macro = false;
        for (const clang::Decl* d : group) {
            auto* f = llvm::dyn_cast<clang::FunctionDecl>(described(d));
            if (!f || !f->doesThisDeclarationHaveABody() || f->isDefaulted() || f->isDeleted()) continue;
            const clang::Stmt* body = plain_body(f->getBody());
            auto* tries = llvm::dyn_cast_or_null<clang::CXXTryStmt>(body);
            auto* braces = tries ? tries->getTryBlock() : llvm::dyn_cast_or_null<clang::CompoundStmt>(body);
            if (!is_written(braces)) {
                brace_from_macro |= !is_one_call(begin, end);
                continue;
            }
            Item item = make(Kind::Fn, begin, end);
            item.end = end_of(tries ? tries->getEndLoc() : braces->getRBracLoc());
            if (head_from_macro(f)) item.shape = Shape::MacroHead;
            set_braces(item, braces->getLBracLoc(), braces->getRBracLoc());
            // The coroutine body is what the declaration holds, so it must be closed too.
            LambdaFinder finder(*this);
            finder.closed = {body, f->getBody()};
            finder.TraverseDecl(const_cast<clang::Decl*>(d));
            item.lambdas = take_lambdas(finder);
            if (tries) add_try_bodies(item.children, tries);
            else add_statements(item.children, braces);
            out.push_back(std::move(item));
            return true;
        }
        if (brace_from_macro) out.push_back(make_raw(begin, end, "a brace from a macro"));
        return brace_from_macro;
    }

    bool add_type(std::vector<Item>& out, const std::vector<const clang::Decl*>& group, clang::SourceLocation begin,
                  clang::SourceLocation end) {
        for (const clang::Decl* d : group) {
            auto* tag = llvm::dyn_cast<clang::TagDecl>(described(d));
            if (!tag || !tag->isThisDeclarationADefinition() || is_explicit_instance(tag)) continue;
            clang::SourceRange braces = tag->getBraceRange();
            if (braces.isValid() && (braces.getBegin().isMacroID() || braces.getEnd().isMacroID()) &&
                !is_one_call(braces.getBegin(), braces.getEnd()) && !is_one_call(begin, end)) {
                out.push_back(make_raw(begin, end, "a brace from a macro"));
                return true;
            }
            if (written_begin(braces.getBegin()) == Item::NONE || written_begin(braces.getEnd()) == Item::NONE) continue;
            Item item = make(Kind::Type, begin, end);
            set_braces(item, braces.getBegin(), braces.getEnd());
            auto* enumeration = llvm::dyn_cast<clang::EnumDecl>(tag);
            if (!enumeration) {
                add_context(item.children, tag);
                out.push_back(std::move(item));
                return true;
            }
            item.is_enum = true;
            for (const clang::EnumConstantDecl* value : enumeration->enumerators()) {
                clang::SourceLocation from = value->getBeginLoc();
                if (begin_of(from) == Item::NONE) continue;
                item.children.push_back(make(Kind::Val, from, value->getEndLoc()));
                if (is_one_call(from, value->getEndLoc())) item.children.back().shape = Shape::Call;
            }
            out.push_back(std::move(item));
            return true;
        }
        return false;
    }

    void add_group(std::vector<Item>& out, const std::vector<const clang::Decl*>& group, clang::SourceLocation begin,
                   clang::SourceLocation end, bool is_local) {
        if (add_function(out, group, begin, end)) return;
        const clang::Decl* first = group.front();
        if (auto* x = llvm::dyn_cast<clang::NamespaceDecl>(first)) {
            const clang::NamespaceDecl* last = x;
            for (bool deeper = true; deeper;) {
                deeper = false;
                for (const clang::Decl* d : last->decls()) {
                    auto* inner = llvm::dyn_cast<clang::NamespaceDecl>(d);
                    if (inner && inner->isNested()) { last = inner; deeper = true; break; }
                }
            }
            return add_scope(out, last, begin, end, last->getRBraceLoc());
        }
        if (auto* x = llvm::dyn_cast<clang::LinkageSpecDecl>(first)) {
            if (!x->hasBraces()) return add_context(out, x);
            return add_scope(out, x, begin, end, x->getRBraceLoc());
        }
        if (auto* x = llvm::dyn_cast<clang::ExportDecl>(first)) {
            if (!x->hasBraces()) return add_context(out, x);
            return add_scope(out, x, begin, end, x->getRBraceLoc());
        }
        if (add_type(out, group, begin, end)) return;
        if (is_one_call(begin, group.back()->getEndLoc())) {
            out.push_back(make_call(begin, group.back()->getEndLoc()));
            return;
        }
        Item item = make(kind_of(group, is_local), begin, end);
        if (item.kind == Kind::Raw) item.cause = "asm";
        else item.lambdas = lambdas_in(group, nullptr);
        out.push_back(std::move(item));
    }
};

// ─── Clang's front end ───

struct Recorder : clang::PPCallbacks {
    const clang::SourceManager& sources;
    const clang::LangOptions& language;
    Outline& outline;

    Recorder(const clang::SourceManager& s, const clang::LangOptions& l, Outline& o) : sources(s), language(l), outline(o) {}

    void record(std::map<size_t, size_t>& calls, clang::SourceRange range) {
        if (!range.getBegin().isFileID() || !sources.isInMainFile(range.getBegin())) return;
        clang::SourceLocation end = sources.getExpansionRange(range.getEnd()).getEnd();
        if (!sources.isInMainFile(end)) return;
        calls[sources.getFileOffset(range.getBegin())] =
            sources.getFileOffset(end) + clang::Lexer::MeasureTokenLength(end, sources, language);
    }
    void MacroExpands(const clang::Token&, const clang::MacroDefinition&, clang::SourceRange range,
                      const clang::MacroArgs*) override {
        record(outline.calls, range);
    }
    void PragmaDirective(clang::SourceLocation at, clang::PragmaIntroducerKind kind) override {
        if (kind != clang::PIK__Pragma || !at.isMacroID()) return;
        record(outline.pragma_calls, sources.getExpansionRange(at).getAsRange());
    }
    void SourceRangeSkipped(clang::SourceRange range, clang::SourceLocation) override {
        if (!sources.isInMainFile(range.getBegin())) return;
        outline.skipped.push_back({sources.getFileOffset(range.getBegin()), sources.getFileOffset(range.getEnd())});
    }
};

struct Consumer : clang::ASTConsumer {
    Outline& outline;
    explicit Consumer(Outline& o) : outline(o) {}

    void HandleTranslationUnit(clang::ASTContext& context) override {
        if (context.getDiagnostics().hasErrorOccurred()) return;
        Outliner(context).add_context(outline.items, context.getTranslationUnitDecl());
    }
};

struct Action : clang::ASTFrontendAction {
    Outline& outline;
    explicit Action(Outline& o) : outline(o) {}

    std::unique_ptr<clang::ASTConsumer> CreateASTConsumer(clang::CompilerInstance& compiler, llvm::StringRef) override {
        compiler.getPreprocessor().addPPCallbacks(
            std::make_unique<Recorder>(compiler.getSourceManager(), compiler.getLangOpts(), outline));
        return std::make_unique<Consumer>(outline);
    }
};

struct ActionFactory : clang::tooling::FrontendActionFactory {
    Outline& outline;
    explicit ActionFactory(Outline& o) : outline(o) {}
    std::unique_ptr<clang::FrontendAction> create() override { return std::make_unique<Action>(outline); }
};

std::string first_error(const std::string& diagnostics) {
    size_t at = std::min(diagnostics.find("error: "), diagnostics.find("error:"));
    if (at == std::string::npos) return diagnostics.empty() ? "Clang failed without a message" : diagnostics;
    size_t begin = diagnostics.rfind('\n', at);
    begin = begin == std::string::npos ? 0 : begin + 1;
    return diagnostics.substr(begin, diagnostics.find('\n', at) - begin);
}

bool has_language(const std::vector<std::string>& flags) {
    return std::any_of(flags.begin(), flags.end(), [](const std::string& f) { return f.starts_with("-x"); });
}

// Clang takes a header for C unless it is told otherwise.
const char* language_flag(llvm::StringRef path) {
    llvm::StringRef extension = path.rsplit('.').second;
    if (extension == "cppm" || extension == "ixx" || extension == "mxx") return "-xc++-module";
    bool source = extension == "cpp" || extension == "cc" || extension == "cxx" || extension == "C" || extension == "c++";
    return source ? nullptr : "-xc++";
}

} // namespace

Outline outline_with_clang(const std::string& path, const std::string& source, const std::vector<std::string>& flags) {
    std::vector<std::string> arguments;
    if (!has_language(flags)) {
        if (const char* flag = language_flag(path)) arguments.push_back(flag);
    }
    arguments.insert(arguments.end(), flags.begin(), flags.end());
    const char* resources = std::getenv("ATTO_RESOURCE_DIR");
    for (std::string flag : {"-Wno-everything", "-ferror-limit=0", "-fno-spell-checking", "-fno-caret-diagnostics",
                             "-resource-dir"}) {
        arguments.push_back(flag);
    }
    arguments.push_back(resources ? resources : ATTO_RESOURCE_DIR);
    clang::tooling::FixedCompilationDatabase commands(".", arguments);
    clang::tooling::ClangTool tool(commands, {path});
    tool.mapVirtualFile(path, source);
    std::string diagnostics;
    llvm::raw_string_ostream stream(diagnostics);
    clang::DiagnosticOptions options;
    clang::TextDiagnosticPrinter printer(stream, options);
    tool.setDiagnosticConsumer(&printer);
    tool.setPrintErrorMessage(false);
    Outline outline;
    ActionFactory factory(outline);
    if (tool.run(&factory) != 0) throw ClangError(first_error(stream.str()));
    return outline;
}

RawTokens lex_with_clang(const std::string& source) {
    clang::LangOptions language;
    std::vector<std::string> includes;
    clang::LangOptions::setLangDefaults(language, clang::Language::CXX, llvm::Triple("x86_64-unknown-linux-gnu"), includes,
                                        clang::LangStandard::lang_gnucxx23);
    const char* data = source.data();
    clang::Lexer lexer(clang::SourceLocation(), language, data, data, data + source.size());
    lexer.SetCommentRetentionState(true);
    RawTokens out;
    while (true) {
        clang::Token token;
        bool last = lexer.LexFromRawLexer(token);
        size_t end = size_t(lexer.getBufferLocation() - data);
        // Clang counts a splice in front of a token to the token.
        size_t begin = std::min(skip_space(source, end - token.getLength()), end);
        if (token.isNot(clang::tok::eof)) {
            if (token.is(clang::tok::comment)) {
                out.comments.push_back(source.substr(begin, end - begin));
            } else {
                Token own = {token.is(clang::tok::unknown) ? TokenKind::Unknown : TokenKind::String, begin, end};
                out.tokens.push_back(token_text(source, own));
            }
            std::string& text = token.is(clang::tok::comment) ? out.comments.back() : out.tokens.back();
            while (!text.empty() && (text.back() == ' ' || text.back() == '\t')) text.pop_back();
        }
        if (last || token.is(clang::tok::eof)) break;
    }
    return out;
}

} // namespace atto2
