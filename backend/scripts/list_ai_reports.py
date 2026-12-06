"""Print reports of AI output ("Report this answer" / "Report a problem") for review, newest first.

Usage: python scripts/list_ai_reports.py [--limit N] [--since YYYY-MM-DD] [--reason REASON]
Read-only. The output contains health text (the reported answer and the user's comment): read it
on the server and do not paste it into tickets or chats. No email address is printed; the user id
is enough to find the account when a follow-up is needed.
Exit codes: 0 success, 1 failed.
"""
import argparse
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

REASONS = ("harmful", "incorrect", "inappropriate", "not_helpful", "other")


def report_lines(session, limit=50, since=None, reason=None):
    """One text block per report, newest first."""
    from app.models.models import AIReport

    query = session.query(AIReport)
    if since is not None:
        query = query.filter(AIReport.created_at >= since)
    if reason is not None:
        query = query.filter(AIReport.reason == reason)
    blocks = []
    for row in query.order_by(AIReport.created_at.desc()).limit(limit).all():
        blocks.append("\n".join([
            f"report {row.id}",
            f"  created_at: {row.created_at.isoformat()}",
            f"  user_id:    {row.user_id}",
            f"  target:     {row.target_type} {row.target_id}",
            f"  reason:     {row.reason}",
            f"  comment:    {row.comment or '-'}",
            "  reported text:",
            *(f"    {line}" for line in (row.content_snapshot or "").splitlines() or [""]),
        ]))
    return blocks


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--limit", type=int, default=50, help="how many reports to print (default 50)")
    parser.add_argument("--since", type=datetime.fromisoformat, default=None, help="only reports from this date (YYYY-MM-DD, UTC)")
    parser.add_argument("--reason", choices=REASONS, default=None, help="only reports with this reason")
    args = parser.parse_args(argv)
    try:
        # Imported here so a configuration error is reported by its class name only.
        from app.core.database import SessionLocal

        with SessionLocal() as session:
            blocks = report_lines(session, limit=max(args.limit, 1), since=args.since, reason=args.reason)
    except Exception as exc:
        print(f"list_ai_reports: failed ({type(exc).__name__})", file=sys.stderr)
        return 1
    print("\n\n".join(blocks) if blocks else "No reports.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
