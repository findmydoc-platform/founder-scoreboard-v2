import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { useOwnProfileSettingsCommands } from "../hooks/use-own-profile-settings-commands";
import { defaultFilters } from "../model/profile-settings-view-model";
import type { Profile, ProfileUiPreference } from "@/lib/types";
import { ProfileSettingsOverview } from "./profile-settings-overview";

const profile = { id: "profile-a", name: "Ada", focus: "Gespeicherter Fokus", color: "#64748b", platformRole: "founder", notificationsEnabled: true } as Profile;
const preference: ProfileUiPreference = { profileId: profile.id, defaultWorkspace: "planning", planningFilters: { ...defaultFilters(), risk: "critical" }, createdAt: "before", updatedAt: "before" };
const initial = { ...emptyPlanningShellState, profiles: [profile], profileUiPreferences: [preference] };
function Fixture({ lost = false, foreign = false, waitForSave }: { lost?: boolean; foreign?: boolean; waitForSave?: () => Promise<void> }) {
  const [counts] = useState(() => ({ writes: 0, reads: 0 }));
  const createBundle = () => createPlanningState({ userId: "account-a", initialData: initial, initialWorkspace: "profile", adapter: {
    saveTask: async () => ({ task: {} }),
    readWorkspace: async () => { counts.reads++; return { data: { ...initial, profiles: [{ ...profile, focus: foreign ? "Fremder Fokus" : profile.focus }], profileUiPreferences: [{ ...preference, updatedAt: "background" }] }, coverage:{profiles:"complete",profileUiPreferences:"complete",notificationPreferences:"complete"} }; },
    saveOwnProfileSettings: async patch => { counts.writes++; await waitForSave?.(); if (lost) throw new Error("Antwort verloren"); return { profile: { ...profile, ...patch.profilePatch }, uiPreference: { ...preference, ...patch.uiPreferences, updatedAt: "saved" }, notificationPreferences: [] }; },
  } });
  const [bundle, setBundle] = useState(createBundle);
  const data = useSyncExternalStore(bundle.planning.subscribe, bundle.internal.getSnapshot, bundle.internal.getSnapshot);
  const [error, setSaveError] = useState("");
  const { saveOwnProfileSettings } = useOwnProfileSettingsCommands({ planningState: bundle.planning, currentProfile: profile, setSaveError });
  return <div className="p-4"><p role="status">{error}</p><p>Writes: {counts.writes}; reads: {counts.reads}</p><button onClick={() => setBundle(createBundle())}>Sitzung ersetzen</button><button onClick={() => { void bundle.planning.refreshWorkspace("profile"); }}>Hintergrund laden</button><ProfileSettingsOverview planningState={bundle.planning} currentProfile={data.profiles[0] || profile} data={data} pending={false} source="supabase" onSaveOwnProfileSettings={saveOwnProfileSettings} /></div>;
}
const meta = { title: "Features/Profile/ProfileSettingsOverview", component: Fixture, parameters: { layout: "fullscreen" } } satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;
export const DelayedColorConflictKeepsTheNextSelection: Story = {
  play: async ({ mount, userEvent }) => {
    const request = Promise.withResolvers<void>();
    const canvas = await mount(<Fixture waitForSave={() => request.promise} />);
    await userEvent.click(canvas.getByRole("button", { name: "Mint, frei" }));
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await userEvent.click(canvas.getByRole("button", { name: "Lila, frei" }));
    request.reject(Object.assign(new Error("Farbe schon vergeben"), { status: 409, code: "profile_color_conflict" }));
    await expect(await canvas.findByText("Writes: 1; reads: 1")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Lila, aktuell ausgewählt" })).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeEnabled();
    await expect(canvas.queryByText(/Diese Profilfarbe ist nicht mehr verfügbar/)).not.toBeInTheDocument();
  },
};
export const DelayedConfirmationOnlyAppliesToSubmittedChanges: Story = {
  play: async ({ mount, userEvent }) => {
    const request = Promise.withResolvers<void>();
    const canvas = await mount(<Fixture waitForSave={() => request.promise} />);
    const input = canvas.getByRole("textbox", { name: "Fokus" });
    await userEvent.clear(input);
    await userEvent.type(input, "Projekt A");
    const save = canvas.getByRole("button", { name: "Speichern" });
    await userEvent.click(save);
    await userEvent.type(input, " und B");
    request.resolve();
    await waitFor(() => expect(save).toBeEnabled());
    await expect(input).toHaveValue("Projekt A und B");
    await expect(canvas.getByText("Ungespeicherte Änderungen")).toBeVisible();
    await expect(canvas.queryByText("Gespeichert.")).not.toBeInTheDocument();
    await userEvent.click(save);
    await expect(await canvas.findByText("Gespeichert.")).toBeVisible();
    await expect(canvas.getByText("Writes: 2; reads: 0")).toBeVisible();
  },
};
export const CleanFormAdoptsTheLoadedFocusAndItsEditingBasis: Story = {
  args: { foreign: true },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Fokus" });
    await userEvent.click(canvas.getByRole("button", { name: "Hintergrund laden" }));
    await expect(input).toHaveValue("Fremder Fokus");
    await expect(canvas.queryByText("Ungespeicherte Änderungen")).not.toBeInTheDocument();
    await userEvent.type(input, " ergänzt");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(await canvas.findByText("Gespeichert.")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
  },
};

export const RevertingWhileSavingKeepsTheOriginalTextAsANewEdit: Story = {
  play: async ({ mount, userEvent }) => {
    const request = Promise.withResolvers<void>();
    const canvas = await mount(<Fixture waitForSave={() => request.promise} />);
    const input = canvas.getByRole("textbox", { name: "Fokus" });
    await userEvent.type(input, " ergänzt");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await userEvent.clear(input);
    await userEvent.type(input, profile.focus!);
    request.resolve();
    await expect(await canvas.findByText("Ungespeicherte Änderungen")).toBeVisible();
    await expect(input).toHaveValue(profile.focus);
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeEnabled();
  },
};

export const KeepsLocalDraftWhenPreferencesRefresh: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox");
    await userEvent.clear(input);
    await userEvent.type(input, "Mein Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Hintergrund laden" }));
    await expect(input).toHaveValue("Mein Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByText("Gespeichert.")).toBeVisible();
    await expect(canvas.getByRole("textbox")).toHaveValue("Mein Entwurf");
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
  },
};
export const KeepsUnconfirmedInputAndChecksWithoutReplay: Story = {
  args: { lost: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.clear(canvas.getByRole("textbox"));
    await userEvent.type(canvas.getByRole("textbox"), "Nicht bestätigter Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await expect(canvas.getByText("Speicherung unklar")).toBeVisible();
    await expect(canvas.getByRole("textbox")).toHaveValue("Nicht bestätigter Entwurf");
    await userEvent.click(canvas.getByText("Abgesendete Angaben"));
    await expect(canvas.getByText("Nicht bestätigter Entwurf", { selector: "dd" })).toBeVisible();
    await expect(canvas.queryByText("profilePatch")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Aktuellen Stand prüfen" }));
    await expect(canvas.getByText("Profil geprüft. Ob die Änderungen gespeichert wurden, bleibt unklar.")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeDisabled();
  },
};

export const RequiresConsciousSaveAfterOverlappingRefresh: Story = {
  args: { foreign: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.clear(canvas.getByRole("textbox"));
    await userEvent.type(canvas.getByRole("textbox"), "Mein Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Hintergrund laden" }));
    await expect(canvas.getByRole("textbox")).toHaveValue("Mein Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByText("Fremder Fokus")).toBeVisible();
    await expect(canvas.getByText("Kanban", { exact: true, selector: "dd" })).toBeVisible();
    await expect(canvas.queryByText("planning", { exact: true })).not.toBeInTheDocument();
    await expect(canvas.getByText("Kritisch", { selector: "dd" })).toBeVisible();
    await expect(canvas.queryByText("changes_requested", { exact: true })).not.toBeInTheDocument();
    await expect(canvas.getByText("Writes: 0; reads: 2")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await expect(canvas.getByRole("textbox")).toHaveValue("Mein Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Erneut speichern" }));
    await expect(canvas.getByText("Gespeichert.")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 2")).toBeVisible();
  },
};

export const ReplacesEditingContextWithTheOwner: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.clear(canvas.getByRole("textbox"));
    await userEvent.type(canvas.getByRole("textbox"), "Alter Sitzungsentwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Sitzung ersetzen" }));
    await expect(canvas.getByRole("textbox")).toHaveValue("Gespeicherter Fokus");
    await userEvent.clear(canvas.getByRole("textbox"));
    await userEvent.type(canvas.getByRole("textbox"), "Neuer Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByText("Gespeichert.")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 0")).toBeVisible();
  },
};
