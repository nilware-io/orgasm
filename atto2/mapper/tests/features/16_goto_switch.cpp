int f(int n) {
  int r = 0;
again:
  switch (int k = n; k) {
    case 0: r += 1;
    case 1: case 2: r += 2; [[fallthrough]];
    case 3 ... 5: r += 3; break;
    default: { if (n > 9) { n--; goto again; } }
  }
  do { r--; if (r == 7) continue; } while (r > 8);
  for (;;) { break; }
  return r;
}
