int $ = 1, $$ = 2, a$b = 3; // $c
const char* s = "$d {...}"; int f(int $x) { auto l = [&] { $ = 1; $$ = 2; }; l(); return $x + $; }
#define $M(x) x
int x$ = $M(1);
