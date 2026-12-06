"""The provider-neutral chat client: where it posts, what it sends, and thinking-text stripping."""
import asyncio

import httpx
import pytest

from app.core.config import Settings, settings
from app.services import llm_service as llm_module
from app.services.llm_service import AIEmptyResponseError, LLMService, strip_thinking


def make_service(handler):
    seen = []

    def transport(request):
        seen.append(request)
        return handler(request)

    def factory(**kwargs):
        return httpx.AsyncClient(transport=httpx.MockTransport(transport), **kwargs)

    return LLMService(client_factory=factory), seen


def reply(content):
    return lambda request: httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


MESSAGES = [
    {"role": "system", "content": "be kind"},
    {"role": "user", "content": "first"},
    {"role": "assistant", "content": "hello"},
    {"role": "user", "content": "second"},
]


# --- settings --------------------------------------------------------------------------------------


def test_defaults_keep_groq_and_the_old_variable_names():
    s = Settings(_env_file=None, GROQ_API_KEY="gsk_old", QWEN_MODEL="qwen/qwen3-32b")
    assert s.CHAT_API_BASE_URL == "https://api.groq.com/openai/v1"
    assert s.chat_completions_url == "https://api.groq.com/openai/v1/chat/completions"
    assert s.chat_api_key == "gsk_old"
    assert s.chat_model == "qwen/qwen3-32b"


def test_new_names_win_over_the_old_ones():
    s = Settings(_env_file=None, GROQ_API_KEY="gsk_old", QWEN_MODEL="old-model",
                 CHAT_API_BASE_URL="https://llm.example.com/v1/", CHAT_API_KEY="new-key", CHAT_MODEL="new-model")
    assert s.chat_completions_url == "https://llm.example.com/v1/chat/completions"  # trailing slash dropped
    assert s.chat_api_key == "new-key"
    assert s.chat_model == "new-model"


@pytest.mark.parametrize("bad", ["api.groq.com/openai/v1", "ftp://llm.example.com", "https://", "https://a b",
                                 "https://user:pw@llm.example.com/v1", "https://token@llm.example.com"])
def test_base_url_must_be_an_http_url(bad):
    with pytest.raises(ValueError):
        Settings(_env_file=None, CHAT_API_BASE_URL=bad)


def test_plain_http_is_refused_in_production():
    production = dict(
        APP_ENV="production", SECRET_KEY="x" * 40, ENCRYPTION_KEYS="", SMTP_SERVER="smtp.example.com",
        SMTP_USER="u", SMTP_PASSWORD="p", SUPPORT_EMAIL="support@example.com", ALLOWED_HOSTS="api.example.com",
        ALLOWED_ORIGINS="https://app.example.com",
    )
    from cryptography.fernet import Fernet

    production["ENCRYPTION_KEYS"] = Fernet.generate_key().decode()
    assert Settings(_env_file=None, **production).CHAT_API_BASE_URL.startswith("https://")
    with pytest.raises(ValueError):
        Settings(_env_file=None, **production, CHAT_API_BASE_URL="http://llm.internal:8000/v1")
    assert Settings(_env_file=None, APP_ENV="development", CHAT_API_BASE_URL="http://localhost:11434/v1")


# --- the request -----------------------------------------------------------------------------------


def test_posts_the_messages_to_the_configured_provider(monkeypatch):
    monkeypatch.setattr(settings, "CHAT_API_BASE_URL", "https://llm.example.com/v1")
    monkeypatch.setattr(settings, "CHAT_API_KEY", "key-123")
    monkeypatch.setattr(settings, "CHAT_MODEL", "some/model")
    service, seen = make_service(reply("fine"))

    assert asyncio.run(service.chat_completion(MESSAGES, max_tokens=321)) == "fine"

    (request,) = seen
    assert str(request.url) == "https://llm.example.com/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer key-123"
    import json

    body = json.loads(request.content)
    assert body == {"model": "some/model", "messages": MESSAGES, "temperature": 0.7, "max_tokens": 321}


def test_out_of_the_box_it_still_calls_groq_with_the_old_settings(monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "gsk_old")
    service, seen = make_service(reply("fine"))

    asyncio.run(service.chat_completion(MESSAGES))

    (request,) = seen
    assert str(request.url) == "https://api.groq.com/openai/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer gsk_old"
    import json

    body = json.loads(request.content)
    assert body["model"] == "qwen/qwen3-32b" and body["max_tokens"] == 2048


def test_the_old_groq_key_is_never_sent_to_another_provider(monkeypatch):
    monkeypatch.setattr(settings, "CHAT_API_BASE_URL", "https://llm.example.com/v1")
    monkeypatch.setattr(settings, "CHAT_API_KEY", "")
    monkeypatch.setattr(settings, "GROQ_API_KEY", "gsk_old")
    assert settings.chat_api_key == ""
    service, seen = make_service(reply("fine"))
    asyncio.run(service.chat_completion(MESSAGES))
    (request,) = seen
    assert "gsk_old" not in request.headers["authorization"]
    assert request.headers["authorization"] == "Bearer "  # same unconfigured behaviour as an empty key today


def test_groq_key_fallback_applies_only_to_the_default_url():
    assert Settings(_env_file=None, GROQ_API_KEY="gsk_old").chat_api_key == "gsk_old"
    other = Settings(_env_file=None, GROQ_API_KEY="gsk_old", CHAT_API_BASE_URL="https://llm.example.com/v1")
    assert other.chat_api_key == ""


# --- thinking text ---------------------------------------------------------------------------------


@pytest.mark.parametrize("raw,expected", [
    ("Plain answer", "Plain answer"),
    ("<think>step one\nstep two</think>Final answer", "Final answer"),
    ("<think>a</think>\n\nFirst.\n<think>b</think> Second.", "First.\n Second."),
    ("<THINK>shouting</THINK>ok", "ok"),
    ("<think >spaced</think >ok", "ok"),
    ("Answer first <think>trailing thought</think>", "Answer first"),
    ("<think>ran out of tokens while thinking", ""),
    ("Answer, then <think>an unfinished thought", "Answer, then"),
    ("cut-off thought</think>The answer", "The answer"),
    ("  padded  ", "padded"),
    ("", ""),
    ("Use a <thinking cap> today", "Use a <thinking cap> today"),
])
def test_strip_thinking(raw, expected):
    assert strip_thinking(raw) == expected


@pytest.mark.parametrize("raw", [None, 5, ["<think>x</think>y"], {"content": "x"}])
def test_strip_thinking_of_a_non_string_is_empty(raw):
    assert strip_thinking(raw) == ""


def test_the_client_returns_the_answer_without_thinking_text():
    service, _ = make_service(reply("<think>private reasoning</think>Here is the answer."))
    assert asyncio.run(service.chat_completion(MESSAGES)) == "Here is the answer."


@pytest.mark.parametrize("handler", [
    reply("<think>only thinking, never closed"),
    reply("<think>only thinking</think>   "),
    reply(""),
    reply(None),
    lambda request: httpx.Response(200, json={"choices": []}),
    lambda request: httpx.Response(200, json={"error": "odd shape"}),
])
def test_an_empty_answer_is_a_failure_and_logs_the_class_name_only(handler, caplog):
    service, _ = make_service(handler)
    with pytest.raises(AIEmptyResponseError):
        asyncio.run(service.chat_completion(MESSAGES))
    assert "LLM call failed: AIEmptyResponseError" in caplog.text
    assert "private" not in caplog.text and "second" not in caplog.text


def test_no_provider_name_is_hard_coded_in_the_client():
    import inspect

    source = inspect.getsource(llm_module)
    assert "api.groq.com" not in source
    assert "call_qwen" not in source


@pytest.mark.parametrize("blank", ["", "   "])
def test_blank_base_url_means_the_groq_default(blank):
    s = Settings(_env_file=None, CHAT_API_BASE_URL=blank)
    assert s.CHAT_API_BASE_URL == "https://api.groq.com/openai/v1"
