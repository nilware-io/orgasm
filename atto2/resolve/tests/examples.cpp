// The examples of the design. /*?*/ marks what is erased; the text behind it is the expected answer.
#include <algorithm>
#include <cstdint>
#include <functional>
#include <memory>
#include <numeric>
#include <ranges>
#include <string>
#include <vector>

struct Vec2 { float x, y; };
Vec2 blend(Vec2, int);
float blend(float, int);
double blend(double, int);
template <class T, int N> struct ring { T data[N]; };
template <class T, int N> ring<T, N + 1> grow(ring<T, N>);
template <class T> T load(const char*);
template <class T, int N> ring<T, N * 4> widen(ring<T, N>);

// Example 4: backwards through a call, a template and a constant
void feed(std::vector<Vec2>& out, ring<float, 5>& big) {
    /*?*/Vec2 a = load</*?*/Vec2>("pos");
    out.push_back(blend(a, 3));
    big = grow</*?*/float, /*?*/4>({});
}
void widened(ring<float, 12>& big) { big = widen</*?*/float, /*?*/3>({}); }

// Example 1: the audio tick
struct tick { float s; bool done; };
struct voice { tick gen(); };
struct pool { template <class F> void drop_if(F f) { for (auto& v : list) f(v); } std::vector<voice> list; };
pool voices;
float delay_line[64];
int head;
float mix() {
    /*?*/float sum = /*?*/0.0f;
    voices.drop_if([&sum](/*?*/voice& v) {
        tick r = v.gen();
        sum += r.s;
        return r.done;
    });
    /*?*/float out = sum + delay_line[head] * 0.7f;
    delay_line[head] = out;
    return out;
}

// The table of C.4
void takes_float(float);
void takes_int(int);
void sum_float(tick r) { /*?*/float sum = /*?*/0.0f; sum += r.s; }
void sum_short(const std::int16_t* pcm, int i) { /*?*/int sum = /*?*/0; sum += pcm[i]; }
void sum_one() { /*?*/int sum = /*?*/0; sum += 1; }
void sum_half() { /*?*/double sum = /*?*/0.0; sum += 2.5; }
void sum_unused() { auto sum = /*?*/0; }
void sum_mixed(float f, int i) { /*?*/float sum = /*?*/0.0f; sum += f; sum += i; }
void sum_taken(int i) { /*?*/float sum = /*?*/0.0f; takes_float(sum); sum += i; }
void open_float_double(float f, double d) { /*?*/float sum = /*?*/0.0f; sum += f; sum += d; }
void open_int_unsigned(int i, unsigned u) { /*?*/int sum = /*?*/0; sum += i; sum += u; }
void open_int_float(float f) { /*?*/int sum = /*?*/0; takes_int(sum); sum += f; }

// Pins of the design's library calls
void pins(std::vector<int>& v, std::vector<Vec2>& w) {
    std::sort(w.begin(), w.end(), [](const /*?*/Vec2& a, const /*?*/Vec2& b) { return a.x < b.x; });
    std::erase_if(v, [](/*?*/int x) { return x > 3; });
    auto big = v | std::views::filter([](/*?*/int x) { return x > 0; });
    float s = std::accumulate(w.begin(), w.end(), 0.0f, [](/*?*/float a, const /*?*/Vec2& b) { return a + b.y; });
    std::function<bool(const Vec2&)> f = [](const /*?*/Vec2& p) { return p.x > 0; };
    std::for_each(w.begin(), w.end(), [&](/*?*/Vec2& p) { s += p.x; });
}
void stored_adaptor() { auto f = std::views::filter([](/*?*/int x) { return x > 0; }); }

// Shapes
void shapes(std::vector<float>& out) {
    std::vector</*?*/float> tmp;
    tmp.push_back(out[0]);
    std::vector</*?*/float> other = out;
    std::unique_ptr<Vec2> p = std::make_unique</*?*/Vec2>();
}

// Probes that broke the first version: a member outside its class with private access, extern "C", a local class
class rack {
public:
    float tick(float g);
private:
    float priv(float f) { return f; }
    std::vector<voice> v;
};
float rack::tick(float g) {
    /*?*/float sum = /*?*/0.0f;
    for (/*?*/voice& x : v) sum += x.gen().s * g;
    return priv(sum);
}
extern "C" float from_c(const float* p) { /*?*/float s = p[0]; return s; }
struct any { template <class T> T get(int) const; };
any pick();
float dependent_get() { /*?*/any e = pick(); return e.get<float>(0); }
static float param_open(float a, const Vec2& b) { return a * b.x + blend(a, 2); }
