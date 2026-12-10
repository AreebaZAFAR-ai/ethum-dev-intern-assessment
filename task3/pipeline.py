"""Task 3: clean, validate and deduplicate a contacts CSV.

Usage: python pipeline.py contacts.csv
Writes clean.csv and rejected.csv into the same folder as the input file.
"""
import csv
import os
import re
import sys
from datetime import datetime

CLEAN_FIELDS = ["full_name", "email", "domain", "company", "updated_at"]
REJECTED_FIELDS = ["id", "reason"]

# One "@", something before it, and a dot somewhere after it; no spaces or
# extra "@" anywhere. Rejects "sara@@globex.io" and "tom.hardy@gmail".
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# strptime alone accepts "2026-1-5", so first insist on exactly YYYY-MM-DD.
DATE_SHAPE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_name(name):
    """Trim, collapse inner spaces, Title Case each word. Empty stays empty."""
    words = name.split()  # split() with no argument drops all extra spaces
    return " ".join(word.capitalize() for word in words)


def normalize_email(email):
    """Trim and lowercase."""
    return email.strip().lower()


def is_valid_email(email):
    """Simple structural check, not a full RFC 5322 validator."""
    if email.startswith(".") or email.endswith("."):
        return False
    return EMAIL_PATTERN.match(email) is not None


def parse_date(text):
    """Return a date for a real YYYY-MM-DD calendar date, otherwise None."""
    text = text.strip()
    if not DATE_SHAPE.match(text):
        return None
    try:
        # strptime checks the calendar too, so 2026-02-30 raises ValueError.
        return datetime.strptime(text, "%Y-%m-%d").date()
    except ValueError:
        return None


def validate_row(row):
    """Return (clean_record, None) for a good row or (None, reason) for a bad one.

    row is a dict from csv.DictReader. Checks run in a fixed order and the
    first failure wins: missing_email -> invalid_email -> invalid_date.
    """

    def field(name):
        # A short row has None for its missing columns: treat them as empty.
        value = row.get(name)
        return value.strip() if isinstance(value, str) else ""

    email = normalize_email(field("email"))
    updated_at = parse_date(field("updated_at"))

    if email == "":
        reason = "missing_email"
    elif not is_valid_email(email):
        reason = "invalid_email"
    elif updated_at is None:
        reason = "invalid_date"
    else:
        reason = None

    # DictReader puts extra values under the key None. If a row has too many
    # columns we can't trust which value belongs to which column, so we reject
    # it. Only three reason codes exist, so if every check passed we use
    # invalid_date (documented in the README).
    if row.get(None):
        return None, reason or "invalid_date"

    if reason is not None:
        return None, reason

    record = {
        "full_name": normalize_name(field("full_name")),
        "email": email,
        "domain": email.split("@")[1],  # valid emails have exactly one "@"
        "company": field("company"),
        "updated_at": updated_at,
    }
    return record, None


def source_key(record, name):
    """How recent is this record's value for one field? Bigger is newer.

    The key is (updated_at, position): on equal dates the row that appears
    later in the file counts as newer. A fresh row's fields all share the
    row's own key. A merged record mixes values from different rows, so it
    remembers each field's key in record["sources"].
    """
    own_key = (record["updated_at"], record.get("position", 0))
    return record.get("sources", {}).get(name, own_key)


def merge(older, newer):
    """Merge two records for the same email.

    Each field takes the value from the most recent row where that field is
    not empty. Recency is tracked per field (see source_key), so a value that
    came from an old row keeps its old date even inside a merged record.
    That makes the result the same whatever order the rows arrive in.
    """
    merged = {}
    sources = {}
    for name in ["full_name", "email", "domain", "company"]:
        older_key, newer_key = source_key(older, name), source_key(newer, name)
        # Prefer the more recent value, but never let an empty value win
        # over a non-empty one.
        if newer[name] == "":
            take_newer = False
        elif older[name] == "":
            take_newer = True
        else:
            take_newer = newer_key >= older_key

        if take_newer:
            merged[name], sources[name] = newer[name], newer_key
        else:
            merged[name], sources[name] = older[name], older_key

    # The record as a whole is dated by its most recent row.
    latest_date, latest_position = max(
        (older["updated_at"], older.get("position", 0)),
        (newer["updated_at"], newer.get("position", 0)),
    )
    merged["updated_at"] = latest_date
    merged["position"] = latest_position
    merged["sources"] = sources
    return merged


def run_pipeline(input_path):
    """Read input_path once, write clean.csv and rejected.csv next to it.

    Returns (number of clean rows, number of rejected rows).
    """
    # Insertion-ordered dict: rows come out in order of each email's first
    # appearance, and lookups/updates by email are O(1).
    records_by_email = {}
    rejected = []  # [id, reason] in input order

    with open(input_path, encoding="utf-8-sig", newline="") as input_file:
        reader = csv.DictReader(input_file)
        position = 0
        while True:
            # Reading itself can fail on badly broken CSV (csv.Error); the row
            # is then unreadable, so it's rejected with an empty id.
            try:
                row = next(reader)
            except StopIteration:
                break
            except csv.Error:
                rejected.append(["", "invalid_date"])
                continue

            position += 1
            row_id = row.get("id")
            row_id = row_id.strip() if isinstance(row_id, str) else ""

            # One bad row must never stop the pipeline.
            try:
                record, reason = validate_row(row)
                if reason is not None:
                    rejected.append([row_id, reason])
                    continue

                record["position"] = position
                email = record["email"]
                if email in records_by_email:
                    records_by_email[email] = merge(records_by_email[email], record)
                else:
                    records_by_email[email] = record
            except Exception:
                # Unexpected problem: reject the row with the fallback code
                # and move on to the next one.
                rejected.append([row_id, "invalid_date"])

    output_dir = os.path.dirname(os.path.abspath(input_path))

    with open(os.path.join(output_dir, "clean.csv"), "w", encoding="utf-8", newline="") as clean_file:
        writer = csv.writer(clean_file, lineterminator="\n")
        writer.writerow(CLEAN_FIELDS)
        for record in records_by_email.values():
            writer.writerow([
                record["full_name"],
                record["email"],
                record["domain"],
                record["company"],
                record["updated_at"].isoformat(),  # back to YYYY-MM-DD
            ])

    with open(os.path.join(output_dir, "rejected.csv"), "w", encoding="utf-8", newline="") as rejected_file:
        writer = csv.writer(rejected_file, lineterminator="\n")
        writer.writerow(REJECTED_FIELDS)
        writer.writerows(rejected)

    return len(records_by_email), len(rejected)


def main(argv):
    """CLI entry point. Returns the process exit code."""
    if len(argv) != 2:
        print("Usage: python pipeline.py <input.csv>", file=sys.stderr)
        return 1

    input_path = argv[1]
    if not os.path.isfile(input_path):
        print(f"Error: input file not found: {input_path}", file=sys.stderr)
        return 1

    clean_count, rejected_count = run_pipeline(input_path)
    print(f"Wrote {clean_count} clean rows and {rejected_count} rejected rows.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
