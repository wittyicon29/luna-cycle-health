"""POST /api/v1/ai-reports: a user reports one of their own AI outputs."""
import logging
import uuid

import pytest
from sqlalchemy import text

from app.core.security import create_access_token
from app.models.models import AIReport, Analysis, ChatMessage, User

URL = "/api/v1/ai-reports"


def headers_for(user):
    return {"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"}


@pytest.fixture
def user(make_user):
    return make_user()


@pytest.fixture
def headers(user):
    return headers_for(user)


def add_message(db, user, role="assistant", content="Luna's answer about cramps"):
    message = ChatMessage(user_id=user.id, session_id="s", role=role, content=content)
    db.add(message)
    db.commit()
    return message


def add_analysis(db, user, llm_response='{"simple_summary": "Your cycles look steady."}'):
    analysis = Analysis(user_id=user.id, analysis_type="cycle_health", llm_response=llm_response)
    db.add(analysis)
    db.commit()
    return analysis


def report(client, headers, target, target_type="chat_message", reason="incorrect", **extra):
    body = {"target_type": target_type, "target_id": str(target.id), "reason": reason, **extra}
    return client.post(URL, json=body, headers=headers)


def test_reporting_a_chat_reply_stores_a_snapshot(client, db, user, headers):
    message = add_message(db, user)

    response = report(client, headers, message, comment="  This is wrong for me  ")

    assert response.status_code == 201
    assert response.json()["status"] == "received"
    row = db.query(AIReport).one()
    assert str(row.id) == response.json()["id"]
    assert (row.user_id, row.target_type, row.target_id, row.reason) == (user.id, "chat_message", message.id, "incorrect")
    assert row.comment == "This is wrong for me"
    assert row.content_snapshot == "Luna's answer about cramps"


def test_reporting_an_analysis_snapshots_the_stored_report(client, db, user, headers):
    analysis = add_analysis(db, user)

    response = report(client, headers, analysis, target_type="analysis", reason="harmful")

    assert response.status_code == 201
    row = db.query(AIReport).one()
    assert (row.target_type, row.target_id, row.reason, row.comment) == ("analysis", analysis.id, "harmful", None)
    assert row.content_snapshot == '{"simple_summary": "Your cycles look steady."}'


def test_snapshot_and_comment_are_encrypted_at_rest(client, db, user, headers):
    message = add_message(db, user, content="plain-snapshot-text")
    report(client, headers, message, comment="plain-comment-text")

    stored = db.execute(text("SELECT comment, content_snapshot FROM ai_reports")).one()

    assert "plain-comment-text" not in stored[0] and "plain-snapshot-text" not in stored[1]
    assert stored[0] != stored[1]


def test_the_snapshot_survives_a_change_to_the_original(client, db, user, headers):
    message = add_message(db, user, content="original answer")
    report(client, headers, message)

    message.content = "edited later"
    db.commit()

    assert db.query(AIReport).one().content_snapshot == "original answer"


def test_reporting_twice_is_idempotent(client, db, user, headers):
    message = add_message(db, user)

    first = report(client, headers, message, reason="incorrect", comment="first")
    second = report(client, headers, message, reason="harmful", comment="second")

    assert (first.status_code, second.status_code) == (201, 200)
    assert second.json() == first.json()
    row = db.query(AIReport).one()
    assert (row.reason, row.comment) == ("incorrect", "first")


def test_the_same_id_can_be_reported_by_type_separately(client, db, user, headers):
    message, analysis = add_message(db, user), add_analysis(db, user)

    assert report(client, headers, message).status_code == 201
    assert report(client, headers, analysis, target_type="analysis").status_code == 201
    assert db.query(AIReport).count() == 2


def test_someone_elses_message_is_not_found(client, db, make_user, user, headers):
    other = make_user("other@gmail.com")
    theirs = add_message(db, other)

    response = report(client, headers, theirs)

    assert response.status_code == 404
    assert response.json()["detail"] == "We couldn't find that answer. Please try again."
    assert db.query(AIReport).count() == 0


def test_someone_elses_analysis_is_not_found(client, db, make_user, user, headers):
    theirs = add_analysis(db, make_user("other@gmail.com"))

    assert report(client, headers, theirs, target_type="analysis").status_code == 404
    assert db.query(AIReport).count() == 0


def test_the_users_own_question_cannot_be_reported(client, db, user, headers):
    question = add_message(db, user, role="user", content="my own words")

    assert report(client, headers, question).status_code == 404
    assert db.query(AIReport).count() == 0


def test_an_unknown_id_and_a_type_mismatch_are_not_found(client, db, user, headers):
    message = add_message(db, user)
    unknown = {"target_type": "chat_message", "target_id": str(uuid.uuid4()), "reason": "other"}

    assert client.post(URL, json=unknown, headers=headers).status_code == 404
    assert report(client, headers, message, target_type="analysis").status_code == 404


@pytest.mark.parametrize("change", [
    {"target_type": "period"},
    {"target_id": "not-a-uuid"},
    {"reason": "spam"},
    {"comment": "x" * 501},
])
def test_invalid_reports_are_rejected(client, db, user, headers, change):
    message = add_message(db, user)
    body = {"target_type": "chat_message", "target_id": str(message.id), "reason": "other", **change}

    assert client.post(URL, json=body, headers=headers).status_code == 422
    assert db.query(AIReport).count() == 0


def test_every_reason_and_a_500_character_comment_are_accepted(client, db, user, headers):
    for reason in ("harmful", "incorrect", "inappropriate", "not_helpful", "other"):
        message = add_message(db, user)
        assert report(client, headers, message, reason=reason, comment="x" * 500).status_code == 201


def test_a_blank_comment_is_stored_as_none(client, db, user, headers):
    report(client, headers, add_message(db, user), comment="   ")

    assert db.query(AIReport).one().comment is None


def test_reporting_requires_authentication(client, db, user):
    message = add_message(db, user)
    body = {"target_type": "chat_message", "target_id": str(message.id), "reason": "other"}

    assert client.post(URL, json=body).status_code in (401, 403)


def test_reporting_needs_no_ai_consent_or_plan(client, db, user, headers):
    """A user who withdrew AI consent can still report an answer they received earlier."""
    assert report(client, headers, add_message(db, user)).status_code == 201


def test_reporting_is_rate_limited(client, db, user, headers):
    message = add_message(db, user)

    codes = [report(client, headers, message).status_code for _ in range(11)]

    assert codes[0] == 201 and codes[1:10] == [200] * 9
    assert codes[10] == 429


def test_the_log_line_names_the_report_but_not_its_content(client, db, user, headers, caplog):
    message = add_message(db, user, content="private-answer-text")

    with caplog.at_level(logging.WARNING, logger="app.api.ai_reports"):
        report(client, headers, message, comment="private-comment-text")

    line = "\n".join(record.getMessage() for record in caplog.records)
    assert "AI output reported" in line and "reason=incorrect" in line
    assert "private-answer-text" not in line and "private-comment-text" not in line


def test_deleting_the_account_deletes_its_reports(client, db, make_user, user, headers):
    bystander = make_user("other@gmail.com")
    report(client, headers, add_message(db, user))
    report(client, headers_for(bystander), add_message(db, bystander))

    client.post("/api/v1/account/delete", json={"confirm": "DELETE"}, headers=headers)

    assert [row.user_id for row in db.query(AIReport).all()] == [bystander.id]
    assert db.query(User).count() == 1


def test_the_export_includes_only_the_users_own_reports(client, db, make_user, user, headers):
    other = make_user("other@gmail.com")
    message = add_message(db, user, content="my reported answer")
    report(client, headers, message, comment="my comment")
    report(client, headers_for(other), add_message(db, other, content="secret-answer"), comment="secret-comment")

    response = client.get("/api/v1/account/export", headers=headers)

    reports = response.json()["ai_reports"]
    assert len(reports) == 1
    assert reports[0]["target_type"] == "chat_message" and reports[0]["target_id"] == str(message.id)
    assert reports[0]["reason"] == "incorrect" and reports[0]["comment"] == "my comment"
    assert reports[0]["content_snapshot"] == "my reported answer"
    assert "secret-" not in response.text
