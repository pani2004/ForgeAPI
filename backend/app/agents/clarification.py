import json

from pydantic import BaseModel, Field

from app.llm.gemini import invoke_structured
from app.schemas.state import AgentState
from app.utils.context import new_boundary, untrusted_notice, wrap


class StackRecommendation(BaseModel):
    framework: str
    database: str
    orm: str
    auth: str
    docker: bool
    extras: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)


CLARIFICATION_PROMPT = """
You are a senior backend engineer recommending a production-ready stack.

{notice}

User request:
{user_prompt}

Requirement analysis:
{requirements}

Recommend the best default stack for this project.
- Keep every technology the user explicitly named (framework, language, database, ORM, auth,
  deployment); only fill in what they left open.
- {questions_rule}
"""


async def clarification_agent(state: AgentState) -> dict:
    needs_clarification = bool(state.get("needs_clarification"))
    b = new_boundary()

    result = await invoke_structured(
        StackRecommendation,
        CLARIFICATION_PROMPT.format(
            notice=untrusted_notice(b),
            user_prompt=wrap("USER_REQUEST", state["user_prompt"], b),
            requirements=wrap("ANALYSIS", json.dumps(state.get("requirements", {}), indent=2), b),
            questions_rule=(
                "Also write 3-5 short questions about the open choices, for the human approving the stack."
                if needs_clarification
                else "Return an empty questions list."
            ),
        ),
    )

    recommended_stack = {
        "framework": result.framework,
        "database": result.database,
        "orm": result.orm,
        "auth": result.auth,
        "docker": result.docker,
        "extras": result.extras,
    }

    # If no clarification is needed (user prompt was specific enough),
    # auto-accept the recommended stack so the planner always has a stack to work with.
    if not needs_clarification:
        return {
            "recommended_stack": recommended_stack,
            "user_stack": recommended_stack,
            "clarification_questions": [],
            "current_phase": "clarification_done",
            "messages": ["Stack inferred from prompt. Proceeding to planning."],
        }

    return {
        "recommended_stack": recommended_stack,
        "clarification_questions": result.questions[:5],
        "current_phase": "awaiting_human_approval",
        "messages": ["Stack recommended. Waiting for human approval."],
    }
