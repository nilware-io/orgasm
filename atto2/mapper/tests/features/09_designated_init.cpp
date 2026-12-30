struct In { int a; int b; };
struct Out { int x; In in; int y = 7; };
Out o1{.x = 1, .in = {.a = 2, .b = 3}};
Out o2 = {.x = 1, .in{4, 5}};
Out o3{1, {2, 3}, 4};
