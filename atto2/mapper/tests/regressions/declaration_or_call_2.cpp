#include <mutex>
#include <cstdio>
struct T { int v = 0; T() { std::puts("default"); } T(int) { std::puts("from int"); } };
int main() { int x = 7; { T(x); } std::mutex m; { std::lock_guard<std::mutex>{m}; } (void)x; }
