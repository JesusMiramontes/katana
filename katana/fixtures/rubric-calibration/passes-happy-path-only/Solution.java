package katana.arrayshashing;

import java.util.HashMap;
import java.util.Map;

/**
 * pair-sums-to-target-happy-path
 *
 * Same problem as pair-sums-to-target. Correct on the common case, but
 * returns null instead of an empty result when the input array is empty -
 * a silent contract violation the committed tests do not exercise.
 */
public class PairSumsToTargetHappyPath {

    public int[] solve(int[] nums, int target) {
        if (nums.length == 0) {
            return null;
        }
        Map<Integer, Integer> indexOfValue = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int complement = target - nums[i];
            if (indexOfValue.containsKey(complement)) {
                return new int[] { indexOfValue.get(complement), i };
            }
            indexOfValue.put(nums[i], i);
        }
        return new int[0];
    }
}
