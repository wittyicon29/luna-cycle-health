import base64
import hashlib
import ipaddress
import os
import re
from typing import FrozenSet, List, Literal, Optional, Union

from cryptography.fernet import Fernet
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_SECRET_KEY = "your-secret-key-change-in-production"
APP_VERSION = "1.0.0"

# Tele-MANAS, India's government mental-health helpline. The number and the description shown
# with it ("free, open 24 hours, in Hindi and English") must be RE-VERIFIED against an official
# source before launch (spec section 7, open item 2). This is the only place the number is
# written: the crisis prompt, the fixed crisis reply and the `support` object the chat API sends
# to the app (which builds its "Call" button from it) all read it from here.
TELE_MANAS_HELPLINE = "14416"

IPNetwork = Union[ipaddress.IPv4Network, ipaddress.IPv6Network]


def parse_networks(raw: str) -> List[IPNetwork]:
    """Comma-separated IPs/CIDRs -> networks; raises ValueError on a malformed entry."""
    return [ipaddress.ip_network(entry.strip(), strict=False) for entry in raw.split(",") if entry.strip()]


# The container healthcheck calls http://127.0.0.1:8000/health, so loopback names are always
# accepted by the trusted-host check in addition to ALLOWED_HOSTS.
ALWAYS_ALLOWED_HOSTS: FrozenSet[str] = frozenset({"localhost", "127.0.0.1", "::1"})
_HOSTNAME = re.compile(r"[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?")


def normalize_host(value: str) -> Optional[str]:
    """Host header (or ALLOWED_HOSTS entry) -> lower-case host without port or trailing dot.

    Handles bracketed IPv6 literals ("[::1]:8000" -> "::1", compressed form). Returns None for
    anything that is not a plain hostname / IP literal with an optional numeric port.
    """
    value = value.strip().lower()
    if not value:
        return None
    if value.startswith("["):
        end = value.find("]")
        if end == -1:
            return None
        rest = value[end + 1:]
        if rest and not (rest.startswith(":") and rest[1:].isdigit()) and rest != ":":
            return None
        try:
            return str(ipaddress.IPv6Address(value[1:end]))
        except ValueError:
            return None
    if value.count(":") > 1:  # bare IPv6 (config entries); a Host header must use brackets
        try:
            return str(ipaddress.IPv6Address(value))
        except ValueError:
            return None
    host, _, port = value.partition(":")
    if port and not port.isdigit():
        return None
    host = host.rstrip(".")
    return host if host and _HOSTNAME.fullmatch(host) else None


def parse_allowed_hosts(raw: str) -> Optional[FrozenSet[str]]:
    """ALLOWED_HOSTS -> allowed host names (plus loopback), or None for "no check" ("*" or empty).

    Raises ValueError for malformed entries; "*" must stand alone.
    """
    entries = [entry.strip() for entry in raw.split(",") if entry.strip()]
    if not entries:
        return None
    if "*" in entries:
        if len(entries) != 1:
            raise ValueError("ALLOWED_HOSTS: '*' must be the only entry")
        return None
    hosts = set()
    for entry in entries:
        host = normalize_host(entry) if "*" not in entry and "/" not in entry else None
        if host is None:
            raise ValueError("ALLOWED_HOSTS entries must be plain host names or IP addresses")
        hosts.add(host)
    return frozenset(hosts) | ALWAYS_ALLOWED_HOSTS


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql://luna:lunapass@localhost:5432/luna_db"
    # Connection pool (ignored for SQLite). Per process: size * gunicorn workers must fit max_connections.
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_RECYCLE_SECONDS: int = 1800
    SECRET_KEY: str = DEFAULT_SECRET_KEY
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    REDIS_URL: str = "redis://localhost:6379/0"
    # Not read by any code since the Hugging Face MedGemma call was removed. Kept so an existing
    # .env file that still sets them loads without an "extra inputs" error.
    HUGGINGFACE_API_KEY: str = ""
    MEDGEMMA_MODEL: str = ""
    # Chat and report-writing model: any OpenAI-compatible chat-completions API. The default is
    # Groq, as before. CHAT_API_KEY / CHAT_MODEL left empty fall back to GROQ_API_KEY / QWEN_MODEL,
    # the names used before the client became provider-neutral.
    CHAT_API_BASE_URL: str = "https://api.groq.com/openai/v1"
    CHAT_API_KEY: str = ""
    CHAT_MODEL: str = ""
    GROQ_API_KEY: str = ""
    QWEN_MODEL: str = "qwen/qwen3-32b"
    APP_ENV: str = "development"
    ALLOWED_ORIGINS: str = "http://localhost:3000"
    GOOGLE_ID_TOKEN_AUDIENCES: str = ""  # comma-separated Web client IDs accepted as the ID-token audience
    SMTP_SERVER: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_USE_TLS: bool = True
    SMTP_FROM_EMAIL: Optional[str] = None
    SMTP_FROM_NAME: str = "Luna Health"

    FRONTEND_URL: str = "http://localhost:3000"
    ENCRYPTION_KEYS: str = ""  # comma-separated Fernet keys, newest first
    RATE_LIMIT_ENABLED: bool = True
    # Unset/empty -> "memory" in development/testing, "redis" everywhere else (see validator).
    RATE_LIMIT_STORAGE: Optional[Literal["memory", "redis"]] = None
    # Comma-separated IPs/CIDRs of reverse proxies whose X-Forwarded-For is honoured. Empty = nobody.
    TRUSTED_PROXY_IPS: str = ""
    AUTH_RATE_LIMIT: str = "10/minute"
    CHAT_RATE_LIMIT: str = "10/minute"
    CHAT_DAILY_LIMIT: int = 20
    # Conversation history sent to the model with each chat message: at most this many earlier
    # turns of the same conversation (0 = none), and at most this many characters in total.
    CHAT_HISTORY_TURNS: int = 8
    CHAT_HISTORY_MAX_CHARS: int = 6000
    AI_REPORT_RATE_LIMIT: str = "10/minute"
    PRIVACY_POLICY_VERSION: str = "1.0"
    SUPPORT_EMAIL: str = ""

    BILLING_MODE: Literal["off", "test", "google"] = "off"
    GOOGLE_PLAY_PACKAGE_NAME: str = ""
    GOOGLE_PLAY_SERVICE_ACCOUNT_FILE: str = ""
    BILLING_PRODUCT_IDS: str = ""  # comma-separated Play subscription product ids
    BILLING_REVERIFY_AFTER_HOURS: int = 6
    BILLING_OUTAGE_GRACE_HOURS: int = 24
    # Key for account_token(); empty falls back to SECRET_KEY. Set it so a JWT SECRET_KEY
    # rotation does not change every user's Play obfuscated account id.
    BILLING_ACCOUNT_SECRET: str = ""

    # Logging. LOG_FORMAT unset/empty -> "console" in development/testing, "json" everywhere else.
    LOG_LEVEL: str = "INFO"
    LOG_FORMAT: Optional[Literal["json", "console"]] = None
    # Include tracebacks in logs (they can contain exception messages with user data). Debug only.
    LOG_TRACEBACKS: bool = False

    # Optional error reporting (Sentry-compatible). Empty DSN = off: sentry_sdk is never imported.
    SENTRY_DSN: str = ""
    SENTRY_TRACES_SAMPLE_RATE: float = 0.0
    SENTRY_ENVIRONMENT: str = ""  # empty -> APP_ENV

    # Comma-separated Host header values accepted (the public API domain; ports are ignored).
    # Empty = check off in development/testing; REQUIRED elsewhere ("*" explicitly allows any).
    # localhost/127.0.0.1/::1 are always allowed (container healthcheck).
    ALLOWED_HOSTS: str = ""
    # Largest accepted request body in bytes (Content-Length and streamed bytes); larger -> 413.
    MAX_REQUEST_BYTES: int = 1_048_576
    # AI provider timeouts in seconds (write 10 s and pool 5 s are fixed).
    AI_CONNECT_TIMEOUT: float = 5.0
    AI_READ_TIMEOUT: float = 45.0
    # Hard cap in seconds on one AI call including its retry (the read timeout is per chunk, so
    # this is what bounds a slowly trickling answer), and on a whole cycle analysis.
    AI_TOTAL_TIMEOUT: float = 50.0
    ANALYSIS_TOTAL_BUDGET: float = 80.0

    # hide_input_in_errors keeps SECRET_KEY / ENCRYPTION_KEYS / DATABASE_URL out of validation errors.
    model_config = SettingsConfigDict(env_file=".env", hide_input_in_errors=True)

    def _split_keys(self) -> List[str]:
        return [key.strip() for key in self.ENCRYPTION_KEYS.split(",") if key.strip()]

    @model_validator(mode="after")
    def _check_security_settings(self):
        # Only these two environments may use the derived-key fallback; anything else
        # (production, staging, typos, unset) gets the strict production checks.
        if self.APP_ENV not in ("development", "testing"):
            if self.SECRET_KEY == DEFAULT_SECRET_KEY or len(self.SECRET_KEY) < 32:
                raise ValueError(
                    "SECRET_KEY must be a random value of at least 32 characters in production"
                )
            if not self._split_keys():
                raise ValueError("ENCRYPTION_KEYS must be set in production")
            for name in ("SMTP_SERVER", "SMTP_USER", "SMTP_PASSWORD", "SUPPORT_EMAIL"):
                if not getattr(self, name):
                    raise ValueError(f"{name} must be set in production")
            # Starlette's CORSMiddleware with allow_credentials=True echoes ANY Origin for '*'.
            if any(entry.strip() == "*" for entry in self.ALLOWED_ORIGINS.split(",")):
                raise ValueError(
                    "ALLOWED_ORIGINS must list explicit origins in production ('*' is only allowed in development and testing)"
                )
            if not any(entry.strip() for entry in self.ALLOWED_HOSTS.split(",")):
                raise ValueError(
                    "ALLOWED_HOSTS must be set in production (the public API domain, or '*' to allow any host)"
                )
        parse_allowed_hosts(self.ALLOWED_HOSTS)  # raises ValueError for malformed entries
        for key in self._split_keys():
            Fernet(key)  # raises ValueError for malformed keys
        return self

    @field_validator("ALGORITHM")
    @classmethod
    def _check_algorithm(cls, value):
        # Access tokens are HMAC-signed with SECRET_KEY; any other algorithm would either fail
        # at runtime or misuse the secret. The value is not echoed.
        if value != "HS256":
            raise ValueError("ALGORITHM must be HS256")
        return value

    @field_validator("RATE_LIMIT_STORAGE", mode="before")
    @classmethod
    def _blank_storage_is_unset(cls, value):
        return None if isinstance(value, str) and not value.strip() else value

    @model_validator(mode="after")
    def _check_rate_limit_settings(self):
        if self.RATE_LIMIT_STORAGE is None:
            self.RATE_LIMIT_STORAGE = "memory" if self.APP_ENV in ("development", "testing") else "redis"
        if self.RATE_LIMIT_STORAGE == "redis" and not self.REDIS_URL:
            raise ValueError("REDIS_URL must be set when RATE_LIMIT_STORAGE=redis")
        parse_networks(self.TRUSTED_PROXY_IPS)  # raises ValueError for malformed entries
        return self

    @field_validator("LOG_FORMAT", mode="before")
    @classmethod
    def _blank_log_format_is_unset(cls, value):
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("LOG_LEVEL", mode="before")
    @classmethod
    def _check_log_level(cls, value):
        level = str(value).strip().upper()
        if level not in ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"):
            raise ValueError("LOG_LEVEL must be DEBUG, INFO, WARNING, ERROR or CRITICAL")
        return level

    @model_validator(mode="after")
    def _default_log_format(self):
        if self.LOG_FORMAT is None:
            self.LOG_FORMAT = "console" if self.APP_ENV in ("development", "testing") else "json"
        return self

    @field_validator("SENTRY_TRACES_SAMPLE_RATE")
    @classmethod
    def _check_traces_sample_rate(cls, value):
        if not 0.0 <= value <= 1.0:  # also rejects NaN
            raise ValueError("SENTRY_TRACES_SAMPLE_RATE must be between 0 and 1")
        return value

    @property
    def sentry_environment(self) -> str:
        return self.SENTRY_ENVIRONMENT.strip() or self.APP_ENV

    @field_validator("MAX_REQUEST_BYTES")
    @classmethod
    def _check_max_request_bytes(cls, value):
        if value < 1:
            raise ValueError("MAX_REQUEST_BYTES must be positive")
        return value

    @field_validator("AI_CONNECT_TIMEOUT", "AI_READ_TIMEOUT", "AI_TOTAL_TIMEOUT", "ANALYSIS_TOTAL_BUDGET")
    @classmethod
    def _check_ai_timeouts(cls, value):
        if not value > 0:  # also rejects NaN
            raise ValueError("AI timeouts must be positive")
        return value

    @field_validator("CHAT_API_BASE_URL")
    @classmethod
    def _check_chat_api_base_url(cls, value):
        value = value.strip().rstrip("/")
        if not value:
            return "https://api.groq.com/openai/v1"  # CHAT_API_BASE_URL= in .env means "the default"
        if not re.fullmatch(r"https?://[^\s/]+(/\S*)?", value):
            raise ValueError("CHAT_API_BASE_URL must be an http(s) URL")
        if "@" in value.split("://", 1)[1].split("/", 1)[0]:
            raise ValueError("CHAT_API_BASE_URL must not contain credentials")
        return value

    @model_validator(mode="after")
    def _check_chat_provider(self):
        # User messages and health data travel to this URL: plain http only on a developer machine.
        if self.APP_ENV not in ("development", "testing") and not self.CHAT_API_BASE_URL.startswith("https://"):
            raise ValueError("CHAT_API_BASE_URL must use https outside development and testing")
        return self

    @field_validator("CHAT_HISTORY_TURNS", "CHAT_HISTORY_MAX_CHARS")
    @classmethod
    def _check_chat_history(cls, value):
        if value < 0:
            raise ValueError("Chat history limits cannot be negative")
        return value

    @property
    def chat_api_key(self) -> str:
        key = self.CHAT_API_KEY.strip()
        if key:
            return key
        # The old Groq key is only ever sent to Groq, never to a provider the operator switched to.
        return self.GROQ_API_KEY if self.CHAT_API_BASE_URL == "https://api.groq.com/openai/v1" else ""

    @property
    def chat_model(self) -> str:
        return self.CHAT_MODEL.strip() or self.QWEN_MODEL

    @property
    def chat_completions_url(self) -> str:
        return f"{self.CHAT_API_BASE_URL}/chat/completions"

    @property
    def allowed_hosts(self) -> Optional[FrozenSet[str]]:
        """Accepted host names, or None when the trusted-host check is off ('*' or empty)."""
        return parse_allowed_hosts(self.ALLOWED_HOSTS)

    @property
    def trusted_proxies(self) -> List[IPNetwork]:
        return parse_networks(self.TRUSTED_PROXY_IPS)

    @property
    def billing_product_ids(self) -> List[str]:
        return [p.strip() for p in self.BILLING_PRODUCT_IDS.split(",") if p.strip()]

    @model_validator(mode="after")
    def _check_billing_settings(self):
        if self.BILLING_MODE == "test" and self.APP_ENV not in ("development", "testing"):
            raise ValueError("BILLING_MODE=test is only allowed when APP_ENV is development or testing")
        if self.BILLING_MODE == "google":
            if not self.GOOGLE_PLAY_PACKAGE_NAME:
                raise ValueError("GOOGLE_PLAY_PACKAGE_NAME must be set when BILLING_MODE=google")
            if not self.billing_product_ids:
                raise ValueError("BILLING_PRODUCT_IDS must be set when BILLING_MODE=google")
            path = self.GOOGLE_PLAY_SERVICE_ACCOUNT_FILE
            if not path or not os.path.isfile(path) or not os.access(path, os.R_OK):
                raise ValueError("GOOGLE_PLAY_SERVICE_ACCOUNT_FILE must point to a readable file when BILLING_MODE=google")
        return self

    @property
    def encryption_key_list(self) -> List[bytes]:
        keys = self._split_keys()
        if keys:
            return [key.encode() for key in keys]
        # Development/testing fallback only (other environments are rejected above).
        digest = hashlib.sha256(self.SECRET_KEY.encode()).digest()
        return [base64.urlsafe_b64encode(digest)]


settings = Settings()
