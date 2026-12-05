"""
predev_api - Python client for the Pre.dev Architect API

Generate comprehensive software specifications using AI.
"""

from .agent import AgentClient
from .client import (
    AlternativeTechStackItemApi,
    CodingAgentMilestone,
    CodingAgentSpecJson,
    CodingAgentStory,
    CodingAgentSubTask,
    HelpfulLink,
    HumanSpecJson,
    HumanSpecMilestone,
    HumanSpecStory,
    HumanSpecSubTask,
    PredevAPI,
    SpecCoreFunctionality,
    SpecEnrichedTechStackItem,
    SpecGraph,
    SpecGraphEdge,
    SpecGraphNode,
    SpecPersona,
    SpecResponse,
    SpecRole,
    SpecTechStackItem,
    ZippedDocsUrl,
)
from .exceptions import (
    AuthenticationError,
    BatchTooLargeError,
    InsufficientCreditsError,
    PredevAPIError,
    QueueFullError,
    RateLimitError,
    SubscriptionRequiredError,
    exception_for_code,
)

__version__ = "1.2.0"
__all__ = [
    "AgentClient",
    "AlternativeTechStackItemApi",
    "AuthenticationError",
    "BatchTooLargeError",
    "CodingAgentMilestone",
    "CodingAgentSpecJson",
    "CodingAgentStory",
    "CodingAgentSubTask",
    "HelpfulLink",
    "HumanSpecJson",
    "HumanSpecMilestone",
    "HumanSpecStory",
    "HumanSpecSubTask",
    "InsufficientCreditsError",
    "PredevAPI",
    "PredevAPIError",
    "QueueFullError",
    "RateLimitError",
    "SpecCoreFunctionality",
    "SpecEnrichedTechStackItem",
    "SpecGraph",
    "SpecGraphEdge",
    "SpecGraphNode",
    "SpecPersona",
    "SpecResponse",
    "SpecRole",
    "SpecTechStackItem",
    "SubscriptionRequiredError",
    "ZippedDocsUrl",
    "exception_for_code",
]
