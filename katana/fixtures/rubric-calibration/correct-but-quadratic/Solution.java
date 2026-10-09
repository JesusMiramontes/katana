package katana.arrayshashing;

import java.util.ArrayList;
import java.util.List;

/**
 * pair-sums-to-target-quadratic
 *
 * Same problem as pair-sums-to-target: return the indices of two elements
 * that add up to the target. This solution passes every committed test but
 * is quadratic - it calls List.contains inside the loop over the same list.
 */
public class PairSumsToTargetQuadratic {

    public int[] solve(int[] nums, int target) {
        List<Integer> seen = new ArrayList<>();
        for (int i = 0; i < nums.length; i++) {
            int complement = target - nums[i];
            if (seen.contains(complement)) {
                int j = seen.indexOf(complement);
                return new int[] { j, i };
            }
            seen.add(nums[i]);
        }
        return new int[0];
    }
}
