#include <cstdio>
struct node { int v; }; int cost(node* p) { return p->v; }
int one(node* p) { int a = p ? cost(p) : 0; return a; }                        // wire $q cost(p) ; let int a = p ? $q : 0
int two(node* p) { auto q = cost(p); int a = p ? q : 0; if (p) a += q; return a; } // second reader connected
int main() { std::printf("one %d\n", one(nullptr)); std::fflush(stdout); std::printf("two %d\n", two(nullptr)); }
