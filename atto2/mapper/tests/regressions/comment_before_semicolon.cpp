// A comment before the ';' of a statement under a head without braces.
void g(int);
void one(int a) {
  if (a) a++ /*C*/ ;
  if (a) a++ // C
    ;
  if (a) a++
    /*C*/
    ;
  if (a) return /*C*/ ;
  for (; a < 3;) a++ /*C*/ ;
  while (a) a-- /*C*/ ; // D
  switch (a) case 1: a++ /*C*/ ;
  switch (a) { case 1: a++ /*C*/ ; }
  if (a) { } else a++ /*C*/ ;
  if (a) { } else if (a > 1) a++ /*C*/ ;

  if (a) for (;;) if (a) a++ /*C*/ ; /*D*/

  g(a);
}
void with_else(int a) {
  if (a) a++ /*C*/ ; else a--;
  if (a) a++ // C
    ; else a--;
  if (a) a++
    /*C*/
    ; else a--;
  if (a) a++

    /*C*/ /*D*/ ; /*E*/ else /*F*/ if (a > 1) a--
    /*G*/ ; /*H*/
    else { g(a); }
  if (a) a++ // C
    ; // D
    else a--;
  if (a) if (a > 1) a++ /*C*/ ; else a-- /*D*/ ; else g(a) /*E*/ ;
  if (a) do a++ /*C*/ ; while (a < 9) /*D*/ ; else do if (a) a-- /*E*/ ; while (a) /*F*/ ;
}
void declarations(int a) {
  if (a) int b = 1 /*C*/ ;
  if (a) struct S { int x; } /*C*/ s /*D*/ ;
  if (a) auto f = [&] { a++; a++; } /*C*/ ;
  if (a) lab: a++ /*C*/ ;
  if (a) try { g(a); } catch (...) { } /*C*/
}
#define EACH(i, n) for (int i = 0; i < n; i++)
void macros(int a) {
  EACH(i, a) g(i) /*C*/ ;
  EACH(i, a) if (i) g(i) /*C*/ ;
}
