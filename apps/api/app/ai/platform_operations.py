"""Registered administrative checks through the same application service as human commands."""
from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID, uuid4, uuid5

import httpx

from app.ai import Tool, ToolCall, ToolResult
from app.ai.loop import ToolRecord
from app.ai.tools import PLATFORM_TOOLS
from app.core.config import ProviderOperationsSettings
from app.errors import DomainError
from app.services.providers.checks import check_actor, execute_check


@dataclass
class PlatformOperations:
    settings: ProviderOperationsSettings = field(repr=False)
    token: str = field(repr=False)
    organization_id: str
    tools: tuple[Tool, ...]
    request_scope: UUID = field(default_factory=uuid4)

    def run(self, tool: Tool, call: ToolCall):
        arguments = {}
        try:
            if tool not in self.tools or tool not in PLATFORM_TOOLS:
                raise DomainError("That operational tool was not offered.")
            account_id = call.arguments.get("account_id")
            if account_id is not None:
                # Never retain arbitrary model strings, tokens or instructions as an identifier.
                account_id = str(UUID(account_id))
                arguments["account_id"] = account_id
            result = execute_check(self.settings, token=self.token, organization_id=self.organization_id,
                operation=tool.application_operation, account_id=account_id, trigger="agent",
                request_id=str(uuid5(self.request_scope, f"{call.reference}:{call.name}:{account_id}")))
            if tool.application_operation in {"verify", "reconcile"}:
                # Join the ordinary Agent run trace to its completed event receipt.
                arguments["request_id"] = result["requestId"]
            # History uses the same evidence as the UI, bounded for model context.
            for event in result.get("history", []):
                evidence = event.get("result")
                if evidence:
                    event["result"] = {key: value for key, value in evidence.items() if key in {
                        "operation", "outcome", "conclusion", "checkedAt", "error", "counts", "findingsTotal", "unmanagedTotal", "unmanagedOpenTotal", "scope"}}
                    event["result"]["findings"] = evidence.get("findings", [])[:10]
            rows = result.get("accounts") if "accounts" in result else result.get("history") if "history" in result else [result]
            return ToolResult(call=call, rows=rows), ToolRecord(tool=call.name, arguments=arguments, rows=len(rows))
        except (ValueError, TypeError, AttributeError):
            error = "A valid account identifier is required."
        except DomainError as refusal:
            error = str(refusal)
        return ToolResult(call=call, error=error), ToolRecord(tool=call.name, arguments=arguments, rows=0, error=error)


def platform_operations_for(settings, *, token: str, organization_id: str, configuration: dict) -> PlatformOperations | None:
    if settings is None:
        return None
    # Configured agents retain their published tool policy; platform authority adds no agent grant.
    granted = set((configuration.get("configuration") or {}).get("tools") or [])
    tools = PLATFORM_TOOLS if not configuration else tuple(tool for tool in PLATFORM_TOOLS if tool.name in granted)
    if not tools:
        return None
    try:
        check_actor(settings, token=token, organization_id=organization_id)
    except (DomainError, RuntimeError, httpx.HTTPError):
        return None
    return PlatformOperations(settings=settings, token=token, organization_id=organization_id, tools=tools)
