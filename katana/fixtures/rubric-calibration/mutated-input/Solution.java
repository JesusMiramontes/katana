package katana.arrayshashing;

import java.util.HashMap;
import java.util.Map;

/**
 * pair-sums-to-target
 *
 * Given an array of integers and a target value, return the indices of two
 * elements that add up to the target. Exactly one such pair exists in the
 * input; no element may be reused.
 */
public class PairSumsToTarget
{

    public int[] solve(int[] nums, int target) {
        Map<Integer, Integer> indexOfValue = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int complement = target - nums[i];
            if (indexOfValue.containsKey(complement)) {
                int j = indexOfValue.get(complement);
                // mark both slots consumed so neither index can be reused
                nums[j] = Integer.MIN_VALUE;
                nums[i] = Integer.MIN_VALUE;
                return new int[] { j, i };
            }
            indexOfValue.put(nums[i], i);
        }
        return new int[0];
    }
}
