// Strict text that two different types fit. Compiled twice; the marked text is the same, each time with another type erased.
// So no answer can be right for both, and the solver must leave these open. Everything here was once filled in without asking.
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>
struct Node { int size() const; int size(); Node* next; };
struct Big { long v; Big(long = 0); bool operator<(int) const; Big& operator=(int); };
struct Word { Word(const char*); bool operator==(const char*) const; };
struct Base { int id; };
struct Derived : Base {};
bool operator==(const Base&, const Base&);
namespace other { struct Event { friend bool post(const Event&); }; }
bool post(int);
int pick(const Node*); int pick(Node*);
struct Pair { float a, b; };
struct Line { Pair from; };
int use(int); int use(long);
void fill(char*);
#ifdef OTHER
using number = std::optional<int>;
using scaled = Big;
using from_long = std::optional<long>;
using pointer = Node*;
using word = Word;
using event = other::Event;
using base = Derived;
using passed = long;
using buffer = char[8];
using letters = const char[4];
using listed = char;
using pair_of = Pair;
#else
using number = int;
using scaled = int;
using from_long = long;
using pointer = const Node*;
using word = const char*;
using event = int;
using base = Base;
using passed = int;
using buffer = char*;
using letters = const char*;
using listed = const char*;
using pair_of = float;
#endif

// An operator can belong to a class
bool equal_param(number x) { return x == 3; }
bool less_param(const number& x) { return x < 3; }
void assigned_param(scaled& x) { x = 7; }
bool text_param(word w) { return w == "x"; }
bool class_param(const base& x, const Base& y) { return x == y; }
// A number goes to a class as well: the marker at 3 is no proof of a number
bool built_from_a_number() { /*?*/from_long o = 3; return o == 4L; }
// T* becomes const T* without a marker
int compared(Node* n, const Node* end) { /*?*/pointer p = n; if (p == end) return 0; return pick(p); }
int arm_param(bool b, pointer p, const Node* q) { const Node* r = b ? p : q; return r->size() + pick(p); }
// C++ also looks for the function where the type of the argument was declared
bool found_by_type_param(const event& e) { return post(e); }
// A lambda converts what it gets, and no place in the text shows that
void grab(std::function<int(int)>& f) { f = [](/*?*/passed x) { return use(x); }; }
// An array becomes a pointer without a marker
void array_param(buffer& b) { fill(b); }
int letters_of() { /*?*/letters t = "abc"; return t[0]; }
// Braces hold elements, arguments or a whole object
size_t braces_param(listed c) { std::string s{c}; return s.size(); }
float nested_param(pair_of v) { Line l{v}; return l.from.a; }
