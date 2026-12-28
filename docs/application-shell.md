# Application header and context

The application-shell feature owns one global composition for Planning workspaces, Profile, Administration, Releases and full-page Planning Items. Hosts supply an area label, optional supporting text and local controls or return navigation. Item and release titles stay in their content. `ApplicationContextBar` owns the common contextual layout; each workspace keeps its own selection, permissions and commands.

`ApplicationHeader` accepts the narrow `ApplicationHeaderProps` contract. It composes curated links, calendar, notifications, Help, GitHub and account in that order. The Standard header groups links, calendar, Help and GitHub in the phone `Mehr` menu. Navigation, area, notifications and account remain directly reachable. Focus is the only reduced variant and contains the area, exit and account controls. Leaving Focus restores the Standard controls and existing workspace state.

The account menu stays mounted for the same user across screen sizes and Focus mode changes. It reads the login mode once and skips the Workspace account check in legacy mode. The account check distinguishes a missing Google link from a failed lookup. Its result leaves the profile and sign-out actions in place. Switching between phone and desktop layouts preserves the notification dialog and its keyboard focus. A user change discards any pending account response.

When a tab becomes visible and receives focus, the header shares one current administrator access check. A new explicit check can supersede an earlier result. Closing the page invalidates pending checks and prevents late redirects. A failed check cannot cancel a confirmed revocation.

## Navigation

`ApplicationNavigation.navigate` performs an already approved departure. Hosts with an editor also supply `requestNavigation(continueNavigation)`, using their existing discard decision when the draft is dirty. The continuation returns `void` for immediate departures or `Promise<void>` for asynchronous preparation. The Item discard guard blocks further editing until an asynchronous continuation settles, including departures that start with a clean draft. A clean draft needs no confirmation; synchronous navigation remains immediate. The guard announces its pending status in the modal, with both decisions and Escape disabled during that departure. The common runtime requests at most one discard decision and navigates once after approval. Staying does not run the continuation. Account, Team, Help and Notification Center departures use this runtime.

Header notifications always resolve through `notificationTarget` to a full page. The discard decision precedes the seen command. The header and Notification Center share the last navigation choice. Only a saved command for that choice can navigate while the original view and session remain active. Selecting a card or a sidebar destination supersedes an earlier choice. Actual links preserve supported queries, anchors and native modified targets. Item cards and lists retain their own detail-panel workflow. Safe detail return handling remains with the host.

## Data lifetime and authority

The root `PlanningStateProvider` retains accepted data and in-flight operations across host changes. The header reuses that owner and its existing read and command ports. It does not add credential clients, pollers or an authorization policy. Independent slots retain loading, confirmed-empty, failed and denied states. Account replacement and session end clear protected data and reject delayed results. Server-rendered Release content is withheld when that authority ends.

Team, Profile, Events and Tools accept the server result for a prepared navigation only when the account, session revision, original deadline and acting profile still match. Calendar and curated link slots keep their own read order and expiry. A hidden header waits for visibility before it requests missing slots. A later denial takes precedence over earlier successes.

The Decision Log orders server and browser results by the server’s request start time. An older result cannot reverse a newer one. After access is denied, only a successful new authorized request can restore entries. The Administration host loads the directory once after the page verifies access. If the GitHub connection check fails, opening the sync queue retries that check.

The notification preview applies dismissals immediately. A rejected dismissal restores only its row and shows the reason there until the preview closes. If the response is lost, the change remains unconfirmed and the user can check it without repeating the write. Concurrent changes share one refresh per visible area after the final response. The bell uses an exact server count. Details are in the [Planning read contracts](planning-item-read-contracts.md).

`ApplicationHeaderLifecycle.calendarProfiles` is an optional independent protected calendar identity slot. Release calendar identities must never hydrate the full business profiles used by Team and Profile. The calendar mounts and requests data only when opened. Reopening it reuses current weeks. A denial stops automatic retries. Publication, date, week, timezone and error semantics belong to the existing workweek module.

## Menus and help

Opening `Mehr` focuses its first item on the next animation frame. Keyboard navigation starts after that visible focus has entered the menu. Home, End, arrows and Escape retain their menu behavior. Dialogs opened from the menu receive focus and return it to the visible `Mehr` trigger on close. Account and notification dialogs retain their own focus return.

Loading screens use the destination heading and reserve space for its actions or tabs. Dialog cleanup returns focus only when the user has not moved it elsewhere. Repositioning a filter popover preserves focus in the current field.

Help can resume an explicit tour through the Planning route. An explicit request takes priority over the automatic updates gallery. The coordinator checks the current release window when a tour starts or resumes, discards invalid saved progress and uses visible targets at each viewport.

Credential verification and per-action authorization remain governed by [the credential contract](credential-verification.md). Item operations and type eligibility remain governed by [the Planning Item UI contract](planning-item-ui.md) and [the Task GitHub projection decision](adr/0001-deep-task-github-projection.md).
