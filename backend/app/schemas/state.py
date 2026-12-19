from typing import Annotated, Literal
from typing_extensions import TypedDict
import operator


class TechStack(TypedDict, total=False):
    framework: str
    database: str
    orm: str
    auth: str
    docker: bool
    extras: list[str]


class RequirementAnalysis(TypedDict, total=False):
    project_type: str
    needs_crud: bool
    needs_auth: bool
    needs_payment: bool
    missing_info: list[str]
    summary: str


class PlanStep(TypedDict):
    step_number: int
    title: str
    description: str
    files: list[str]


class ReviewIssue(TypedDict, total=False):
    severity: Literal["low", "medium", "high"]
    file: str
    issue: str
    suggestion: str


class AgentState(TypedDict, total=False):
    # identity / input
    user_prompt: str
    thread_id: str
    owner: str                       # caller id that created the thread (never returned)

    # requirements phase
    requirements: RequirementAnalysis
    needs_clarification: bool

    # clarification / HITL phase
    recommended_stack: TechStack
    clarification_questions: list[str]
    user_stack: TechStack
    user_notes: str                  # free-text answers to clarification questions

    # planning phase
    project_name: str
    plan: list[PlanStep]

    # generation phase
    current_step_index: int          # next plan step to generate; == len(plan) when done
    generated_files: dict[str, str]
    project_path: str                # project folder name (relative to GENERATED_PROJECTS_DIR)

    # review phase
    review_passed: bool
    review_feedback: list[ReviewIssue]
    review_iteration: int
    review_exhausted: bool          # stopped at MAX_REVIEW_ITERATIONS without passing

    # control
    current_phase: str
    messages: Annotated[list[str], operator.add]
