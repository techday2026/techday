import pytest
from fastapi.testclient import TestClient

from app import auth
from app.auth import AuthSettings, issue_token, token_is_valid
from app.main import create_app


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(auth, "FAILED_LOGIN_DELAY_SECONDS", 0)
    return TestClient(create_app())


def test_protected_route_requires_login(client: TestClient) -> None:
    assert client.get("/api/v1/ping").status_code == 401
    assert client.get("/api/v1/auth/session").status_code == 401


def test_wrong_password_is_rejected(client: TestClient) -> None:
    res = client.post("/api/v1/auth/login", json={"password": "nope"})
    assert res.status_code == 401
    assert auth.COOKIE_NAME not in res.cookies


def test_empty_password_is_invalid_input(client: TestClient) -> None:
    assert client.post("/api/v1/auth/login", json={"password": ""}).status_code == 422


def test_login_then_logout(client: TestClient) -> None:
    res = client.post("/api/v1/auth/login", json={"password": "test-password"})
    assert res.status_code == 200
    assert res.json() == {"authenticated": True}
    cookie = res.headers["set-cookie"]
    assert "HttpOnly" in cookie and "Path=/api" in cookie and "SameSite=lax" in cookie

    assert client.get("/api/v1/auth/session").json() == {"authenticated": True}
    assert client.get("/api/v1/ping").status_code == 200

    assert client.post("/api/v1/auth/logout").status_code == 204
    assert client.get("/api/v1/ping").status_code == 401


def test_forged_or_expired_token_is_rejected() -> None:
    settings = AuthSettings(password="p", secret=b"s" * 32, cookie_secure=True)
    token = issue_token(settings, now=1_000)
    assert token_is_valid(settings, token, now=1_001)
    assert not token_is_valid(settings, token, now=1_000 + auth.SESSION_TTL_SECONDS)
    other = AuthSettings(password="p", secret=b"x" * 32, cookie_secure=True)
    assert not token_is_valid(other, token, now=1_001)
    assert not token_is_valid(settings, "garbage", now=1_001)


def test_missing_password_fails_fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("APP_PASSWORD")
    with pytest.raises(RuntimeError, match="APP_PASSWORD"):
        create_app()


def test_short_session_secret_fails_fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SESSION_SECRET", "short")
    with pytest.raises(RuntimeError, match="SESSION_SECRET"):
        create_app()
