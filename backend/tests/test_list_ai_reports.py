"""scripts/list_ai_reports.py: the owner's read-only view of reported AI output."""
import uuid
from datetime import datetime

from app.models.models import AIReport
from scripts import list_ai_reports as cli


def add_report(db, user, reason="incorrect", comment=None, snapshot="reported answer", created_at=None):
    row = AIReport(user_id=user.id, target_type="chat_message", target_id=uuid.uuid4(), reason=reason,
                   comment=comment, content_snapshot=snapshot, created_at=created_at or datetime(2026, 12, 1, 10, 0))
    db.add(row)
    db.commit()
    return row


def test_prints_decrypted_reports_newest_first_without_the_email(db, make_user, capsys):
    user = make_user("reporter@gmail.com")
    old = add_report(db, user, snapshot="older answer", created_at=datetime(2026, 12, 1, 10, 0))
    new = add_report(db, user, reason="harmful", comment="felt unsafe", snapshot="line one\nline two",
                     created_at=datetime(2026, 12, 2, 10, 0))

    assert cli.main([]) == 0

    out = capsys.readouterr().out
    assert out.index(f"report {new.id}") < out.index(f"report {old.id}")
    assert "reason:     harmful" in out and "comment:    felt unsafe" in out
    assert "    line one\n    line two" in out and "older answer" in out
    assert f"user_id:    {user.id}" in out
    assert "reporter@gmail.com" not in out


def test_filters_by_reason_date_and_limit(db, make_user, capsys):
    user = make_user()
    add_report(db, user, reason="other", snapshot="first", created_at=datetime(2026, 11, 1))
    add_report(db, user, reason="harmful", snapshot="second", created_at=datetime(2026, 12, 2))
    add_report(db, user, reason="harmful", snapshot="third", created_at=datetime(2026, 12, 3))

    cli.main(["--reason", "harmful", "--limit", "1"])
    assert capsys.readouterr().out.count("report ") == 1

    cli.main(["--since", "2026-12-01"])
    out = capsys.readouterr().out
    assert "second" in out and "third" in out and "first" not in out


def test_an_empty_table_says_so(capsys):
    assert cli.main([]) == 0
    assert capsys.readouterr().out.strip() == "No reports."


def test_the_script_only_reads():
    source = open(cli.__file__).read()
    for word in (".add(", ".delete(", ".commit(", "update("):
        assert word not in source
