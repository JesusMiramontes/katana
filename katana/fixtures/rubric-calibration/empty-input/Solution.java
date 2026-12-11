package katana.arrayshashing;

import java.util.HashMap;
import java.util.Map;

/**
 * pair-sums-to-target
 *
 * Given an array of integers and a target value, return the indices of two
 * elements that add up to the target. No element may be reused.
 */
public class PairSumsToTarget
{

    public int[] solve(int[] nums, int target) {
        Map<Integer, Integer> indexOfValue = new HashMap<>();
        indexOfValue.put(nums[0], 0);
        for (int i = 1; i < nums.length; i++) {
            int complement = target - nums[i];
            if (indexOfValue.containsKey(complement)) {
                return new int[] { indexOfValue.get(complement), i };
            }
            if (nums[i] == complement) {
                return new int[] { i, i };
            }
            indexOfValue.put(nums[i], i);
        }
        return null;
    }
}
