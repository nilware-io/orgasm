#pragma once
// Clang, paused inside a function body. The file is parsed once with every body cut out; at each cut a driver runs and
// feeds the parser one probe after another. Everything declared before the function stays loaded, so types and
// declarations of different probes can be compared directly.
#include "clang/AST/ASTContext.h"
#include "clang/AST/ExprCXX.h"
#include "clang/Sema/Sema.h"
#include <functional>
#include <set>
#include <string>
#include <vector>

namespace atto {

struct FnInfo {
    std::string file;
    unsigned begin = 0, end = 0;   // '{' and one past '}' in the file
    std::string name;
    std::string skip;              // why it cannot be probed; empty if it can
    bool internal = false;         // static or in an unnamed namespace
    unsigned line = 0, lines = 0;
};

// Every function with a body whose file name starts with one of `roots`.
std::vector<FnInfo> discover(const std::vector<std::string>& args, const std::vector<std::string>& roots, bool& parsed);

// What a hole name means in one probe: a known type, a known value, or still open.
struct Meaning {
    clang::QualType type;
    bool is_value = false;
    std::string value;             // written into the text when known
    bool open() const { return is_value ? value.empty() : type.isNull(); }
};

struct ProbeError {
    unsigned offset;               // in the body text
    unsigned id;
    std::string text;
    bool operator<(const ProbeError& o) const { return std::tie(offset, id) < std::tie(o.offset, o.id); }
};

struct Probe {
    clang::LambdaExpr* fn = nullptr;
    std::set<ProbeError> errors;
    clang::FileID file;
    unsigned body_start = 0;       // offset of the body text in the probe buffer
    std::vector<const clang::Type*> hole_types;   // canonical type of hole i, null if known
    std::vector<const clang::NonTypeTemplateParmDecl*> hole_values;
};

enum class ProbeForm { plain, generic };          // open types declared into the scope, or as the design's generic lambda

class Service {
public:
    virtual ~Service() = default;
    virtual clang::Sema& sema() = 0;
    virtual clang::Scope* scope() = 0;
    virtual clang::FunctionDecl* function() = 0;
    // Parses `[&](params) -> R { body }`. `body` and `params` contain hole names made by hole_name(i).
    virtual Probe parse(const std::string& params, const std::string& body, const std::vector<Meaning>& holes, ProbeForm form,
                        clang::QualType extra = {}) = 0;
    virtual void mute(bool on) = 0;
    virtual void forgive() = 0;      // errors in instantiations seen so far are not counted
};

// Fixed width, so that all probes of one hole set have the same layout. `extra_name` is a free type name for the asker.
std::string hole_name(int i);
std::string param_name(int i);       // the known type of parameter i, without const and &
struct Split {                        // `const X&` is before "const ", ref "&", type X. Pointers and arrays belong to X.
    std::string before, ref;
    clang::QualType type;
};
Split split(clang::QualType t);
extern const char* const extra_name;
std::string slurp(const std::string& path);

using Driver = std::function<void(Service&, const FnInfo&, const std::string& body)>;
bool run(const std::vector<std::string>& args, const std::vector<FnInfo>& all, const std::set<int>& wanted, const Driver& driver);

}
