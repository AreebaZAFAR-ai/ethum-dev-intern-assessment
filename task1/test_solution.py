import string
import time
import unittest

from solution import solution


class TestSpecExamples(unittest.TestCase):
    """The seven examples given in the task description."""

    def test_peru(self):
        self.assertEqual(solution(["P>E", "E>R", "R>U"]), "PERU")

    def test_spain_rules_out_of_order(self):
        self.assertEqual(solution(["I>N", "A>I", "P>A", "S>P"]), "SPAIN")

    def test_hungary_rules_out_of_order(self):
        rules = ["U>N", "G>A", "R>Y", "H>U", "N>G", "A>R"]
        self.assertEqual(solution(rules), "HUNGARY")

    def test_two_letter_cycle_is_impossible(self):
        self.assertEqual(solution(["A>B", "B>A"]), "IMPOSSIBLE")

    def test_two_successors_is_impossible(self):
        self.assertEqual(solution(["A>B", "A>C"]), "IMPOSSIBLE")

    def test_two_separate_words_is_impossible(self):
        self.assertEqual(solution(["A>B", "C>D"]), "IMPOSSIBLE")

    def test_duplicate_rules_are_allowed(self):
        self.assertEqual(solution(["A>B", "A>B"]), "AB")


class TestEdgeCases(unittest.TestCase):

    def test_two_predecessors_is_impossible(self):
        self.assertEqual(solution(["A>C", "B>C"]), "IMPOSSIBLE")

    def test_self_loop_is_impossible(self):
        self.assertEqual(solution(["A>A"]), "IMPOSSIBLE")

    def test_chain_plus_separate_cycle_is_impossible(self):
        self.assertEqual(solution(["A>B", "C>D", "D>C"]), "IMPOSSIBLE")

    def test_single_rule(self):
        self.assertEqual(solution(["X>Y"]), "XY")

    def test_empty_rules_is_impossible(self):
        self.assertEqual(solution([]), "IMPOSSIBLE")

    def test_shuffled_rules_with_duplicates(self):
        rules = ["R>U", "P>E", "E>R", "R>U", "P>E", "E>R", "R>U"]
        self.assertEqual(solution(rules), "PERU")

    def test_all_26_letters_in_reverse_order(self):
        alphabet = string.ascii_uppercase
        # Rules "Y>Z", "X>Y", ..., "A>B": the chain is given back to front.
        rules = [f"{alphabet[i]}>{alphabet[i + 1]}" for i in range(25)][::-1]
        self.assertEqual(solution(rules), alphabet)

    def test_10000_rules_finish_quickly(self):
        alphabet = string.ascii_uppercase
        chain = [f"{alphabet[i]}>{alphabet[i + 1]}" for i in range(25)]
        # Repeat the 25-rule chain until there are exactly 10,000 rules.
        rules = (chain * (10000 // len(chain) + 1))[:10000]
        self.assertEqual(len(rules), 10000)

        start = time.perf_counter()
        result = solution(rules)
        elapsed = time.perf_counter() - start

        self.assertEqual(result, alphabet)
        self.assertLess(elapsed, 0.5)


if __name__ == "__main__":
    unittest.main()
