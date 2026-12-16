# Follow-up catalog

## What is?

The menu `/katana-followup` draws recruiter-style variations from: moderate changes an
interviewer asks right after a correct solution, each worded as a ban, a limit or an
input/output change, never as the technique that solves it.

## Info

### Rules for every variation

- Solvable in about 25 minutes by someone who just solved the original.
- No pattern harder than the original's; keep the original parameter types where possible.
- Worded as what is not allowed or what changed, never as what to use. "Without sorting" is a
  follow-up; "use a counting array" is a hint and must clear the hint gate like any other.
- One new method, named after the constraint (`isAnagramNoSort`, `twoSumOnePass`).
- Two options offered, the user picks; a used id is never reused.

### Bans (a tool the first solution leaned on)

- Without `Arrays.sort` / `Collections.sort` / `.sorted()`.
- Without `HashMap` / `HashSet` (or without any `java.util` collection).
- Without recursion (iterative only), or without an explicit stack.
- Without `String` concatenation in a loop / without `substring`.
- Without modifying the input.

### Limits (resources)

- O(1) extra space (input may or may not be modified: say which).
- A single pass over the input.
- The input arrives as an `Iterator` / stream and can be read once.
- Strictly better time than the first solution, when the first was not optimal.

### Input or output changes

- Return all answers instead of one, or the count instead of the list.
- Return indices instead of values, or values instead of indices.
- The input is already sorted; or values are bounded (state the bound, not the trick).
- Generalise a constant: k instead of 2, any alphabet instead of lowercase letters.

### Mechanical checks

A ban on a call or a type gets a test that reads the solution source, extracts the new method's
body and asserts the banned token is absent. A limit is judged by the blind reviewer from the
variant record, which states the constraint.

## Key takeaways

- A follow-up is a ban, a limit or an input/output change, never a named technique.
- Moderate on purpose: about 25 minutes, no harder pattern than the original.
- One new method per follow-up, in its own class, with its own tests.
- Bans are checked mechanically in the tests; limits are judged by the reviewer.

## TL;DR

Pick two moderate variations from the bans, limits and input/output changes above, word them as
constraints, never as techniques, and let the user choose.

## ELI5

After you solve a puzzle, the teacher says "nice, now do it without the calculator" or "now with
only one sheet of paper". They never say which trick to use; that is your part.
