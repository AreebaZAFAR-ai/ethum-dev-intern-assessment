import itertools
import os
import shutil
import tempfile
import unittest
from datetime import date

from pipeline import (
    is_valid_email,
    merge,
    normalize_email,
    normalize_name,
    parse_date,
    run_pipeline,
    validate_row,
)

HERE = os.path.dirname(os.path.abspath(__file__))

EXPECTED_CLEAN = (
    "full_name,email,domain,company,updated_at\n"
    "John Smith,john.smith@acme.com,acme.com,Acme Inc,2026-11-20\n"
    "Ali Raza,ali.raza@initech.co,initech.co,Initech LLC,2026-12-01\n"
    "Maria Lopez,maria@umbrella.org,umbrella.org,Umbrella Corp,2026-11-05\n"
)

EXPECTED_REJECTED = (
    "id,reason\n"
    "2,invalid_email\n"
    "7,invalid_email\n"
    "9,invalid_date\n"
    "10,missing_email\n"
)


def make_row(full_name="Amy Lee", email="amy@example.com", company="Co", updated_at="2026-01-15"):
    """A row as csv.DictReader would produce it; override one field per test."""
    return {"id": "1", "full_name": full_name, "email": email,
            "company": company, "updated_at": updated_at}


def make_record(full_name, company, updated_at, position):
    """A validated record for the same email, for merge tests."""
    return {"full_name": full_name, "email": "a@x.com", "domain": "x.com",
            "company": company, "updated_at": updated_at, "position": position}


class TestNormalization(unittest.TestCase):

    def test_name_is_trimmed_and_title_cased(self):
        self.assertEqual(normalize_name(" john SMITH "), "John Smith")

    def test_name_inner_spaces_are_collapsed_and_empty_stays_empty(self):
        self.assertEqual(normalize_name("ali   raza"), "Ali Raza")
        self.assertEqual(normalize_name("   "), "")

    def test_email_is_trimmed_and_lowercased(self):
        self.assertEqual(normalize_email(" John.Smith@Acme.com "), "john.smith@acme.com")

    def test_domain_is_the_part_after_the_at(self):
        record, reason = validate_row(make_row(email="Ali.Raza@Initech.co"))
        self.assertIsNone(reason)
        self.assertEqual(record["domain"], "initech.co")


class TestValidation(unittest.TestCase):

    def test_missing_email_is_rejected(self):
        self.assertEqual(validate_row(make_row(email="  ")), (None, "missing_email"))

    def test_double_at_email_is_invalid(self):
        self.assertFalse(is_valid_email("sara@@globex.io"))

    def test_email_without_dot_in_domain_is_invalid(self):
        self.assertFalse(is_valid_email("tom.hardy@gmail"))

    def test_text_date_is_invalid(self):
        self.assertIsNone(parse_date("not-a-date"))

    def test_impossible_calendar_date_is_invalid(self):
        self.assertIsNone(parse_date("2026-02-30"))

    def test_date_must_be_exactly_yyyy_mm_dd(self):
        self.assertIsNone(parse_date("2026-1-5"))
        self.assertEqual(parse_date("2026-01-05"), date(2026, 1, 5))

    def test_email_is_checked_before_date(self):
        # Both email and date are bad: the first check in the order wins.
        row = make_row(email="bad@@x.com", updated_at="nope")
        self.assertEqual(validate_row(row), (None, "invalid_email"))

    def test_valid_row_passes_and_is_normalized(self):
        record, reason = validate_row(make_row(full_name=" amy LEE ", email=" Amy@Example.com "))
        self.assertIsNone(reason)
        self.assertEqual(record, {
            "full_name": "Amy Lee",
            "email": "amy@example.com",
            "domain": "example.com",
            "company": "Co",
            "updated_at": date(2026, 1, 15),
        })


class TestMerge(unittest.TestCase):

    def test_newer_row_wins_field_by_field(self):
        older = make_record("Old Name", "Old Co", date(2026, 1, 1), position=1)
        newer = make_record("New Name", "New Co", date(2026, 2, 1), position=2)
        merged = merge(older, newer)
        self.assertEqual((merged["full_name"], merged["company"], merged["updated_at"]),
                         ("New Name", "New Co", date(2026, 2, 1)))

    def test_empty_field_in_newer_row_is_filled_from_older(self):
        older = make_record("John Smith", "Acme Inc", date(2026, 11, 1), position=1)
        newer = make_record("John Smith", "", date(2026, 11, 20), position=3)
        self.assertEqual(merge(older, newer)["company"], "Acme Inc")

    def test_result_is_the_same_in_reverse_order(self):
        # Like rows 5 and 6: the newer row comes first in the file.
        newer = make_record("", "Umbrella Corp", date(2026, 11, 5), position=5)
        older = make_record("Maria Lopez", "", date(2026, 10, 1), position=6)
        self.assertEqual(merge(older, newer), merge(newer, older))
        self.assertEqual(merge(older, newer)["full_name"], "Maria Lopez")
        self.assertEqual(merge(older, newer)["company"], "Umbrella Corp")

    def test_equal_dates_later_row_in_file_wins(self):
        first = make_record("First", "A", date(2026, 1, 1), position=1)
        second = make_record("Second", "B", date(2026, 1, 1), position=2)
        self.assertEqual(merge(second, first)["full_name"], "Second")


def merge_in_order(records):
    """Merge records one at a time, the way run_pipeline meets them in a file."""
    result = records[0]
    for record in records[1:]:
        result = merge(result, record)
    return result


class TestMergeThreeOrMore(unittest.TestCase):
    """Regression tests: each field must come from the most recent row that has it."""

    def setUp(self):
        # Positions follow the dates here, so file order never decides a winner.
        self.jan = make_record("Name A", "Old Company", date(2026, 1, 1), position=1)
        self.feb = make_record("", "New Company", date(2026, 2, 1), position=2)
        self.mar = make_record("Name B", "", date(2026, 3, 1), position=3)

    def assert_name_b_new_company(self, merged):
        self.assertEqual(
            (merged["full_name"], merged["company"], merged["updated_at"]),
            ("Name B", "New Company", date(2026, 3, 1)),
        )

    def test_three_duplicates_in_jan_mar_feb_order(self):
        # The original bug: after Jan + Mar, "Old Company" sat inside a record
        # dated March and wrongly beat February's "New Company".
        self.assert_name_b_new_company(merge_in_order([self.jan, self.mar, self.feb]))

    def test_three_duplicates_in_jan_feb_mar_order(self):
        self.assert_name_b_new_company(merge_in_order([self.jan, self.feb, self.mar]))

    def test_three_duplicates_give_same_result_in_every_order(self):
        rows = [self.jan, self.feb, self.mar]
        expected = merge_in_order(rows)
        for order in itertools.permutations(rows):
            self.assertEqual(merge_in_order(list(order)), expected)

    def test_four_duplicates_with_different_missing_fields(self):
        # Newest row (Apr) has no name and no company: name falls back to Mar,
        # company to Feb (Mar has none), never to the oldest values in Jan.
        apr = make_record("", "", date(2026, 4, 1), position=4)
        merged = merge_in_order([apr, self.jan, self.mar, self.feb])
        self.assertEqual(
            (merged["full_name"], merged["company"], merged["updated_at"]),
            ("Name B", "New Company", date(2026, 4, 1)),
        )

    def test_equal_dates_later_row_wins_each_field(self):
        first = make_record("First", "First Co", date(2026, 1, 1), position=1)
        second = make_record("Second", "", date(2026, 1, 1), position=2)
        third = make_record("", "Third Co", date(2026, 1, 1), position=3)
        merged = merge_in_order([third, first, second])
        self.assertEqual((merged["full_name"], merged["company"]), ("Second", "Third Co"))


class TestPipelineFiles(unittest.TestCase):

    def setUp(self):
        self.folder = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.folder)

    def read_output(self, name):
        with open(os.path.join(self.folder, name), encoding="utf-8") as f:
            return f.read()

    def test_given_contacts_csv_produces_expected_output(self):
        input_path = os.path.join(self.folder, "contacts.csv")
        shutil.copy(os.path.join(HERE, "contacts.csv"), input_path)

        run_pipeline(input_path)

        self.assertEqual(self.read_output("clean.csv"), EXPECTED_CLEAN)
        self.assertEqual(self.read_output("rejected.csv"), EXPECTED_REJECTED)

    def test_three_duplicates_in_a_file_merge_per_field(self):
        # The same Jan / Mar / Feb case, end to end through the CSV reader.
        input_path = os.path.join(self.folder, "input.csv")
        with open(input_path, "w", encoding="utf-8", newline="") as f:
            f.write(
                "id,full_name,email,company,updated_at\n"
                "1,name a,dup@x.com,Old Company,2026-01-01\n"
                "2,name b,DUP@x.com,,2026-03-01\n"
                "3,,dup@x.com ,New Company,2026-02-01\n"
            )

        run_pipeline(input_path)

        self.assertEqual(self.read_output("clean.csv"),
                         "full_name,email,domain,company,updated_at\n"
                         "Name B,dup@x.com,x.com,New Company,2026-03-01\n")
        self.assertEqual(self.read_output("rejected.csv"), "id,reason\n")

    def test_malformed_rows_are_rejected_and_processing_continues(self):
        input_path = os.path.join(self.folder, "input.csv")
        with open(input_path, "w", encoding="utf-8", newline="") as f:
            f.write(
                "id,full_name,email,company,updated_at\n"
                "1,Too Few,few@x.com\n"                          # date missing -> invalid_date
                "2,Too Many,many@x.com,Co,2026-01-01,extra\n"    # all checks pass -> invalid_date
                "3,Too Many,bad-email,Co,2026-01-01,extra\n"     # first failing check -> invalid_email
                "4,Good Row,good@x.com,Co,2026-01-01\n"          # still processed
            )

        run_pipeline(input_path)

        self.assertEqual(self.read_output("rejected.csv"),
                         "id,reason\n1,invalid_date\n2,invalid_date\n3,invalid_email\n")
        self.assertEqual(self.read_output("clean.csv"),
                         "full_name,email,domain,company,updated_at\n"
                         "Good Row,good@x.com,x.com,Co,2026-01-01\n")


if __name__ == "__main__":
    unittest.main()
