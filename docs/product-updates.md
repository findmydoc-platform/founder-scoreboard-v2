# Product Update Gallery

FounderOps explains user-visible changes inside the product with a lightweight screenshot gallery. Unseen entries open once per profile and browser. The complete gallery remains available from the existing help menu under **Was ist neu**.

## Release rule

Every production deployment with new or materially expanded user-visible functionality must:

1. Add or extend an entry in `src/features/product-updates/model/product-updates.json`.
2. Add at least one current screenshot under `public/product-updates/<update-id>/`.
3. Explain the visible change and user benefit in short, non-technical German copy.
4. Add a dedicated, focused Driver.js tour and connect it through the update-level `featureTourId`.
5. Set `expiresAt` to 30 days after `releasedAt` by default and never more than 60 days after `releasedAt`.

Bug fixes, maintenance, copy changes, visual polish, minor UI or UX improvements, and purely operational changes do not create a gallery entry. They must not reuse an old update ID to reopen stale product news.

For new or expanded user-facing functionality, review the registry, screenshot, expiry, and linked tour together. Removal-only UI changes, bug fixes, maintenance, copy changes, visual polish, and minor UI or UX improvements do not require a classification file.

## Entry contract

- Use a stable update ID in the form `YYYY-MM-DD-short-name`.
- Keep the newest update first.
- Automatic selection, explicit tour requests and saved tour progress use the same release and expiry dates. Both IDs must match. A tour without a `productUpdateId` is independent of the gallery.
- Remove expired gallery records, their dedicated tours and images after checking for other consumers. Keep release examples independent of the gallery.
- Set one unique `featureTourId` per update and add the same update ID as `productUpdateId` on its tour definition.
- Keep the tour as short as practical and guide the user to the changed interaction. The **Lass dich leiten** action must work from every slide.
- Show the update in the gallery and help menu from the start of the UTC day in `releasedAt` through the end of the UTC day in `expiresAt`.
- Use one slide per coherent visible change. Several changes from the same deployment may share one update entry.
- Use screenshots of the relevant product UI, without private addresses, credentials, tokens, or sensitive founder data.
- Use a descriptive German `alt` text.
- Keep slide titles short and descriptions below 280 characters.
- Capture the desktop view at 1440 by 900 when practical. Add another slide only when the mobile behavior materially differs.

## Required Driver.js tour

The gallery and Driver.js serve different purposes. The gallery explains the change with screenshots. The required tour then shows where to click. Set `featureTourId` on the update and add a matching, dedicated tour in `src/features/product-tours/model/feature-tour-registry.ts`. Reusing one tour across several product updates is not allowed.

The update acknowledgement is intentionally local and profile-scoped. This keeps the feature lightweight, avoids schema coupling, and lets new update IDs queue independently if several releases have not yet been viewed. Expired entries are filtered before unseen-state selection and manual opening.

Changing profile closes the old gallery and cancels a queued tour. A tour that crosses workspaces may resume only for the requesting profile and destination. Leaving the original view cancels pending target lookups. Reopening the gallery cancels a tour that has not started yet.
