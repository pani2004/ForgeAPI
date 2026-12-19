from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

RequiredText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
OptionalText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]


class CustomStack(BaseModel):
    """A human-supplied tech stack. Used by the API and re-validated in the approval node."""

    model_config = ConfigDict(extra="forbid")

    framework: RequiredText
    database: OptionalText = ""
    orm: OptionalText = ""
    auth: OptionalText = ""
    docker: bool = False
    extras: list[RequiredText] = Field(default_factory=list, max_length=20)
