// Cases behind the tuned rules; see "Differences from the design" in RESULTS.md. /*?*/ marks what is erased.
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <variant>
#include <vector>

struct shape { virtual ~shape() = default; virtual float area() const = 0; };
struct disc : shape { float r = 1; float area() const override { return r * r; } };
struct point { float x, y; };
enum class mode { off, on };
void copy(char* to, int n);
void show(const std::filesystem::path& p);
bool changed_here();
using item = std::variant<std::monostate, int>;

int index(const std::vector<int>& v) { int s = 0; for (/*?*/size_t i = 0; i < v.size(); i++) s += v[i]; return s; }
void buffer() { /*?*/char b[64]; copy(b, 64); }
std::shared_ptr<shape> from_base() { return std::make_shared</*?*/disc>(); }
int param_switch(/*?*/mode m) { switch (m) { case mode::off: return 0; case mode::on: return 1; } return 2; }
bool flag() { /*?*/bool changed = false; changed |= changed_here(); return changed; }
long shifted(int n) { return /*?*/1LL << n; }
float tenth(int i) { return i / /*?*/20.0f; }
float only_read() { float s = 0; for (/*?*/int i = 0; i < 4; i++) s += i * 0.5f; return s; }
void param_path(/*?*/const std::string& name) { std::filesystem::path p(name); show(p); }
bool param_pack(/*?*/const item& i) { return std::holds_alternative<std::monostate>(i); }
std::unique_ptr<point> made() { std::unique_ptr<point> p = std::make_unique</*?*/point>(); return p; }
void stored() { std::function<bool(const point&)> f = [](const /*?*/point& p) { return p.x > 0; }; (void)f; }
void clash() { /*?*/point a; /*?*/point b = a; a = b; }
