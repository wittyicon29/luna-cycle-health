from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.api.chat import bmi_from, messages_sent_today
from app.core.config import settings
from app.core.security import create_access_token
from app.models.models import ChatMessage, Period, Questionnaire, User
from app.services.chat_prompts import HEALTH_SYSTEM_PROMPT, NO_CONTEXT, TALK_SYSTEM_PROMPT
from app.services.llm_service import llm_service

IST = ZoneInfo("Asia/Kolkata")


@pytest.fixture
def ai_headers(client, auth_headers):
    client.post("/api/v1/consents", json={"purpose": "ai_processing", "granted": True}, headers=auth_headers)
    return auth_headers


@pytest.fixture
def user(db, ai_headers):
    return db.query(User).one()


@pytest.fixture
def fake_llm(monkeypatch):
    async def fake(messages, **kwargs):
        return "Hello from Luna"

    monkeypatch.setattr(llm_service, "chat_completion", fake)


@pytest.fixture
def llm_calls(monkeypatch):
    """Records the messages of every model call and answers "reply 1", "reply 2", ..."""
    calls = []

    async def fake(messages, **kwargs):
        calls.append(messages)
        return f"reply {len(calls)}"

    monkeypatch.setattr(llm_service, "chat_completion", fake)
    return calls


def ask(client, headers, question="How long is a typical cycle?", **extra):
    return client.post("/api/v1/chat/ask", json={"question": question, **extra}, headers=headers)


def other_user_headers(client, make_user):
    user = make_user(email="other@gmail.com")
    headers = {"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"}
    client.post("/api/v1/consents", json={"purpose": "ai_processing", "granted": True}, headers=headers)
    return user, headers


def test_chat_happy_path_stores_both_messages(client, ai_headers, fake_llm, db):
    response = ask(client, ai_headers)

    assert response.status_code == 200
    assert response.json()["answer"] == "Hello from Luna"
    assert [m.role for m in db.query(ChatMessage).order_by(ChatMessage.created_at)] == ["user", "assistant"]


def test_llm_failure_hides_details_and_stores_nothing(client, ai_headers, db, monkeypatch):
    async def boom(messages, **kwargs):
        raise RuntimeError("secret upstream detail gsk_abc123")

    monkeypatch.setattr(llm_service, "chat_completion", boom)

    response = ask(client, ai_headers)

    assert response.status_code == 502
    assert "secret" not in response.text and "gsk_" not in response.text
    assert db.query(ChatMessage).count() == 0


@pytest.mark.parametrize("question", ["", "x" * 1001])
def test_question_length_is_limited(client, ai_headers, fake_llm, question):
    assert ask(client, ai_headers, question).status_code == 422


def test_daily_quota_is_enforced(client, ai_headers, fake_llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 2)

    codes = [ask(client, ai_headers).status_code for _ in range(3)]

    assert codes == [200, 200, 429]


def test_daily_limit_default_is_still_twenty():
    from app.core.config import Settings

    assert Settings(_env_file=None).CHAT_DAILY_LIMIT == 20


def test_quota_day_starts_at_midnight_ist(db, make_user):
    user = make_user()
    midnight_ist = datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    midnight_utc = midnight_ist.astimezone(timezone.utc).replace(tzinfo=None)
    db.add_all([
        ChatMessage(user_id=user.id, session_id="s", role="user", content="late last night",
                    created_at=midnight_utc - timedelta(minutes=1)),
        ChatMessage(user_id=user.id, session_id="s", role="user", content="just after midnight",
                    created_at=midnight_utc + timedelta(minutes=1)),
        ChatMessage(user_id=user.id, session_id="s", role="assistant", content="reply",
                    created_at=midnight_utc + timedelta(minutes=2)),
    ])
    db.commit()

    assert messages_sent_today(db, user.id) == 1


# --- modes -----------------------------------------------------------------------------------------


def test_mode_defaults_to_health_for_clients_that_send_none(client, ai_headers, llm_calls):
    assert ask(client, ai_headers, "Is my cycle regular?").status_code == 200

    (messages,) = llm_calls
    assert messages[0] == {"role": "system", "content": HEALTH_SYSTEM_PROMPT}
    assert messages[-1]["role"] == "user"
    assert messages[-1]["content"] == f"Is my cycle regular?\n\nUSER_DATA_CONTEXT:\n{NO_CONTEXT}"


def test_health_mode_grounds_the_answer_in_the_users_data(client, ai_headers, llm_calls, db, user):
    today = date.today()
    for start in (today - timedelta(days=58), today - timedelta(days=30), today - timedelta(days=2)):
        db.add(Period(user_id=user.id, start_date=start))
    db.commit()

    response = ask(client, ai_headers, "Is my cycle regular?", mode="health")

    assert response.json()["context_used"] is True
    content = llm_calls[0][-1]["content"]
    assert content.startswith("Is my cycle regular?\n\nUSER_DATA_CONTEXT:\n")
    assert "USER'S CYCLE DATA:" in content and "- Average cycle length: 28" in content


def test_talk_mode_gets_the_listener_prompt_and_no_cycle_data(client, ai_headers, llm_calls, db, user):
    db.add(Period(user_id=user.id, start_date=date.today() - timedelta(days=3)))
    db.add(Questionnaire(user_id=user.id, responses={"basic_demographic": {"age": 29}}))
    db.commit()

    response = ask(client, ai_headers, "Work was rough today", mode="talk")

    assert response.status_code == 200 and response.json()["context_used"] is False
    (messages,) = llm_calls
    assert messages[0] == {"role": "system", "content": TALK_SYSTEM_PROMPT}
    assert messages[-1] == {"role": "user", "content": "Work was rough today"}
    sent = " ".join(m["content"] for m in messages[1:])
    assert "USER_DATA_CONTEXT" not in sent and "CYCLE DATA" not in sent and "Age: 29" not in sent


def test_health_mode_without_context_says_there_is_no_data(client, ai_headers, llm_calls):
    response = ask(client, ai_headers, "hello", mode="health", include_context=False)

    assert response.json()["context_used"] is False
    assert llm_calls[0][-1]["content"].endswith(NO_CONTEXT)


@pytest.mark.parametrize("mode", ["", "friend", "TALK", "Health", None, 1, ["talk"]])
def test_unknown_mode_is_422_and_nothing_is_sent(client, ai_headers, llm_calls, mode):
    assert ask(client, ai_headers, mode=mode).status_code == 422
    assert llm_calls == []


# --- conversation history ---------------------------------------------------------------------------


def test_earlier_turns_of_the_session_are_sent_in_order(client, ai_headers, llm_calls):
    first = ask(client, ai_headers, "My name is Asha", mode="talk").json()
    sid = first["session_id"]
    ask(client, ai_headers, "I had a long day", mode="talk", session_id=sid)
    ask(client, ai_headers, "What is my name?", mode="talk", session_id=sid)

    assert [m["role"] for m in llm_calls[0]] == ["system", "user"]  # a new conversation has no history
    third = llm_calls[2]
    assert [(m["role"], m["content"]) for m in third[1:]] == [
        ("user", "My name is Asha"), ("assistant", "reply 1"),
        ("user", "I had a long day"), ("assistant", "reply 2"),
        ("user", "What is my name?"),
    ]


def test_history_keeps_the_raw_question_not_the_data_block(client, ai_headers, llm_calls):
    sid = ask(client, ai_headers, "first health question").json()["session_id"]
    ask(client, ai_headers, "second health question", session_id=sid)

    second = llm_calls[1]
    assert second[1] == {"role": "user", "content": "first health question"}
    assert "USER_DATA_CONTEXT" in second[-1]["content"]
    assert sum("USER_DATA_CONTEXT" in m["content"] for m in second[1:]) == 1  # only the newest message


def test_another_session_is_not_part_of_the_history(client, ai_headers, llm_calls):
    ask(client, ai_headers, "conversation one", mode="talk")
    other = ask(client, ai_headers, "conversation two", mode="talk").json()["session_id"]
    ask(client, ai_headers, "still conversation two", mode="talk", session_id=other)

    sent = " ".join(m["content"] for m in llm_calls[2])
    assert "conversation two" in sent and "conversation one" not in sent


def test_another_users_session_id_gives_no_history(client, ai_headers, llm_calls, make_user):
    sid = ask(client, ai_headers, "my private worry", mode="talk").json()["session_id"]
    _, stranger = other_user_headers(client, make_user)

    response = ask(client, stranger, "hello", mode="talk", session_id=sid)

    assert response.status_code == 200
    assert [m["role"] for m in llm_calls[1]] == ["system", "user"]
    assert "my private worry" not in " ".join(m["content"] for m in llm_calls[1])


def test_history_is_capped_at_the_configured_number_of_turns(client, ai_headers, llm_calls, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_HISTORY_TURNS", 2)
    sid = ask(client, ai_headers, "turn 1", mode="talk").json()["session_id"]
    for n in (2, 3, 4):
        ask(client, ai_headers, f"turn {n}", mode="talk", session_id=sid)

    fourth = llm_calls[3]
    assert [m["content"] for m in fourth[1:]] == ["turn 2", "reply 2", "turn 3", "reply 3", "turn 4"]


def test_history_drops_the_oldest_turns_when_over_the_character_budget(client, ai_headers, llm_calls, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_HISTORY_MAX_CHARS", 40)
    sid = ask(client, ai_headers, "a" * 30, mode="talk").json()["session_id"]   # 30 + len("reply 1") = 37
    ask(client, ai_headers, "b" * 30, mode="talk", session_id=sid)              # 37 more: over 40 together
    ask(client, ai_headers, "now", mode="talk", session_id=sid)

    third = llm_calls[2]
    assert [m["content"] for m in third[1:]] == ["b" * 30, "reply 2", "now"]


def test_history_can_be_switched_off(client, ai_headers, llm_calls, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_HISTORY_TURNS", 0)
    sid = ask(client, ai_headers, "one", mode="talk").json()["session_id"]
    ask(client, ai_headers, "two", mode="talk", session_id=sid)

    assert [m["role"] for m in llm_calls[1]] == ["system", "user"]


def test_thinking_text_in_old_stored_answers_is_not_sent_back(client, ai_headers, llm_calls, db, user):
    base = datetime.utcnow() - timedelta(minutes=5)
    db.add_all([
        ChatMessage(user_id=user.id, session_id="old", role="user", content="older question", created_at=base),
        ChatMessage(user_id=user.id, session_id="old", role="assistant",
                    content="<think>private reasoning</think>older answer", created_at=base + timedelta(seconds=1)),
    ])
    db.commit()

    ask(client, ai_headers, "new question", mode="talk", session_id="old")

    assert [m["content"] for m in llm_calls[0][1:]] == ["older question", "older answer", "new question"]


def test_a_turn_reads_back_as_user_then_assistant(client, ai_headers, fake_llm, db):
    sid = ask(client, ai_headers, "one").json()["session_id"]
    ask(client, ai_headers, "two", session_id=sid)

    rows = db.query(ChatMessage).order_by(ChatMessage.created_at.asc()).all()
    assert [(m.role, m.content) for m in rows] == [
        ("user", "one"), ("assistant", "Hello from Luna"), ("user", "two"), ("assistant", "Hello from Luna")]
    assert rows[1].created_at - rows[0].created_at == timedelta(microseconds=1)


def test_reply_and_history_carry_the_message_id_used_for_reporting(client, ai_headers, fake_llm, db):
    body = ask(client, ai_headers).json()

    stored = db.query(ChatMessage).filter(ChatMessage.role == "assistant").one()
    assert body["message_id"] == str(stored.id)
    history = client.get("/api/v1/chat/history", headers=ai_headers).json()
    assert [m["id"] for m in history if m["role"] == "assistant"] == [body["message_id"]]


# --- BMI in the health context -----------------------------------------------------------------------


@pytest.mark.parametrize("demographic,expected", [
    ({"weight_kg": 60, "height_cm": 160}, 23.4),
    ({"weight_kg": 72.5, "height_cm": 171.0}, 24.8),
    ({"weight_kg": "60", "height_cm": "160"}, 23.4),
    ({"weight_kg": 60}, None),
    ({"height_cm": 160}, None),
    ({"weight_kg": 0, "height_cm": 160}, None),
    ({"weight_kg": 60, "height_cm": 0}, None),
    ({"weight_kg": None, "height_cm": 160}, None),
    ({"weight_kg": "n/a", "height_cm": 160}, None),
    ({}, None),
    (None, None),
])
def test_bmi_from(demographic, expected):
    assert bmi_from(demographic) == expected


def test_bmi_reaches_the_health_context(client, ai_headers, llm_calls, db, user):
    db.add(Questionnaire(user_id=user.id, responses={"basic_demographic": {"age": 29, "weight_kg": 60, "height_cm": 160}}))
    db.commit()

    ask(client, ai_headers, "Anything I should know?")

    content = llm_calls[0][-1]["content"]
    assert "- Age: 29" in content and "- BMI: 23.4" in content and "N/A" not in content


def test_no_bmi_line_when_weight_or_height_is_missing(client, ai_headers, llm_calls, db, user):
    db.add(Questionnaire(user_id=user.id, responses={"basic_demographic": {"age": 29}}))
    db.commit()

    ask(client, ai_headers, "Anything I should know?")

    assert "BMI" not in llm_calls[0][-1]["content"]
