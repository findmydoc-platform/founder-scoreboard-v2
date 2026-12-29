# Feature UI

- Clear protected client state on sign-out or session replacement.
- Reuse `CustomSelect` and `CustomDatePicker` when their behavior fits. Native controls are fine when sufficient.
- Follow the [table filtering contract](../../docs/table-filtering.md). If a table becomes hard to use at narrower widths, keep the same actions and data in a stacked view.
- For new or materially changed Planning consumers, update the [read inventory and evidence](../../docs/planning-item-read-contracts.md).
