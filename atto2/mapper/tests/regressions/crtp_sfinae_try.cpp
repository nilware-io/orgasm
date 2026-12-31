#include <vector>
#include <ranges>
#include <memory>
#include <type_traits>
template <class D> struct base { void go() { static_cast<D*>(this)->impl(); } };
struct d : base<d> { void impl() {} };
template <class T, std::enable_if_t<std::is_integral_v<T>, int> = 0> int k(T) { return 1; }
template <class T> requires std::is_floating_point_v<T> int k(T) { return 2; }
template <template <class...> class C, class... T> struct ap { using type = C<T...>; };
template <class... T> struct list {};
template <class L> struct rev; template <> struct rev<list<>> { using type = list<>; };
constexpr int sum() { std::vector<int> v{1, 2, 3}; int s = 0; for (int x : v) s += x; return s; }
static_assert(sum() == 6);
int pipe(const std::vector<int>& v) { int s = 0; for (int x : v | std::views::filter([](int i) { return i & 1; }) | std::views::transform([](int i) { return i * i; })) s += x; return s; }
struct T3 { int x; T3() try : x(1) { } catch (...) { } };
int gt(int n) { again: if (n > 3) goto done; ++n; goto again; done: return n; }
void own(std::unique_ptr<int> p); void mv() { auto p = std::make_unique<int>(1); own(std::move(p)); }
