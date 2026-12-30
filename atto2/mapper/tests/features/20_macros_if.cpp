#define SQ(x) ((x) * (x))
#define WIDTH 640
#define DECL(n) int var_##n = WIDTH; const char* name_##n = #n;
#include "20_inc.h"
DECL(foo)
int a = SQ(3 + 1);
#if WIDTH > 1000
int big = 1;
#else
int small = 1;
#endif
#ifdef NEVER
this is not even C++
#endif
#pragma once_is_unknown
int line = __LINE__;
