from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from ai_workflow.api.deps import ReadinessChecker
from ai_workflow.api.routes import health, workflow_generate
from ai_workflow.config.settings import Settings, load_settings, require_service_role
from ai_workflow.health.checks import check_readiness
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.registry import build_runtime_registry


def create_app(
    settings: Settings | None = None,
    *,
    readiness_checker: ReadinessChecker | None = None,
    provider_factory: ProviderFactory | None = None,
) -> FastAPI:
    resolved_settings = settings or load_settings()
    require_service_role(resolved_settings, "execution-api")
    checker = readiness_checker or check_readiness

    def _build_provider_factory() -> ProviderFactory:
        if provider_factory is not None:
            return provider_factory
        return ProviderFactory(
            registry=resolved_settings.provider_registry(),
            env_keys=resolved_settings.known_api_keys(),
            fake_llm=resolved_settings.fake_llm,
            fake_image=resolved_settings.fake_image,
            default_chat_provider=resolved_settings.chat_routing_provider,
            default_chat_base_url=resolved_settings.chat_base_url_override,
            default_image_provider=resolved_settings.image_provider,
            default_image_base_url=resolved_settings.image_base_url_override,
        )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.settings = resolved_settings
        app.state.readiness_checker = checker
        app.state.registry = build_runtime_registry(
            contracts_root=resolved_settings.contracts_root,
            strict_catalog=False,
        )
        factory = _build_provider_factory()
        app.state.provider_factory = factory
        try:
            yield
        finally:
            if provider_factory is None:
                await factory.aclose()

    app = FastAPI(title="AI Workflow Execution Engine", lifespan=lifespan)
    app.state.settings = resolved_settings
    app.state.readiness_checker = checker
    app.include_router(health.router)
    app.include_router(workflow_generate.router)
    return app
