"""What the model may suggest doing, and cannot do.

**These look like tools to a model and are not tools here.** They are declared alongside the
real ones so a model has a way to say *and here is what I would do about it* — and when it names
one, the loop stops and hands the name and the arguments back. Nothing in this runtime dispatches
them, and there is nothing they could be dispatched to: `app.ai.tools` resolves a name to a
Postgres function, and no name here appears in that registry.

**The whitelist that matters is in `apps/web`**, which maps a name to a domain function,
validates the arguments with the same schema the screen's own form uses, and calls it when a
person presses the button — under that person's session, so every capability check is the
ordinary one. A name this file invents and that whitelist does not know is a recorded
refusal rather than a dispatch, which is what lets the two sides disagree safely and is why this
list needs no version.

**Four entries, and it grows one per slice with a screen behind it.** A mapping over the domain
layer would be the abstraction with no caller this repository refuses everywhere, and here it has
a second cost: every action is a sentence in a prompt, and a model given nine plausible ones
chooses worse than one given the one that fits.

**Why rescheduling is the first.** It is the action the runtime-boundary rule already reasoned about for automations,
and the reasoning carries: it asserts an instant rather than searching for one, so nothing here
is a second `freeWindows`, and the exclusion constraint decides whether it lands. A
refusal is a row somebody reads.
"""

from __future__ import annotations

from app.ai import Tool

RESCHEDULE_WORK_ITEM = Tool(
    name="propose_reschedule",
    description=(
        "Suggest moving one job to a different time. This does not move it: the person you are "
        "answering sees the suggestion and decides.\n\n"
        "work_item_id must be an id you have seen in a tool result in this conversation — never "
        "a description of the job. If you do not have the id, find it first: work_at_risk lists "
        "jobs that have overrun or have nobody assigned, and schedule_ahead lists what is booked "
        "from today onwards. A suggestion naming a job in words is thrown away and nobody sees "
        "it.\n\n"
        "Give the exact start and end you mean, as instants including the offset."
    ),
    schema={
        "type": "object",
        "properties": {
            "work_item_id": {"type": "string", "description": "The job to move."},
            "starts_at": {"type": "string", "description": "New start, ISO 8601 with a zone."},
            "ends_at": {"type": "string", "description": "New end, ISO 8601 with a zone."},
            "because": {
                "type": "string",
                "description": "One sentence for the person deciding, in their own terms.",
            },
        },
        "required": ["work_item_id", "starts_at", "ends_at", "because"],
        "additionalProperties": False,
    },
    # Deliberately empty: there is no function, and `app.ai.loop` treats a name from this list as
    # a stopping point rather than something to call. A string here would be a way to make one of
    # these executable by accident.
    function="",
)

# The shared Calendar is the screen behind this one (ADR-065). The person who presses the button is
# the event's creator; the event records that the assistant proposed it. It names no assignee:
# creating and assigning are two decisions, and assignment needs its own permission.
PROPOSE_CALENDAR_EVENT = Tool(
    name="propose_calendar_event",
    description=(
        "Suggest adding one event to this business's shared calendar, such as a meeting or an "
        "appointment. This does not add it: the person you are answering sees the suggestion and "
        "decides. It is not for jobs or CRM tasks, which have their own records.\n\n"
        "Give the exact start and end you mean, as instants including the offset, and the "
        "workspace the event belongs to."
    ),
    schema={
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "What the event is, in a few words."},
            "starts_at": {"type": "string", "description": "Start, ISO 8601 with a zone."},
            "ends_at": {"type": "string", "description": "End, ISO 8601 with a zone."},
            "workspace": {
                "type": "string",
                "enum": ["crm", "communications", "marketing", "support", "field", "finance", "automations", "ai", "studio"],
                "description": "The workspace the event belongs to. field is Work.",
            },
            "notes": {"type": "string", "description": "Optional notes for the event."},
            "because": {
                "type": "string",
                "description": "One sentence for the person deciding, in their own terms.",
            },
        },
        "required": ["title", "starts_at", "ends_at", "workspace", "because"],
        "additionalProperties": False,
    },
    function="",
)

# Work is the screen behind this one. The person reviews the draft in the Agent, chooses the type and
# starting stage it is filed under, may edit it, and approves; the Work item is then created under
# their own permission, once (`approve_agent_work_item`). Nothing here names a type to file it under:
# that is a choice the business makes, and a model guessing it is the ambiguity the review resolves.
PROPOSE_WORK_ITEM = Tool(
    name="propose_work_item",
    description=(
        "Suggest one Work item for the person to review and approve, such as a cleanup task that "
        "follows from what you found. This does not create it: the person sees the draft, can edit "
        "or cancel it, and decides.\n\n"
        "type_ids lists the Work types the task is about, by the ids you saw in a tool result in "
        "this conversation, never by name. Steps are short checks the person will tick off. The "
        "completion criterion says how they will know it is done. Suggest investigation and a "
        "decision, never deleting or changing a type."
    ),
    schema={
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "A short title for the Work item."},
            "description": {"type": "string", "description": "Two or three sentences on what to look at and why."},
            "type_ids": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Ids of the Work types this task is about.",
            },
            "steps": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Up to five short checks, in order.",
            },
            "completion_criterion": {"type": "string", "description": "One sentence: what done looks like."},
            "because": {
                "type": "string",
                "description": "One sentence for the person deciding, in their own terms.",
            },
        },
        "required": ["title", "description", "type_ids", "completion_criterion", "because"],
        "additionalProperties": False,
    },
    function="",
)

# Contacts and Leads are the screens behind this one (Mark as…). The application counts who the
# suggestion covers when it is made, shows that number beside it, and refuses to carry it out if the
# number has changed since: nothing here can say how many.
PROPOSE_CONTACT_CLASSIFICATION = Tool(
    name="propose_contact_classification",
    description=(
        "Suggest marking contacts as leads, prospects or customers, setting their lead temperature, or "
        "both. This does not change them: the person you are answering sees how many contacts it covers "
        "and decides.\n\n"
        "Say who in one of three ways. contact_ids: ids you saw in a tool result, or the id of the record "
        "the person has open. Filters: the same ones you gave find_contacts, which cover everyone who "
        "matches and not only the rows you saw. everyone: true, only when the person plainly asked for "
        "every contact. When they say 'these contacts' with a filtered list open, use that list's filters. "
        "If you cannot tell who they mean, ask.\n\n"
        "mark_as and set_temperature are what they become. lifecycle and temperature are filters: what "
        "they are now."
    ),
    schema={
        "type": "object",
        "properties": {
            "mark_as": {"type": "string", "enum": ["lead", "prospect", "customer"], "description": "What to mark them."},
            "set_temperature": {"type": "string", "enum": ["unrated", "cold", "warm", "hot"], "description": "The lead temperature to give them."},
            "contact_ids": {"type": "array", "items": {"type": "string"}, "description": "Particular contacts, by id."},
            "search": {"type": "string", "description": "Part of a name, email or phone number."},
            "contact_type": {"type": "string", "enum": ["person", "company", "unspecified"]},
            "lifecycle": {"type": "string", "enum": ["lead", "prospect", "customer", "unclassified"], "description": "What they are marked now."},
            "temperature": {"type": "string", "enum": ["unrated", "cold", "warm", "hot"], "description": "Their lead temperature now."},
            "industry": {"type": "string", "description": "Part of the industry, such as 'roof'."},
            "province": {"type": "string", "description": "As stored, usually two letters, such as ON."},
            "website": {"type": "string", "enum": ["with", "without"], "description": "Whether a website is recorded."},
            "needs_review": {"type": "boolean", "description": "True for contacts not yet classified."},
            "everyone": {"type": "boolean", "description": "True only for every active contact."},
            "because": {
                "type": "string",
                "description": "One sentence for the person deciding, in their own terms.",
            },
        },
        "required": ["because"],
        "additionalProperties": False,
    },
    function="",
)

ACTIONS: tuple[Tool, ...] = (RESCHEDULE_WORK_ITEM, PROPOSE_CALENDAR_EVENT, PROPOSE_WORK_ITEM, PROPOSE_CONTACT_CLASSIFICATION)

# A public visitor may ask for a person, but must never be handed an operational action or a
# private-data tool.  This is still an *action proposal*, not a magic phrase interpreted by a
# web route: the deployment decides whether it is available and Communications records it.
ESCALATE_TO_HUMAN = Tool(
    name="escalate_to_human",
    description=(
        "Request a human follow-up when the visitor asks for one, needs account-specific help, "
        "or the public information cannot answer safely. Do not promise a response time."
    ),
    schema={
        "type": "object",
        "properties": {"because": {"type": "string", "description": "Brief reason for the handoff."}},
        "required": ["because"],
        "additionalProperties": False,
    },
    function="",
)

PUBLIC_ACTIONS: tuple[Tool, ...] = (ESCALATE_TO_HUMAN,)


def action_named(name: str) -> Tool | None:
    for action in ACTIONS:
        if action.name == name:
            return action
    return None
