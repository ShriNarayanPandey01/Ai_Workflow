from __future__ import annotations

import hmac
from collections.abc import Awaitable, Callable

from fastapi import Depends, Header, HTTPException, Request, status

from ai_workflow.config.settings import Settings
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.registry import RuntimeRegistry

ReadinessChecker = Callable[[Settings], Awaitable[tuple[bool, dict[str, str]]]]


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_readiness_checker(request: Request) -> ReadinessChecker:
    return request.app.state.readiness_checker


def get_registry(request: Request) -> RuntimeRegistry:
    return request.app.state.registry


def get_provider_factory(request: Request) -> ProviderFactory:
    return request.app.state.provider_factory


def verify_internal_auth(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    expected = settings.internal_auth_token
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal auth token is not configured on execution-api",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing internal bearer token",
        )
    supplied = authorization.removeprefix("Bearer ").strip()
    if not hmac.compare_digest(supplied, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal bearer token",
        )
