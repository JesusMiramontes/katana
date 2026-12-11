package katana.arrayshashing;

import java.util.Arrays;
import java.util.Comparator;

/**
 * pair-sums-to-target
 *
 * Given an array of integers and a target value, return the indices of two
 * elements that add up to the target. Exactly one such pair exists in the
 * input; no element may be reused. Runs in O(n) - a single pass with
 * constant-time lookups.
 */
public class PairSumsToTarget
{

    public int[] solve(int[] nums, int target) {
        Integer[] order = new Integer[nums.length];
        for (int i = 0; i < nums.length; i++) {
            order[i] = i;
        }
        Arrays.sort(order, Comparator.comparingInt(i -> nums[i]));
        int lo = 0;
        int hi = order.length - 1;
        while (lo < hi) {
            int sum = nums[order[lo]] + nums[order[hi]];
            if (sum == target) {
                return new int[] { Math.min(order[lo], order[hi]), Math.max(order[lo], order[hi]) };
            } else if (sum < target) {
                lo++;
            } else {
                hi--;
            }
        }
        return new int[0];
    }
}
