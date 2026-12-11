package katana.arrayshashing;

import java.util.HashMap;
import java.util.Map;

/**
 * pair-sums-to-target
 *
 * Given an array of integers and a target value, return the indices of two
 * elements that add up to the target. Exactly one such pair exists in the
 * input; no element may be reused. Either index of the returned pair may be
 * the last index of the array.
 */
public class PairSumsToTarget
{

    public int[] solve(int[] nums, int target) {
        Map<Integer, Integer> indexOfValue = new HashMap<>();
        for (int i = 0; i < nums.length - 1; i++) {
            int complement = target - nums[i];
            if (indexOfValue.containsKey(complement)) {
                return new int[] { indexOfValue.get(complement), i };
            }
            indexOfValue.put(nums[i], i);
        }
        return new int[0];
    }
}
