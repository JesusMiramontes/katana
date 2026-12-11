package katana.arrayshashing;

/**
 * pair-sums-to-target
 *
 * Given an array of integers and a target value, return the indices of two
 * elements that add up to the target. Tries every pair of subsets of the
 * array and checks, once all elements have been decided in or out, whether
 * the two chosen values sum to the target.
 */
public class PairSumsToTarget
{

    private int[] result;

    public int[] solve(int[] nums, int target) {
        result = null;
        boolean[] used = new boolean[nums.length];
        search(nums, target, 0, used);
        return result;
    }

    private void search(int[] nums, int target, int p, boolean[] used) {
        if (result != null) {
            return;
        }
        if (p == nums.length) {
            checkLeaf(nums, target, used);
            return;
        }
        used[p] = true;
        search(nums, target, p + 1, used);
        used[p] = false;
        search(nums, target, p + 1, used);
    }

    private void checkLeaf(int[] nums, int target, boolean[] used) {
        int first = -1;
        int second = -1;
        int sum = 0;
        int count = 0;
        for (int i = 0; i < used.length; i++) {
            if (used[i]) {
                count++;
                sum += nums[i];
                if (first == -1) {
                    first = i;
                } else {
                    second = i;
                }
            }
        }
        if (count == 2 && sum == target) {
            result = new int[] { first, second };
        }
    }
}
