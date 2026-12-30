#include <cassert>
#include <cmath>
#include <coroutine>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <memory>
#include <mutex>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <vector>
// ---- example 1
struct tick { float s; bool done; };
struct voice { std::function<tick(voice&)> gen; float phase = 0, step = 0, amp = 1; };
std::vector<voice> voices; std::mutex voices_mutex; float delay_line[48000]; int head = 0;
float mix() {
  std::lock_guard lock{voices_mutex};
  int sum = 0;
  std::erase_if(voices, [&sum](voice& v) {
    tick r = v.gen(v);
    sum += r.s;
    return r.done;
  });
  float out = sum + delay_line[head] * 0.7f;
  delay_line[head] = out;
  return out;
}
// ---- example 2
struct Vec2 { float x, y; };
Vec2 blend(Vec2, int); float blend(float, int); double blend(double, int);
template <class T> T load(const char*) { return {1, 2}; }
template <class T, int N> struct ring { T data[N]; };
template <class T, int N> ring<T, N + 1> grow(ring<T, N>);
void feed(std::vector<Vec2>& out, ring<float, 5>& big) {
  Vec2 a = load<Vec2>("pos");
  out.push_back(blend(a, 3));
  big = grow<float, 4>({});
}
// ---- example 3
template <class T> struct seq { struct promise_type { T v; seq get_return_object() { return {}; } std::suspend_always initial_suspend() { return {}; }
  std::suspend_always final_suspend() noexcept { return {}; } std::suspend_always yield_value(T x) { v = x; return {}; } void return_void() {} void unhandled_exception() {} }; };
struct dev { int read(); };
seq<float> glide(float from, float to, int n) {
  for (int i = 0; i < n; ++i)
    co_yield std::lerp(from, to, float(i) / n);
}
int retry(dev& d) {
  int left = 3;
again:
  try {
    return d.read();
  } catch (const std::runtime_error&) {
    if (left-- > 0) goto again;
    throw;
  }
}
// ---- example 4
template <class T> concept Scalar = requires(T a) { a * a; };
template <Scalar T> class smoother final {
public:
  explicit smoother(T k) noexcept : k(k) {}
  smoother(smoother&&) = default;
  T operator()(T x) & { return y += (x - y) * k; }
private:
  T k;
  T y{};
};
template <class T> smoother(T) -> smoother<T>;
// ---- example 5: strip, soa, save
template <class T> struct strip_ { using type = T; };
template <class U> struct strip_<U*> { using type = typename strip_<U>::type; };
template <class U, class D> struct strip_<std::unique_ptr<U, D>> { using type = typename strip_<U>::type; };
template <class T> using strip = typename strip_<T>::type;
static_assert(std::is_same_v<strip<std::unique_ptr<int*>>, int>);
struct particle { float x, y; std::uint8_t kind; unsigned alive : 1; };
struct particle_soa {
  std::vector<float> x;
  std::vector<float> y;
  std::vector<std::uint8_t> kind;
  std::vector<unsigned> alive;
  void push_back(const particle& v) { x.push_back(v.x); y.push_back(v.y); kind.push_back(v.kind); alive.push_back(v.alive); }
};
namespace atto { template <class T> struct members; }
template <> struct atto::members<particle> {
  template <class F> static constexpr void each(auto& o, F f) { f("x", o.x); f("y", o.y); f("kind", o.kind); f("alive", o.alive); }
};
template <class T, class Out> void save(const T& v, Out& out) {
  atto::members<T>::each(v, [&](std::string_view name, const auto& value) { out.field(name, value); });
}
struct Out { int n = 0; void field(std::string_view s, double d) { ++n; std::printf("%.*s=%g ", int(s.size()), s.data(), d); } };
// ---- example 6
float ridge(float x, float sharp) { return std::pow(std::max(0.0f, 1.0f - std::abs(x)), sharp); }

Vec2 blend(Vec2 v, int k) { return {v.x * k, v.y * k}; }
template <class T, int N> ring<T, N + 1> grow(ring<T, N>) { return {}; }
int dev::read() { return 1; }
int main() {
  voices.push_back({[](voice& v) { v.amp *= 0.5f; return tick{v.amp, v.amp < 0.3f}; }});
  float a = mix(), b = mix(); std::printf("%.3f %.3f left %zu\n", a, b, voices.size());
  particle_soa s; s.push_back({1, 2, 3, 1}); Out o; save(particle{1, 2, 3, 1}, o); std::printf("| %d fields, soa %zu\n", o.n, s.kind.size());
  smoother f{0.5f}; std::printf("%.3f ridge %.3f\n", f(1.f), ridge(0.5f, 2.f));
  assert(o.n == 4);
}
