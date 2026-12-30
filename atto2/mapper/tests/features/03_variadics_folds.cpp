template <class... Ts> struct List { static constexpr int n = sizeof...(Ts); };
template <class... Ts> constexpr auto sum(Ts... ts) { return (ts + ... + 0); }
template <class... Ts> constexpr bool all(Ts... ts) { return (... && ts); }
template <class F, class... Ts> void each(F f, Ts&&... ts) { (f(static_cast<Ts&&>(ts)), ...); }
template <class... Ts, int... Is> void two(List<Ts...>, int (&...a)[Is]) {}
template <class... Bs> struct Mix : Bs... { using Bs::operator()...; };
static_assert(sum(1, 2, 3) == 6 && all(true, true) && List<int, char>::n == 2);
