from typing import Any

from langgraph.types import interrupt
from pydantic import ValidationError

from app.schemas.stack import CustomStack
from app.schemas.state import AgentState

_MAX_NOTES = 2000


def parse_decision(decision: Any, recommended: dict) -> tuple[dict | None, str, str]:
    """
    Interpret a resume payload. Returns (stack, source, error); stack is None when invalid.

    Accepted shapes:
      {"use_recommended": true}
      {"use_recommended": false, "custom_stack": {...}}
      {"custom_stack": {...}}            # use_recommended omitted → custom
    Optional "notes": free-text answers to the clarification questions.
    """
    if not isinstance(decision, dict):
        return None, "", "Resume value must be an object"

    custom = decision.get("custom_stack")
    use_recommended = decision.get("use_recommended")
    if use_recommended is None:
        use_recommended = custom is None

    if use_recommended:
        if custom is not None:
            return None, "", "Send either use_recommended=true or a custom_stack, not both"
        if not recommended:
            return None, "", "No recommended stack is available; send a custom_stack"
        return dict(recommended), "recommended", ""

    if custom is None:
        return None, "", "custom_stack is required when use_recommended is false"
    try:
        return CustomStack.model_validate(custom).model_dump(), "custom", ""
    except ValidationError as exc:
        return None, "", f"Invalid custom_stack: {exc.error_count()} validation error(s)"


async def human_approval_agent(state: AgentState) -> dict:
    """
    Pause the graph with interrupt() until a valid stack decision arrives.
    On each resume, interrupt() returns the payload from Command(resume=...); an invalid
    payload re-interrupts with the reason, so the graph never proceeds without a stack.
    """
    recommended = state.get("recommended_stack", {})
    message = "Approve or customize the recommended tech stack"

    while True:
        decision = interrupt(
            {
                "type": "stack_approval",
                "message": message,
                "recommended_stack": recommended,
                "clarification_questions": state.get("clarification_questions", []),
                "requirements": state.get("requirements", {}),
            }
        )
        stack, source, error = parse_decision(decision, recommended)
        if stack is not None:
            break
        message = error

    notes = decision.get("notes") if isinstance(decision.get("notes"), str) else ""
    requirements = {**state.get("requirements", {}), "needs_clarification": False}

    return {
        "user_stack": stack,
        "user_notes": notes.strip()[:_MAX_NOTES],
        "requirements": requirements,
        "needs_clarification": False,
        "current_phase": "human_approved",
        "messages": [
            "Human approved the recommended stack. Continuing to planning."
            if source == "recommended"
            else f"Human chose a custom stack ({stack['framework']}). Continuing to planning."
        ],
    }
