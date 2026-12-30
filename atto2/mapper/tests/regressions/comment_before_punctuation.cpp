int g(int);
int f(int x) // the head comment
{
  int y = g(x) // why
    ;
  if (x > 0 // positive
     ) { return y; }
  return 0;
}
