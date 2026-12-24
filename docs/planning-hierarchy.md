# Founder Scoreboard Planning Hierarchy

## Canonical structure

```text
Epic
└── Initiative
    └── Deliverable
        └── Sub-Issue
```

`tasks` is the active source for all four item types. `parent_task_id` is the canonical direct-parent relation. Placement applies only to Deliverables.

## Item boundaries

### Epic

An Epic is a strategic goal across Initiatives. It has an owner, optional target date and strategic working status. It has no approval or GitHub workflow.

### Initiative

An Initiative is an outcome brief that may belong to an Epic. It carries target date, priority, owner, strategy and RACI assignments. Only Initiatives use approval states: `draft`, `proposed`, `approved`, and `rejected`. Approval requires an Epic, exactly one Accountable and at least one Responsible. CEO and Deputy can decide approval.

Changing the direct Epic of an approved Initiative resets it to `proposed` and increments its approval revision. Its work status and children remain unchanged.

### Deliverable

A Deliverable can stand alone or belong to an Initiative. It has an owner, priority, workstream, optional target date, brief, evidence links and GitHub projection. New Deliverables enter the Backlog. Placement is independent of working status and priority. A Deliverable can move to the Board before its Initiative is approved.

The working statuses are `Offen`, `In Arbeit`, `Blockiert`, and `Erledigt`. Closing requires a current valid evidence link or linked pull request on the Deliverable or an active direct Sub-Issue. FounderOps records the selected URL, source item and completion time in the activity history. Reopening and closing again checks current evidence. A completed Deliverable must be reopened before moving to Backlog.

### Sub-Issue

A Sub-Issue is a work step under an active Deliverable. It has its own working status and can have an owner, optional context and GitHub projection. It has no independent approval, priority, placement or completion evidence requirement. Its working statuses match Deliverables.

## UI model

Backlog contains strategic hierarchy and Deliverables with Backlog placement. Sub-Issues remain accessible through their Deliverable. CEO and Deputy can move Deliverables between Backlog and Board and manage priority and rank. A Founder can move their own Deliverables under the applicable ownership rule.

Kanban shows Board-placed Deliverables in four columns: `Offen`, `In Arbeit`, `Blockiert`, and `Erledigt`. The last column initially displays up to 20 cards. Search covers all matching completed cards, and further pages remain available. No age-based deletion or archive is implied. Returning a card to Backlog preserves its status and rank.

Parent and child statuses are independent. Direct-child progress excludes deeper descendants.

## GitHub boundary

FounderOps remains the source of truth. GitHub projection is available only for Deliverables and Sub-Issues. Epics and Initiatives have no GitHub sync button, badge, repository field, queue/outbox entry, warning, notification, GitHub comment import, or GitHub attachment.

For a Sub-Issue, the next explicit GitHub sync replaces the native parent relationship after its Deliverable parent changes.

## Migration compatibility

Historical Milestone and Package links resolve through `planning_item_historical_links` to canonical items. The current UI and API use Epic and Initiative identities.
