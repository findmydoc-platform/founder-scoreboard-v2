# Planning attention signals

Execution is retired as a visible workspace. Planning shows compact signals computed from existing item data. Legacy Focus data remains compatible without restoring an execution workspace.

## Navigation

- `/execution`, `/sprint` and `/reviews` redirect to Planning. Historical item links resolve to the canonical item detail.
- Workspace navigation is path based. Retired saved workspace modes resolve to Planning.
- No separate review queue, sprint workspace or focus history is displayed.

## Signals

`TaskAttentionSignal` is a view model, not stored workflow state. Supported signals identify a missing owner, a missing blocker, waiting on an open dependency, a failed GitHub sync, or missing acceptance criteria. The server supplies signal IDs from the complete authorized basis for the selected items.

Planning cards show compact signals and quick filters. Text labels provide meaning independently of color. A signal does not grant permission to edit an item or complete it. Deliverable completion checks current evidence in the write transaction.

See [Planning Item UI](planning-item-ui.md) for interaction and [Planning hierarchy](planning-hierarchy.md) for item boundaries.
