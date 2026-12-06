"""Insights without the Hugging Face step: one provider call, the same response shape, an honest model_used."""
import json
from datetime import date, timedelta

import httpx
import pytest

from app.core.config import settings
from app.models.models import Analysis
from app.services.llm_service import STATISTICS_ONLY_MODEL, llm_service
from tests.test_analysis import add_periods, ai_user, analyze  # noqa: F401

RESPONSE_KEYS = {
    "id", "analysis_type", "llm_response", "medical_analysis", "user_report", "predictions", "health_insights",
    "risk_flags", "recommendations", "cycle_health_score", "avg_cycle_length", "cycle_std_deviation", "created_at",
}
REPORT_KEYS = {"simple_summary", "key_insights", "why_this_result", "recommendations", "what_to_expect",
               "when_to_see_doctor", "next_steps"}
EMPTY_MEDICAL_KEYS = {"clinical_findings", "risk_factors", "medical_recommendations", "urgency", "key_concerns",
                      "positive_indicators", "prediction_confidence", "uncertainty_note"}
REPORT = {
    "simple_summary": "Your cycles look steady.",
    "key_insights": ["About 28 days on average"],
    "recommendations": ["Keep logging"],
}


@pytest.fixture
def headers(ai_user, db):
    user, auth = ai_user
    today = date.today()
    add_periods(db, user, [today - timedelta(days=58), today - timedelta(days=30), today - timedelta(days=2)])
    return auth


@pytest.fixture
def writer(monkeypatch):
    async def fake(messages, **kwargs):
        return json.dumps(REPORT)

    monkeypatch.setattr(llm_service, "chat_completion", fake)


def test_model_used_is_the_chat_model_when_the_writer_answers(client, headers, writer, db, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_MODEL", "vendor/writer-1")

    assert analyze(client, headers).status_code == 200

    assert db.query(Analysis).one().model_used == "vendor/writer-1"


def test_model_used_is_statistics_only_when_the_provider_is_down(client, headers, db, monkeypatch):
    async def down(messages, **kwargs):
        raise RuntimeError("provider down")

    monkeypatch.setattr(llm_service, "chat_completion", down)

    response = analyze(client, headers)

    assert response.status_code == 200
    assert "chance your next period" in response.json()["user_report"]["simple_summary"]
    assert db.query(Analysis).one().model_used == STATISTICS_ONLY_MODEL == "statistics-only"


def test_prediction_analysis_is_statistics_only(client, headers, db):
    assert analyze(client, headers, "prediction").status_code == 200

    assert db.query(Analysis).one().model_used == "statistics-only"


def test_exactly_one_request_leaves_the_server_and_it_goes_to_the_chat_provider(client, headers, monkeypatch):
    hosts = []

    def handler(request):
        hosts.append(request.url.host)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(REPORT)}}]})

    def factory(**kwargs):
        return httpx.AsyncClient(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(llm_service, "_client_factory", factory)

    assert analyze(client, headers).status_code == 200

    assert hosts == ["api.groq.com"]


def test_response_shape_is_unchanged(client, headers, writer):
    body = analyze(client, headers).json()

    assert set(body) == RESPONSE_KEYS
    assert set(body["user_report"]) == REPORT_KEYS
    assert body["user_report"]["simple_summary"] == REPORT["simple_summary"]
    assert set(body["medical_analysis"]) == EMPTY_MEDICAL_KEYS
    assert body["medical_analysis"]["clinical_findings"] == [] and body["medical_analysis"]["urgency"] == "none"
    assert body["risk_flags"] == [] and body["health_insights"] == []
    stored = json.loads(body["llm_response"])
    assert "model_used" not in stored and "model_used" not in body
    assert {"medical_analysis", "user_report", "simple_summary", "prediction_range", "confidence_percentage"} <= set(stored)


def test_the_latest_endpoint_returns_the_same_shape(client, headers, writer):
    analyze(client, headers)

    body = client.get("/api/v1/analysis/latest/cycle_health", headers=headers).json()

    assert set(body) == RESPONSE_KEYS and set(body["user_report"]) == REPORT_KEYS
