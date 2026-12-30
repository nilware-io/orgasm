#include <cstdio>
int pos = 0; const int data[] = {10, 3}; int next() { return data[pos++]; }
int sub(int a, int b) { return a - b; }
int main() {
  std::printf("wire, spliced: %d\n", sub(next(), next()));       // wire $a next() / wire $b next() / do sub($a, $b)
  pos = 0; auto a = next(); auto b = next(); std::printf("lines in order: %d\n", sub(a, b)); }
