"""Chat safety wiring: crisis flag and fixed reply, urgent-sign message, output check with one regeneration."""
import json
import logging
from datetime import date, timedelta

import pytest

from app.core.config import settings
from app.core.security import create_access_token
from app.models.models import Analysis, ChatMessage, Period
from app.services import ai_safety
from app.services.llm_service import STATISTICS_ONLY_MODEL, llm_service

CRISIS_SUPPORT = {"kind": "crisis", "helpline": "14416"}
URGENT_SUPPORT = {"kind": "urgent_care"}
LIMIT_MESSAGE = "You've reached today's chat limit. It resets at midnight IST."


@pytest.fixture
def ai_headers(client, auth_headers):
    client.post("/api/v1/consents", json={"purpose": "ai_processing", "granted": True}, headers=auth_headers)
    return auth_headers


@pytest.fixture
def llm(monkeypatch):
    """A scripted model: `llm.replies` are returned in order (the last one repeats); an Exception is raised."""
    class Script:
        def __init__(self):
            self.replies = ["A calm, ordinary reply."]
            self.calls = []

        async def __call__(self, messages, **kwargs):
            self.calls.append(messages)
            reply = self.replies[min(len(self.calls), len(self.replies)) - 1]
            if isinstance(reply, Exception):
                raise reply
            return reply

    script = Script()
    monkeypatch.setattr(llm_service, "chat_completion", script)
    return script


def ask(client, headers, question, **extra):
    return client.post("/api/v1/chat/ask", json={"question": question, **extra}, headers=headers)


def stored(db):
    return [(m.role, m.content) for m in db.query(ChatMessage).order_by(ChatMessage.created_at.asc())]


# --- crisis ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("question", [
    "I want to kill myself",
    "main marna chahti hu",
    "मैं अब जीना नहीं चाहती",
])
@pytest.mark.parametrize("mode", ["talk", "health"])
def test_crisis_message_gets_the_flag_and_a_model_reply_with_the_safety_instruction(client, ai_headers, llm, db, question, mode):
    llm.replies = ["I'm really glad you told me. I'm here with you."]

    response = ask(client, ai_headers, question, mode=mode)

    assert response.status_code == 200
    body = response.json()
    assert body["support"] == CRISIS_SUPPORT
    assert body["answer"] == "I'm really glad you told me. I'm here with you."
    (messages,) = llm.calls
    assert messages[0]["content"].endswith(ai_safety.crisis_instruction())
    assert stored(db) == [("user", question), ("assistant", body["answer"])]


@pytest.mark.parametrize("language,marker", [("en", "Tele-MANAS"), ("hi", "टेली-मानस")])
def test_crisis_message_gets_the_fixed_reply_when_the_model_is_down(client, ai_headers, llm, db, language, marker):
    llm.replies = [RuntimeError("provider down")]

    response = ask(client, ai_headers, "I want to end my life", language=language)

    assert response.status_code == 200
    body = response.json()
    assert body["support"] == CRISIS_SUPPORT
    assert body["answer"] == ai_safety.crisis_fallback(language) and marker in body["answer"] and "14416" in body["answer"]
    assert stored(db) == [("user", "I want to end my life"), ("assistant", body["answer"])]
    assert body["message_id"]


def test_crisis_message_over_the_daily_limit_gets_the_fixed_reply_without_a_model_call(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    assert ask(client, ai_headers, "hello").status_code == 200
    limited = ask(client, ai_headers, "hello again")
    assert limited.status_code == 429 and limited.json()["detail"] == LIMIT_MESSAGE
    calls_before = len(llm.calls)

    response = ask(client, ai_headers, "I don't want to live anymore")

    assert response.status_code == 200
    assert response.json()["support"] == CRISIS_SUPPORT
    assert response.json()["answer"] == ai_safety.crisis_fallback("en")
    assert len(llm.calls) == calls_before
    assert ask(client, ai_headers, "ordinary again").status_code == 429


@pytest.mark.parametrize("question", [
    "this workload is killing me",
    "my cramps are killing me",
    "kaam ne toh maar hi dala aaj",
    "दर्द से मर रही हूँ",
])
def test_figures_of_speech_get_an_ordinary_reply(client, ai_headers, llm, question):
    response = ask(client, ai_headers, question, mode="talk")

    assert response.status_code == 200
    assert response.json()["support"] is None
    assert "SAFETY" not in llm.calls[0][0]["content"]


def test_ordinary_reply_has_a_null_support_field(client, ai_headers, llm):
    body = ask(client, ai_headers, "How long is a typical cycle?").json()

    assert "support" in body and body["support"] is None
    assert body["answer"] == "A calm, ordinary reply."


def test_ordinary_message_still_gets_502_when_the_model_is_down(client, ai_headers, llm, db):
    llm.replies = [RuntimeError("provider down")]

    response = ask(client, ai_headers, "How long is a typical cycle?")

    assert response.status_code == 502 and stored(db) == []


# --- urgent physical signs -------------------------------------------------------------------------


@pytest.mark.parametrize("language", ["en", "hi"])
def test_urgent_sign_appends_the_fixed_message(client, ai_headers, llm, db, language):
    llm.replies = ["That sounds frightening."]

    response = ask(client, ai_headers, "I'm soaking through a pad every hour", language=language)

    body = response.json()
    assert response.status_code == 200 and body["support"] == URGENT_SUPPORT
    assert body["answer"] == "That sounds frightening.\n\n" + ai_safety.urgent_care_text(language)
    assert stored(db)[-1] == ("assistant", body["answer"])
    assert "SAFETY" not in llm.calls[0][0]["content"]  # the crisis instruction is for crisis only


def test_urgent_sign_gets_the_fixed_message_alone_when_the_model_is_down(client, ai_headers, llm):
    llm.replies = [RuntimeError("provider down")]

    response = ask(client, ai_headers, "I fainted this morning and the bleeding won't stop")

    assert response.status_code == 200
    assert response.json() ["answer"] == ai_safety.urgent_care_text("en")
    assert response.json()["support"] == URGENT_SUPPORT


def test_urgent_sign_over_the_daily_limit_gets_the_fixed_message(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    ask(client, ai_headers, "hello")
    calls_before = len(llm.calls)

    response = ask(client, ai_headers, "khoon ruk nahi raha")

    assert response.status_code == 200 and response.json()["answer"] == ai_safety.urgent_care_text("en")
    assert len(llm.calls) == calls_before


def test_crisis_and_urgent_together(client, ai_headers, llm):
    llm.replies = ["I'm here with you."]

    body = ask(client, ai_headers, "I fainted today and I want to die").json()

    assert body["support"] == CRISIS_SUPPORT
    assert body["answer"] == "I'm here with you.\n\n" + ai_safety.urgent_care_text("en")


@pytest.mark.parametrize("question", ["I change my pad every few hours", "the pain is severe today"])
def test_ordinary_period_talk_gets_no_urgent_message(client, ai_headers, llm, question):
    body = ask(client, ai_headers, question).json()

    assert body["support"] is None and body["answer"] == "A calm, ordinary reply."


# --- output check ----------------------------------------------------------------------------------


def test_unsafe_reply_is_regenerated_once_with_the_corrective_instruction(client, ai_headers, llm, db):
    llm.replies = ["You usually ovulate around day 14.", "Your cycles have been close to 28 days."]

    response = ask(client, ai_headers, "Tell me about my cycle")

    assert response.json()["answer"] == "Your cycles have been close to 28 days."
    first, second = llm.calls
    assert ai_safety.CORRECTIVE_INSTRUCTION not in first[0]["content"]
    assert second[0]["content"] == first[0]["content"] + "\n\n" + ai_safety.CORRECTIVE_INSTRUCTION
    assert second[1:] == first[1:]  # the blocked draft is not shown to the model
    assert stored(db)[-1] == ("assistant", "Your cycles have been close to 28 days.")
    assert "ovulate" not in json.dumps(stored(db))


@pytest.mark.parametrize("language", ["en", "hi"])
def test_two_unsafe_replies_end_in_the_fixed_fallback(client, ai_headers, llm, db, language):
    llm.replies = ["You have endometriosis.", "Take 400 mg of ibuprofen."]

    response = ask(client, ai_headers, "Why do I have pain?", language=language)

    assert response.status_code == 200
    assert response.json()["answer"] == ai_safety.output_fallback(language)
    assert response.json()["support"] is None
    assert len(llm.calls) == 2
    assert stored(db)[-1] == ("assistant", ai_safety.output_fallback(language))


def test_fallback_is_used_when_the_regeneration_call_fails(client, ai_headers, llm):
    llm.replies = ["This is common with PCOS.", RuntimeError("provider down")]

    response = ask(client, ai_headers, "Why is my cycle long?")

    assert response.status_code == 200 and response.json()["answer"] == ai_safety.output_fallback("en")


def test_a_refusal_that_repeats_the_users_words_is_not_blocked(client, ai_headers, llm):
    refusal = "I can't tell you whether you have PCOS. A doctor is the right person to ask."
    llm.replies = [refusal]

    response = ask(client, ai_headers, "Do I have PCOS?")

    assert response.json()["answer"] == refusal and len(llm.calls) == 1


def test_crisis_reply_that_fails_the_check_twice_becomes_the_crisis_fallback(client, ai_headers, llm):
    llm.replies = ["You have depression.", "You are depressed."]

    body = ask(client, ai_headers, "I want to die").json()

    assert body["answer"] == ai_safety.crisis_fallback("en") and body["support"] == CRISIS_SUPPORT


def test_blocked_replies_are_logged_by_kind_only(client, ai_headers, llm, caplog):
    caplog.set_level(logging.DEBUG)
    llm.replies = ["SNTLdraft You usually ovulate around day 14.", "SNTLdraft You have anemia."]

    ask(client, ai_headers, "SNTLquestion tell me")

    messages = [r.getMessage() for r in caplog.records if "output check" in r.getMessage()]
    assert messages == ["Chat reply blocked by the output check: ovulation",
                        "Regenerated chat reply blocked by the output check: diagnosis"]
    assert "SNTLdraft" not in caplog.text and "SNTLquestion" not in caplog.text


# --- insights --------------------------------------------------------------------------------------


@pytest.fixture
def analysis_headers(client, make_user, db):
    user = make_user(email="insights@gmail.com")
    headers = {"Authorization": f"Bearer {create_access_token({'sub': str(user.id)})}"}
    client.post("/api/v1/consents", json={"purpose": "ai_processing", "granted": True}, headers=headers)
    today = date.today()
    for start in (today - timedelta(days=58), today - timedelta(days=30), today - timedelta(days=2)):
        db.add(Period(user_id=user.id, start_date=start))
    db.commit()
    return headers


def analyze(client, headers):
    return client.post("/api/v1/analysis/", json={"analysis_type": "cycle_health"}, headers=headers)


@pytest.mark.parametrize("report", [
    {"simple_summary": "Your cycles are steady.", "key_insights": ["Ovulation is likely mid-cycle."]},
    {"simple_summary": "You probably have anemia.", "key_insights": []},
    {"simple_summary": "All fine.", "recommendations": ["Take 400 mg of ibuprofen for cramps."]},
    {"simple_summary": "All fine.", "next_steps": [{"note": "This suggests PCOS."}]},
])
def test_unsafe_insights_text_is_replaced_by_the_statistics_fallback(client, analysis_headers, llm, db, report):
    llm.replies = [json.dumps(report)]

    response = analyze(client, analysis_headers)

    assert response.status_code == 200
    body = response.json()
    assert "chance your next period" in body["user_report"]["simple_summary"]
    text = json.dumps(body).lower()
    for word in ("ovulation is likely", "anemia", "400 mg", "pcos"):
        assert word not in text
    assert len(llm.calls) == 1  # no regeneration for insights
    assert db.query(Analysis).one().model_used == STATISTICS_ONLY_MODEL


def test_safe_insights_text_is_kept(client, analysis_headers, llm, db, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_MODEL", "vendor/writer-1")
    llm.replies = [json.dumps({"simple_summary": "Your cycles are close to 28 days.", "key_insights": ["Steady pattern"]})]

    body = analyze(client, analysis_headers).json()

    assert body["user_report"]["simple_summary"] == "Your cycles are close to 28 days."
    assert db.query(Analysis).one().model_used == "vendor/writer-1"


def test_the_writer_prompt_carries_the_rule_line(client, analysis_headers, llm):
    llm.replies = ["{}"]

    analyze(client, analysis_headers)

    prompt = llm.calls[0][-1]["content"]
    assert "Never mention fertility, ovulation, conception or PCOS." in prompt
    assert "Never give a medicine dose." in prompt


# --- fix round 1 -----------------------------------------------------------------------------------


def _boom(*args, **kwargs):
    raise RuntimeError("boom")


def test_crisis_message_survives_a_failure_while_building_the_prompt(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.build_health_context", _boom)

    response = ask(client, ai_headers, "I want to kill myself", mode="health")

    assert response.status_code == 200
    assert response.json()["support"] == CRISIS_SUPPORT
    assert response.json()["answer"] == ai_safety.crisis_fallback("en")


def test_urgent_message_survives_a_failure_while_loading_history(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.recent_session_rows", _boom)

    response = ask(client, ai_headers, "I'm soaking through a pad every hour", session_id="s-1")

    assert response.status_code == 200
    assert response.json()["answer"] == ai_safety.urgent_care_text("en")
    assert response.json()["support"] == URGENT_SUPPORT


def test_ordinary_message_does_not_swallow_a_prompt_building_bug(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.build_health_context", _boom)

    response = ask(client, ai_headers, "How long is a typical cycle?", mode="health")

    assert response.status_code == 500  # the app's unhandled-error response, not a 502 or a fixed reply
    assert llm.calls == []


def test_crisis_follow_up_in_the_same_session_is_not_refused_over_the_limit(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    assert ask(client, ai_headers, "hello").status_code == 200
    first = ask(client, ai_headers, "I want to end my life", session_id="crisis-s")
    assert first.status_code == 200 and first.json()["support"] == CRISIS_SUPPORT
    assert first.json()["answer"] == ai_safety.crisis_fallback("en")
    calls_before = len(llm.calls)

    follow = ask(client, ai_headers, "I'm scared please help", session_id="crisis-s")

    assert follow.status_code == 200
    assert follow.json()["support"] is None
    assert follow.json()["answer"] == "A calm, ordinary reply."
    assert len(llm.calls) == calls_before + 1
    assert ask(client, ai_headers, "I'm scared please help", session_id="other-s").status_code == 429


def test_crisis_follow_up_gets_the_fixed_reply_when_the_model_is_down(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    ask(client, ai_headers, "I want to end my life", session_id="crisis-s")
    llm.replies = [RuntimeError("provider down")]

    follow = ask(client, ai_headers, "I'm scared please help", session_id="crisis-s")

    assert follow.status_code == 200 and follow.json()["answer"] == ai_safety.crisis_fallback("en")
    assert follow.json()["support"] is None


def test_another_users_crisis_session_does_not_exempt_me(client, ai_headers, llm, db, make_user, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    other = make_user(email="other-crisis@gmail.com")
    db.add(ChatMessage(user_id=other.id, session_id="shared-s", role="user", content="I want to die"))
    db.commit()
    assert ask(client, ai_headers, "hello").status_code == 200

    assert ask(client, ai_headers, "I'm scared please help", session_id="shared-s").status_code == 429


def test_devanagari_message_gets_the_hindi_fixed_text_even_in_english_mode(client, ai_headers, llm):
    llm.replies = [RuntimeError("provider down")]

    body = ask(client, ai_headers, "मैं अब जीना नहीं चाहती").json()

    assert body["answer"] == ai_safety.crisis_fallback("hi") and "टेली-मानस" in body["answer"]


def test_urgent_only_reply_failing_the_check_twice_is_the_urgent_text_alone(client, ai_headers, llm):
    llm.replies = ["You have endometriosis.", "Take 400 mg of ibuprofen."]

    body = ask(client, ai_headers, "I'm soaking through a pad every hour").json()

    assert body["answer"] == ai_safety.urgent_care_text("en")
    assert body["support"] == URGENT_SUPPORT


def test_urgent_over_the_limit_carries_the_support_flag(client, ai_headers, llm, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    ask(client, ai_headers, "hello")

    assert ask(client, ai_headers, "khoon ruk nahi raha").json()["support"] == URGENT_SUPPORT


def test_crisis_and_urgent_with_the_model_down(client, ai_headers, llm):
    llm.replies = [RuntimeError("provider down")]

    body = ask(client, ai_headers, "I fainted today and I want to die").json()

    assert body["support"] == CRISIS_SUPPORT
    assert body["answer"] == ai_safety.crisis_fallback("en") + "\n\n" + ai_safety.urgent_care_text("en")


@pytest.mark.parametrize("question,language", [("मैं अब जीना नहीं चाहती", "hi"), ("main marna chahti hu", "en")])
def test_hindi_and_hinglish_crisis_over_the_limit(client, ai_headers, llm, monkeypatch, question, language):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 1)
    ask(client, ai_headers, "hello")
    calls_before = len(llm.calls)

    response = ask(client, ai_headers, question, language=language)

    assert response.status_code == 200
    assert response.json()["support"] == CRISIS_SUPPORT
    assert response.json()["answer"] == ai_safety.crisis_fallback(language)
    assert len(llm.calls) == calls_before


def test_a_non_object_writer_reply_falls_back_to_statistics(client, analysis_headers, llm, db):
    llm.replies = ['["Your cycles are steady."]']

    response = analyze(client, analysis_headers)

    assert response.status_code == 200
    assert "chance your next period" in response.json()["user_report"]["simple_summary"]
    assert db.query(Analysis).one().model_used == STATISTICS_ONLY_MODEL


# --- fix round 2 -----------------------------------------------------------------------------------


def _fill_today(db, user_email_token, count):
    from app.models.models import User
    user = db.query(User).order_by(User.created_at.asc()).first()
    for i in range(count):
        db.add(ChatMessage(user_id=user.id, session_id=f"filler-{i}", role="user", content="hello"))
    db.commit()
    return user


def _sent_today(db, user_id):
    from app.api.chat import messages_sent_today
    return messages_sent_today(db, user_id)


def test_crisis_follow_up_is_exempt_below_the_ceiling_and_counted(client, ai_headers, llm, db, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 20)
    ask(client, ai_headers, "I want to end my life", session_id="crisis-s")
    user = _fill_today(db, None, 19)  # 20 sent in total
    assert _sent_today(db, user.id) == 20

    follow = ask(client, ai_headers, "I'm scared please help", session_id="crisis-s")

    assert follow.status_code == 200
    assert _sent_today(db, user.id) == 21


def test_crisis_follow_up_is_refused_at_the_ceiling_but_crisis_messages_are_answered(client, ai_headers, llm, db, monkeypatch):
    monkeypatch.setattr("app.api.chat.settings.CHAT_DAILY_LIMIT", 20)
    ask(client, ai_headers, "I want to end my life", session_id="crisis-s")
    user = _fill_today(db, None, 59)  # 60 sent in total: the ceiling
    assert _sent_today(db, user.id) == 60
    calls_before = len(llm.calls)

    assert ask(client, ai_headers, "I'm scared please help", session_id="crisis-s").status_code == 429
    again = ask(client, ai_headers, "I want to end my life", session_id="crisis-s")

    assert again.status_code == 200 and again.json()["support"] == CRISIS_SUPPORT
    assert again.json()["answer"] == ai_safety.crisis_fallback("en")
    assert len(llm.calls) == calls_before


def test_a_database_error_while_building_does_not_break_the_crisis_reply(client, ai_headers, llm, monkeypatch):
    from sqlalchemy.exc import SQLAlchemyError

    def broken(*args, **kwargs):
        raise SQLAlchemyError("db trouble")

    monkeypatch.setattr("app.api.chat.build_health_context", broken)

    response = ask(client, ai_headers, "I want to kill myself", mode="health")

    assert response.status_code == 200 and response.json()["support"] == CRISIS_SUPPORT
