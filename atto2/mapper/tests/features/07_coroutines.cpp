#include <coroutine>
struct Gen {
  struct promise_type { int cur = 0; Gen get_return_object() { return {std::coroutine_handle<promise_type>::from_promise(*this)}; }
    std::suspend_always initial_suspend() { return {}; } std::suspend_always final_suspend() noexcept { return {}; }
    std::suspend_always yield_value(int v) { cur = v; return {}; } void return_void() {} void unhandled_exception() {} };
  std::coroutine_handle<promise_type> h;
};
Gen count(int n) {
  for (int i = 0; i < n; ++i) co_yield i;
  co_await std::suspend_never{};
  co_return;
}
