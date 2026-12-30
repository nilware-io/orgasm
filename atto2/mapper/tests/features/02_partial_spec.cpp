template <class T, class U> struct Is { static constexpr int v = 0; };
template <class T> struct Is<T, T> { static constexpr int v = 1; };
template <class T> struct Is<T*, T> { static constexpr int v = 2; };
template <> struct Is<int, char> { static constexpr int v = 3; };
template <class T> constexpr int rank_v = 0;
template <class T, int N> constexpr int rank_v<T[N]> = 1 + rank_v<T>;
static_assert(Is<int, int>::v == 1 && Is<int*, int>::v == 2 && Is<int, char>::v == 3 && rank_v<int[2][3]> == 2);
