// The parameters are erased and every function calls itself. Compiled twice, with two sets of types: the answers must be
// the same, because the solver may not read the signature that was erased.
#include <string>
#ifdef OTHER
using number = int;
using words = const char*;
#else
using number = long;
using words = std::string;
#endif
struct point { int x; };
struct other { int x; };
#ifdef OTHER
using place = other;
#else
using place = point;
#endif
void take_int(int);

static void plain_param(number x) { if (x) plain_param(x); }
static int nested_param(number x) { return x ? 1 + nested_param(x) : 0; }
static void words_param(words x) { words_param(x); }
struct member { void of_class_param(number x) { of_class_param(x); this->of_class_param(x); } };
struct fixed { static void of_type_param(number x) { fixed::of_type_param(x); } };
namespace several {
void loaded_param(point*, int);
static void loaded_param(number x) { loaded_param(x); }
}
namespace by_argument {
struct key { int k; };
static void adl_param(const key& k, number x) { adl_param(k, x); }
}
namespace operator_param {
struct sum { int v; };
static sum operator+(sum a, place x) { return a + x; }
}
struct made_param { made_param(number x) { if (x) made_param again(x); } };
static void also_param(number x) { take_int(x); also_param(x); }
