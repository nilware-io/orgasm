struct P { int a; float b; };
int f() {
  P p{1, 2.f};
  auto [x, y] = p;
  auto& [rx, ry] = p;
  int a3[3] = {1, 2, 3};
  const auto& [q, r, s] = a3;
  P ps[2]{};
  for (auto [m, n] : ps) { x += m; }
  if (auto [u, v] = p; u) x += u;
  return x + rx + q;
}
