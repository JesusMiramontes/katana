# Java Operation Costs

`GRADE-06`'s collections-focused cost reference (D-10 sets the scope boundary deliberately narrow,
to collections operations only).
Read with the `Read` tool at `S7_VERIFY` and passed to `katana-code-reviewer` as a path, verified
against the live Javadoc for Java 25, the project's `java_target`. This file exists to stop
fabricated Big-O — an operation that looks O(1) but is actually linear is PITFALLS' worst-case
failure mode for this grader — so every row below either quotes the Javadoc verbatim or carries
the literal marker `not a Javadoc claim`, and no row is ever a remembered paraphrase.

## What is?

The committed cost table for the collections operations this grader has to check a Big-O claim
against, so a dominating operation can be verified rather than recalled.

## Info

### The table

| operation | cost | provenance |
|---|---|---|
| `HashMap.get` / `put`, `HashSet.add` / `contains` | O(1) expected | "This implementation provides constant-time performance for the basic operations (get and put)" (`HashMap`); "This class offers constant time performance for the basic operations (add, remove, contains and size)" (`HashSet`) |
| Iterating a `HashMap`/`HashSet` | O(capacity + size), **not** O(size) | "Iteration over collection views requires time proportional to the \"capacity\" ... plus its size" (`HashMap`); "time proportional to the sum of the HashSet instance's size ... plus the \"capacity\" of the backing HashMap instance" (`HashSet`) |
| `ArrayList.get` / `set` / `size` / `isEmpty` / `getFirst` / `getLast` / `removeLast` | O(1) | "The size, isEmpty, get, set, getFirst, getLast, removeLast, iterator, listIterator, and reversed operations run in constant time" |
| `ArrayList.add` / `addLast` | amortized O(1) | "The add, and addLast operations runs in amortized constant time, that is, adding n elements requires O(n) time" |
| `ArrayList.contains` / `indexOf` / `remove(int)` / `add(int, e)` | **O(n)** | "All of the other operations run in linear time (roughly speaking)" |
| `TreeMap`/`TreeSet` `containsKey` / `get` / `put` / `remove` | O(log n) guaranteed | "This implementation provides guaranteed log(n) time cost for the containsKey, get, put and remove operations" |
| `ArrayDeque` push / pop / offer / poll | amortized O(1) | "Most ArrayDeque operations run in amortized constant time" |
| `Arrays.sort(Object[])` | O(n log n), stable | "This sort is guaranteed to be stable: equal elements will not be reordered" and "a stable, adaptive, iterative mergesort ... offering the performance of a traditional mergesort" |
| `Arrays.sort(int[])` and other primitives | O(n log n) (Javadoc's own claim, on all data sets), not stable | "The sorting algorithm is a Dual-Pivot Quicksort ... This algorithm offers O(n log(n)) performance on all data sets" — correction: the draft cost's "no guaranteed worst case" hedge does not survive the fetch; the Javadoc states O(n log n) as its own performance claim, not a soft typical case |
| `String` `+=` inside a loop | O(n^2) total | not a Javadoc claim — each concatenation allocates a new String and copies the whole prefix; use `StringBuilder` for O(n) |
| `String.substring` | not sized by the Javadoc | not a Javadoc claim — the method description states the returned substring, not a time cost; do not assert O(k) or O(n) from memory |
| `List.contains` inside a loop over the same list | O(n^2) | not a Javadoc claim — this is `ArrayList.contains`'s own O(n) run n times, a composite rather than a single cited method |

### The four traps

The four mechanisms PITFALLS names as producing accidentally quadratic DSA code:

- `contains`/`indexOf` called inside a loop over the same list — each call is O(n), so the loop is O(n^2).
- `remove(int)` called inside a loop — each removal shifts the tail, O(n) per call.
- string `+=` inside a loop — each append copies the whole prefix built so far.
- `substring` inside a loop — repeated copying with no size guarantee from the Javadoc to lean on.

## Key takeaways

- A `contains` call inside a loop over the same collection is the single most common
  accidentally-quadratic DSA solution.
- Name the operation and its line before naming the class — a class with no operation behind it
  is a guess, not a derivation.
- `HashMap`/`HashSet` iteration is O(capacity + size), not O(size) — an oversized initial capacity
  silently costs iteration performance.
- `TreeMap`/`TreeSet` trade `HashMap`'s expected O(1) for a guaranteed O(log n) — guaranteed beats
  expected when adversarial input is a real concern.
- A row with no Javadoc sentence behind it is marked `not a Javadoc claim`, never filled in from
  memory — a fabricated row in this file is worse than a missing one.
- `Arrays.sort(int[])`'s dual-pivot quicksort is not stable; `Arrays.sort(Object[])`'s mergesort is.

## TL;DR

Twelve collections-focused operations, each cost either quoting the Java 25 Javadoc verbatim or
marked `not a Javadoc claim` — the committed anti-fabrication reference `S7_VERIFY` and
`katana-code-reviewer` both check a Big-O claim against, instead of trusting recall.

## ELI5

It's a cheat sheet of "how long does this actually take" for the Java tools used most in DSA
problems, and every line on it is either a direct quote from the official Java manual or an
honest "the manual doesn't say" — never a guess dressed up as a fact.
