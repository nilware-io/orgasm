// Strict text, see STRICT.md. The tool works out the markers of this file before it erases what stands behind /*?*/; the
// text there is the expected answer.
#include <atomic>
#include <cstdlib>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct Status { virtual ~Status() = default; };
struct StatusPrinter : Status {};
struct Pool { int depth; void grow(); int size() const; };
struct point { float x, y; };
void take_int(int);
void take_long(long);
void take_text(const char*);
void put(int); void put(double); void put(const std::string&);
short narrow(float);

// The examples of resolve/STRICT_RULE.md, section 4
float average(const std::vector<float>& v) { /*?*/float sum = 0; for (size_t i = 0; i < v.size(); ++i) sum += v[i]; return sum / v.size(); }
int depth_of(const std::string& t) { /*?*/int depth = -1; depth = atol(t.c_str()); return depth; }
void lengths(const std::string& s) { /*?*/int m = s.size(); take_int(m); /*?*/int open = s.size(); (void)open; }
Status* interface() { /*?*/Status* status = new StatusPrinter; return status; }
std::string config(bool release) { /*?*/std::string config = release ? "Release" : "Debug"; return config; }
int count() { static /*?*/std::atomic<int> next = 1; return next++; }
void iterators(const std::map<std::string, Pool*>& pools, std::map<std::string, Pool*>& loose) {
    for (/*?*/std::map<std::string, Pool*>::const_iterator it = pools.begin(); it != pools.end(); ++it) (void)it;
    /*?*/std::map<std::string, Pool*>::const_iterator other = loose.begin(); (void)other;
}

// What a place without a marker says
void literals() { /*?*/int a = 0; /*?*/double b = 1.0; /*?*/char c = 'x'; /*?*/bool d = false; (void)a, (void)b, (void)c, (void)d; }
void same_pair(char c, unsigned char u) { /*?*/char a = c; if (a == c) take_int(a); /*?*/unsigned char b = 7; if (b == u) take_int(b); }
long exact_param(/*?*/int n) { take_int(n); take_long(n); return n; }
bool labels_param(/*?*/char c) { switch (c) { case 'a': return true; } return false; }
void overload_param(/*?*/double d) { put(d); }                    // int, double or std::string: all three fit
void overload_marked_param(/*?*/float f) { put(f); }              // none of them
void result_param(/*?*/float x, /*?*/float y, float& out) { out = x * y; }
void sum_known(float g, /*?*/int n) { /*?*/float out = n * g; out = g; }

// A pointer goes to a pointer to const without a marker
void either(Pool* p, const Pool* q) {
    /*?*/Pool* read = p; (void)read->size();
    /*?*/Pool* changed = p; changed->grow();
    /*?*/const Pool* fixed = q; (void)fixed;
}

// Operators and assignments that a class has as well
void append(char c) { /*?*/std::string val; val += c; }
void scaled_param(/*?*/point* p) { take_int((p + 1)->x); }
void text() { /*?*/const char* p = "x"; take_text(p); static const char* q; q = p; /*?*/const char* none = nullptr; none = q; (void)none; }

// Grabs, shapes, macros
#define TWICE(x) ((x) + (x))
void grabs(std::vector<int>& v) { std::erase_if(v, [](/*?*/int x) { return x > 3; }); std::function<void(const Pool*)> f = [](/*?*/const Pool* p) { (void)p; }; }
std::shared_ptr<Status> made() { return std::make_shared</*?*/StatusPrinter>(); }
std::shared_ptr<Pool> made_same() { return std::make_shared</*?*/Pool>(); }
void hidden_param(/*?*/short s, int& out) { out = TWICE(s); }

// Found on unseen code after the first freeze: an array with an empty list, and a number added to a pointer
void fill(char*);
void array_or_pointer() { /*?*/char path[64] = {}; fill(path); /*?*/char* at = {}; at = path; fill(at); }
const char* beyond(const char* p, unsigned n) { return p + /*?*/7 + n; }

// What may be filled after all: an index without a marker is a number, so its operators are the built-in ones
int indexed(const std::vector<int>& v, const int* p) { for (/*?*/size_t i = 0; i < v.size(); ++i) if (v[i]) return 1; for (/*?*/unsigned i = 0; i < 3u; ++i) if (p[i]) return 2; return 0; }
struct Index { int i; operator int() const; bool operator<(int) const; };
int class_index(const int* p) { /*?*/Index i{0}; if (i < 3) return p[i]; return 0; }      // $to(i): a class is converted
void not_indexed(size_t n) { for (/*?*/size_t i = 0; i < n; ++i) take_int(1); }            // a class could be all of this
void null_first(const char* s) { /*?*/const char* p = nullptr; p = s; if (p == s) take_text("x"); }
// volatile, const further inside and noexcept have a marker, so without one there are only two answers
void inner(char** a, volatile int* w, void (*g)() noexcept) { /*?*/const char* const* p = a; (void)p; /*?*/volatile int* v = w; (void)v; /*?*/void (*f)() = g; f(); }
