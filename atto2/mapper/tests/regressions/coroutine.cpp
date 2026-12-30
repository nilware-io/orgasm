#include <coroutine>
struct gen { struct promise_type { int v; gen get_return_object(){return {};} std::suspend_always initial_suspend(){return {};} std::suspend_always final_suspend() noexcept{return {};} std::suspend_always yield_value(int x){v=x;return {};} void return_void(){} void unhandled_exception(){} }; };
gen count(int n) {
  for (int i = 0; i < n; ++i) {
    if (i & 1) continue;
    co_yield i;
  }
}
