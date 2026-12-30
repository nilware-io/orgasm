// Braces of a type from macros: the type is closed, and counted as such.
#define BEGIN {
#define END }
#define WHOLE(n) struct n { int a; }
struct M BEGIN int a; END;
enum N BEGIN x, y END;
WHOLE(P);
WHOLE(Q) q;
