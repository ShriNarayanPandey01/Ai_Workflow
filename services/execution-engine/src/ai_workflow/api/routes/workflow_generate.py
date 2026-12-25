from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from ai_workflow.api.deps import (
    get_provider_factory,
    get_registry,
    get_settings,
    verify_internal_auth,
)
from ai_workflow.config.settings import Settings
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.registry import RuntimeRegistry
from ai_workflow.runtime.workflow_generator import (
    ChatTurn,
    WorkflowGenerateRequestData,
    WorkflowGenerationError,
    WorkflowGenerator,
)

router = APIRouter(
    prefix="/internal/v1/workflows",
    tags=["workflow-generator"],
    dependencies=[Depends(verify_internal_auth)],
)


class ChatMessageIn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class GenerateWorkflowIn(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    workflow_id: UUID
    workflow_name: str = Field(default="Untitled Workflow", max_length=255)
    history: list[ChatMessageIn] = Field(default_factory=list, max_length=20)
    provider: str | None = None
    model: str | None = None
    current_definition: dict[str, Any] | None = None
    validation_errors: list[dict[str, Any]] | None = None


class GenerateWorkflowOut(BaseModel):
    reply: str
    summary: str
    stages: list[str]
    definition: dict[str, Any] | None
    provider: str
    model: str
    usage: dict[str, int]


@router.post("/generate", response_model=GenerateWorkflowOut)
async def generate_workflow(
    payload: GenerateWorkflowIn,
    settings: Settings = Depends(get_settings),
    registry: RuntimeRegistry = Depends(get_registry),
    provider_factory: ProviderFactory = Depends(get_provider_factory),
) -> GenerateWorkflowOut:
    generator = WorkflowGenerator(
        registry=registry,
        provider_factory=provider_factory,
        default_chat_provider=settings.chat_routing_provider,
        default_chat_model=settings.chat_model_id,
    )
    try:
        result = await generator.generate(
            WorkflowGenerateRequestData(
                message=payload.message,
                workflow_id=payload.workflow_id,
                workflow_name=payload.workflow_name,
                history=[ChatTurn(role=m.role, content=m.content) for m in payload.history],
                provider=payload.provider,
                model=payload.model,
                current_definition=payload.current_definition,
                validation_errors=payload.validation_errors,
            )
        )
    except WorkflowGenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Workflow generation provider failed: {type(exc).__name__}",
        ) from exc

    return GenerateWorkflowOut(
        reply=result.reply,
        summary=result.summary,
        stages=result.stages,
        definition=result.definition,
        provider=result.provider,
        model=result.model,
        usage=result.usage,
    )
