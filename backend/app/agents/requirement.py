from pydantic import BaseModel, Field

from app.llm.gemini import invoke_structured
from app.schemas.state import AgentState
from app.utils.context import new_boundary, untrusted_notice, wrap


class RequirementOutput(BaseModel):
    project_type: str = Field(
        description="Type of backend project, e.g. ecommerce, blog, crm"
    )
    needs_crud: bool
    needs_auth: bool
    needs_payment: bool
    missing_info: list[str] = Field(
        default_factory=list,
        description="Missing technical decisions like framework, database, ORM, docker",
    )
    summary: str
    needs_clarification: bool = Field(
        description="True if important technical choices are still missing"
    )


REQUIREMENT_PROMPT = """
You are a senior backend engineer analyzing project requirements.

{notice}

User request:
{user_prompt}

Analyze the request and identify:
1. Project type
2. Whether CRUD is needed
3. Whether authentication is likely needed
4. Whether payment integration is likely needed
5. What technical details are still missing

If framework, database, ORM, auth method, or deployment approach are not specified,
set needs_clarification=true and list them in missing_info.
"""


async def requirement_agent(state: AgentState) -> dict:
    b = new_boundary()
    result = await invoke_structured(
        RequirementOutput,
        REQUIREMENT_PROMPT.format(
            notice=untrusted_notice(b),
            user_prompt=wrap("USER_REQUEST", state["user_prompt"], b),
        ),
    )

    return {
        "requirements": result.model_dump(),
        "needs_clarification": result.needs_clarification,
        "current_phase": "requirement_done",
        "messages": [f"Requirement analysis complete: {result.summary}"],
    }
