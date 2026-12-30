#include <memory>
#include <cstdio>
struct node { int v; };
#ifdef MOVE
int sink(std::unique_ptr<int> p) { return *p; } 
int main() { auto n = std::make_unique<int>(1); std::printf("%d", *n); return sink(n); }
#else
int one(node* p) { return p ? p->v : 0; }                           // wire $q p->v
int two(node* p) { auto& q = p->v; int a = p ? q : 0; if (p) a += q; return a; } // second reader connected
int main() { std::printf("one %d\n", one(nullptr)); std::fflush(stdout); std::printf("two %d\n", two(nullptr)); }
#endif
