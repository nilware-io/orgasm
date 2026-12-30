#include <cstdio>
int main() { int x = 1;            // let int x = 1 ; wire $w x * 2 ; block ; let int x = 5 ; do print($w)
  { int x = 5; std::printf("spliced %d, at the wire %d\n", x * 2, 1 * 2); (void)x; } }
