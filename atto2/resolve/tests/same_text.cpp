// Strict text. Compiled twice, with two sets of erased types that give the same markers. The solver sees one text, so it
// must give one answer: whatever it says may depend on where the markers are, and on nothing else of the erased types.
#include <map>
#include <string>
#include <vector>
#ifdef OTHER
using number = short;
using counter = unsigned;
using words = std::string;
using wide = const char*;
using handle = const int*;
using real = float;
#else
using number = unsigned char;
using counter = short;
using words = std::vector<char>;
using wide = const void*;
using handle = int*;
using real = long;
#endif
struct text { text(const std::string&); text(const std::vector<char>&); };
void take_int(int);
void take_long(long);
void take_text(const text&);
void take_double(double);
void look(const int*);
void put(int); void put(long);
int* made();

void marked_argument_param(number x) { take_int(x); take_long(x); }
void marked_overload_param(number x) { put(x); }
void marked_class_param(const words& x) { take_text(x); }
void only_tested_param(wide x) { if (x) take_int(1); }
void to_const_param(handle x) { look(x); }
void marked_initialiser() { /*?*/counter n = 7; take_int(n); }
void marked_sum(double d) { /*?*/real r = d; take_double(r * d); }
int marked_return_param(number x) { return x; }
void through_arms_param(bool b, number x) { take_long(b ? x : 1L); }
void own_checked_param(int depth, number x) { if (depth) own_checked_param(depth, x); take_int(depth); }
static void self_param(number x, long y) { take_long(y); self_param(x, y); }
void two_holes() { /*?*/counter a = 1; /*?*/int b = a; take_int(b); }
