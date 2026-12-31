// Type functions backwards, on ordinary C++20 templates. /*?*/ marks what is erased.
#include <array>
#include <cstddef>
#include <memory>
#include <type_traits>
#include <vector>

template <class... T> struct list {};

template <class L, class... Done> struct rev_;
template <class... Done> struct rev_<list<>, Done...> { using type = list<Done...>; };
template <class H, class... T, class... Done> struct rev_<list<H, T...>, Done...> { using type = typename rev_<list<T...>, H, Done...>::type; };
template <class L> using rev = typename rev_<L>::type;

// the same function without an accumulator
template <class L> struct turn_;
template <> struct turn_<list<>> { using type = list<>; };
template <class L, class R> struct pushed_;
template <class H, class... T> struct pushed_<H, list<T...>> { using type = list<H, T...>; };
template <class L, class X> struct snoc_;
template <class X> struct snoc_<list<>, X> { using type = list<X>; };
template <class H, class... T, class X> struct snoc_<list<H, T...>, X> { using type = typename pushed_<H, typename snoc_<list<T...>, X>::type>::type; };
template <class H, class... T> struct turn_<list<H, T...>> { using type = typename snoc_<typename turn_<list<T...>>::type, H>::type; };

template <class L> struct len_;
template <> struct len_<list<>> { static constexpr std::size_t value = 0; };
template <class H, class... T> struct len_<list<H, T...>> { static constexpr std::size_t value = 1 + len_<list<T...>>::value; };
template <class L> struct count_;
template <class... T> struct count_<list<T...>> { static constexpr std::size_t value = sizeof...(T); };
template <class L> struct signed_len_;
template <> struct signed_len_<list<>> { static constexpr int value = 0; };
template <class H, class... T> struct signed_len_<list<H, T...>> { static constexpr int value = 1 + signed_len_<list<T...>>::value; };

// struct of arrays from a list of members, and back
template <class L> struct soa_;
template <class... T> struct soa_<list<T...>> { using type = list<std::vector<T>...>; };
template <class L> using soa = typename soa_<L>::type;
template <class L> struct aos_;
template <class... T> struct aos_<list<std::vector<T>...>> { using type = list<T...>; };
template <class L> using aos = typename aos_<L>::type;

template <class L> struct floats_;
template <> struct floats_<list<>> { using type = list<>; };
template <class L, class H> struct push_;
template <class... T, class H> struct push_<list<T...>, H> { using type = list<H, T...>; };
template <class H, class... T> struct floats_<list<H, T...>> {
    using rest = typename floats_<list<T...>>::type;
    using type = std::conditional_t<std::is_floating_point_v<H>, typename push_<rest, H>::type, rest>;
};
template <class T> struct strip_ { using type = T; };
template <class U> struct strip_<U*> { using type = typename strip_<U>::type; };
template <class U, class D> struct strip_<std::unique_ptr<U, D>> { using type = typename strip_<U>::type; };
template <class T> struct element_;
template <class T> struct element_<std::vector<T>> { using type = T; };

template <class A, class B> struct particles { A a; B b; };
template <class T, int N> struct ring {};
template <class T, int N> ring<T, N + 1> grow(ring<T, N>);
template <class T> struct tag {};

void rev_forwards() { tag</*?*/list<float, char, int>> x = tag<rev<list<int, char, float>>>(); }
void rev_backwards() { tag<rev</*?*/list<float, char, int>>> x = tag<list<int, char, float>>(); }
void turn_backwards() { tag<typename turn_</*?*/list<float, char, int>>::type> x = tag<list<int, char, float>>(); }
void turn_middle_open() { tag<typename turn_<list</*?*/float, char, /*?*/int>>::type> x = tag<list<int, char, float>>(); }
void soa_backwards() { tag<soa</*?*/list<float, int>>> x = tag<list<std::vector<float>, std::vector<int>>>(); }
void aos_backwards() { tag<aos</*?*/list<std::vector<float>, std::vector<int>>>> x = tag<list<float, int>>(); }
void rev_soa_backwards() { tag<rev<soa</*?*/list<int, float>>>> x = tag<list<std::vector<float>, std::vector<int>>>(); }
void len_is_3() { std::array<int, len_</*?*/list<int, char, float>>::value> x = std::array<int, 3>(); }
void count_is_3() { std::array<int, count_</*?*/list<int, char, float>>::value> x = std::array<int, 3>(); }
void signed_len_is_3() { std::array<int, signed_len_</*?*/list<int, char, float>>::value> x = std::array<int, 3>(); }
void n_plus_1_is_5(ring<float, 5>& big) { big = grow</*?*/float, /*?*/4>({}); }
void strip_is_int() { tag<typename strip_</*?*/int*>::type> x = tag<int>(); }
void element_is_float() { tag<typename element_</*?*/std::vector<float>>::type> x = tag<float>(); }
void floats_backwards() { tag<typename floats_</*?*/list<int, float>>::type> x = tag<list<float>>(); }
void enable_if_backwards() { tag<std::enable_if_t<true, /*?*/float>> x = tag<float>(); }
void unique_backwards() { std::unique_ptr<list<int>> x = std::make_unique</*?*/list<int>>(); }
void two_calls() { particles<soa</*?*/list<int>>, rev<list<int, char>>> x = particles<list<std::vector<int>>, list<char, int>>(); }
