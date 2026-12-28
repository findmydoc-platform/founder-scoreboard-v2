import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { FmdQuickLinksOverview } from "./fmd-quick-links-overview";
import { FmdToolQuickLinks } from "../molecules/fmd-tool-quick-links";
import { useFmdToolCommands } from "../hooks/use-fmd-tool-commands";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { emptyPlanningHeaderData, projectHeaderQuickLinks, readyHeaderSlot } from "@/lib/planning-header-data";
import type { FmdTool, Profile } from "@/lib/types";
import type { BrowserApiClient } from "@/lib/browser-api-client";
import type { FmdToolDraft, FmdToolMetadataDraft, FmdToolPreviewImageUpload } from "../model/fmd-tools";
const profile: Profile = { id: "member", name: "Teammitglied", platformRole: "founder", orgRole: "Founder", githubLogin: "member", color: "#2563eb" };
const initial: FmdTool = { id: "tool-1", name: "Founder-Werkzeug", category: "tool", kind: "Werkzeuge", description: "Ein bestätigtes Werkzeug", url: "https://tools.example.test/", owner: "Team", status: "active", isCurated: true, previewImageUrl: "", previewImageSource: "none", sortOrder: 10, updatedAt: "r1" };
const image: FmdToolPreviewImageUpload = { imageUrl: "/api/tools/preview-image?path=quicklinks%2F2099-01-01%2F123-preview.png", source: "manual" };
type Scenario = "saved" | "rejected" | "unknown" | "metadata" | "metadata-failure" | "conflict" | "lost-upload" | "held-upload" | "held-metadata" | "overlapping-conflicts" | "held-save" | "first-read" | "held-metadata-save";
function transport(scenario: Scenario) {
  let finishUpload!: (value: FmdToolPreviewImageUpload) => void, finishMetadata!: (value: FmdToolMetadataDraft) => void;
  let releaseResponse!: () => void;
  const heldResponse = new Promise<void>(resolve => { releaseResponse = resolve; });
  const tools = scenario === "overlapping-conflicts" ? [initial, { ...initial, id: "tool-2", name: "Zweites Werkzeug", sortOrder: 20 }] : [initial];
  const state = { tools, heldResponse, releaseResponse, writes: 0, uploads: 0, reads: 0, metadataReads: 0,
    metadata: async () => { state.metadataReads++; if (scenario === "metadata-failure") return null; if (scenario === "held-metadata" || scenario === "held-metadata-save") return new Promise<FmdToolMetadataDraft>(resolve => { finishMetadata = resolve; }); return scenario === "metadata" ? { title: "Metadaten-Titel", description: "Beschreibung aus Metadaten", imageUrl: "", siteName: "Tool" } : { title: "", description: "", imageUrl: "", siteName: "" }; },
    upload: async () => { state.uploads++; if (scenario === "lost-upload") throw new Error("Upload-Antwort verloren"); if (scenario === "held-upload") return new Promise<FmdToolPreviewImageUpload>(resolve => { finishUpload = resolve; }); return image; },
    write: async (draft: FmdToolDraft, basis?: FmdTool) => {
      state.writes++;
      if (scenario === "held-save" || scenario === "held-metadata-save") await heldResponse;
      if (scenario === "rejected") throw Object.assign(new Error("Link abgelehnt"), { status: 422 });
      if (scenario === "unknown") throw new Error("Speicherantwort verloren");
      if (scenario === "overlapping-conflicts" && basis?.updatedAt === "r1") throw Object.assign(new Error("Version changed"), { status: 409, code: "tool_version_conflict" });
      if (scenario === "conflict" && basis?.updatedAt === "r1") { state.tools = [{ ...initial, name: "Fremder Serverstand", updatedAt: "foreign" }]; throw Object.assign(new Error("Version changed"), { status: 409, code: "tool_version_conflict" }); }
      const tool = { ...initial, ...draft, id: basis?.id || "created", updatedAt: "r2" }; state.tools = [...state.tools.filter(item => item.id !== tool.id), tool]; return { tool };
    },
    completeUpload: () => finishUpload(image), completeMetadata: () => finishMetadata({ title: "Verspäteter Titel", description: "Verspätete Beschreibung", imageUrl: image.imageUrl, siteName: "" }),
  }; return state;
}
const transports = new Map<Scenario, ReturnType<typeof transport>>();
function CoordinatedTools({ scenario = "saved" }: { scenario?: Scenario }) {
  const [server] = useState(() => { const value = transport(scenario); transports.set(scenario, value); return value; });
  const [owner] = useState(() => createPlanningState({ userId: "tools-story", initialWorkspace: scenario === "first-read" ? "planning" : "tools", initialData: { ...emptyPlanningShellState, fmdTools: scenario === "first-read" ? [] : server.tools }, initialHeaderData: { ...emptyPlanningHeaderData, quickLinks: readyHeaderSlot(projectHeaderQuickLinks(server.tools)) }, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => { if (scenario === "first-read") await server.heldResponse; return null; }, createTool: draft => server.write(draft), updateTool: (basis, draft) => server.write(draft, basis), uploadToolPreview: server.upload,
    readTools: async () => {
      server.reads++;
      if (scenario === "overlapping-conflicts") await server.heldResponse;
      const tools = scenario === "overlapping-conflicts" ? server.tools.map(tool => ({ ...tool, name: tool.name + " aktuell", updatedAt: "r2" })) : server.tools;
      return { tools, completeness: "complete" };
    }, readHeader: async () => ({ ...emptyPlanningHeaderData, quickLinks: readyHeaderSlot(projectHeaderQuickLinks(server.tools)) }),
  } }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const [error, setSaveError] = useState(""), [open, setOpen] = useState(false), [show, setShow] = useState(true);
  const apiClient: BrowserApiClient = { requestJson: async <T,>() => { const metadata = await server.metadata(); return { response: new Response(null, { status: metadata ? 200 : 503 }), body: { metadata } as T }; }, requestForm: async () => { throw new Error("Unused fixture form transport"); }, requestBlob: async () => { throw new Error("Unused fixture blob transport"); } };
  const commands = useFmdToolCommands({ apiClient, planningState: owner.planning, currentProfile: profile, setSaveError });
  return <main className="min-h-screen p-4"><h1>Links im gemeinsamen Planning-Zustand</h1><p>Writes: {server.writes}</p><p>Uploads: {server.uploads}</p><p>Tools: {data.fmdTools.length}</p>
    <div className="flex justify-end"><FmdToolQuickLinks quickLinks={owner.planning.header().data.quickLinks} open={open} onToggle={() => setOpen(value => !value)} /></div>
    <button onClick={() => setShow(value => !value)}>Bereich wechseln</button><button onClick={() => owner.internal.sessionChanged("replacement")}>Konto wechseln</button>
    {scenario === "first-read" && <>
      <button onClick={() => void owner.planning.refreshWorkspace("tools")}>Load workspace</button>
      <button onClick={server.releaseResponse}>Fail workspace</button>
    </>}
    {error ? <p role="alert">{error}</p> : null}
    {show ? <FmdQuickLinksOverview planningState={owner.planning} tools={data.fmdTools} source="supabase" currentProfile={profile} pending={commands.fmdToolPending} message={commands.fmdToolMessage} onCreateTool={commands.createFmdTool} onUpdateTool={commands.updateFmdTool} onLoadMetadata={commands.loadFmdToolMetadata} onUploadPreviewImage={commands.uploadFmdToolPreviewImage} /> : <p>Anderer Planning-Bereich</p>}
  </main>;
}
const meta = { component: CoordinatedTools, title: "Planning/Tools/CoordinatedState" } satisfies Meta<typeof CoordinatedTools>;
export default meta;
type Story = StoryObj<typeof meta>;
async function create(canvas: ReturnType<typeof within>) {
  await userEvent.click(canvas.getByRole("button", { name: "Link eintragen" })); const dialog = within(canvas.getByRole("dialog", { name: "Link eintragen" }));
  await waitFor(() => expect(dialog.getByRole("button", { name: "Dialog schließen" })).toHaveFocus());
  await userEvent.type(dialog.getByRole("textbox", { name: "Name" }), "Mein Werkzeug"); await userEvent.type(dialog.getByRole("textbox", { name: "Beschreibung" }), "Meine Werkzeugbeschreibung"); await userEvent.type(dialog.getByRole("textbox", { name: "Link" }), "https://new.example.test/"); return dialog;
}
export const ConfirmedCreateUpdatesRealHeaderQuicklinks: Story = { args: { scenario: "saved" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas); await userEvent.click(dialog.getByRole("switch", { name: /In kuratierte Links aufnehmen/ })); await userEvent.click(dialog.getByRole("button", { name: "Eintragen" }));
  await expect(await canvas.findByRole("heading", { name: "Mein Werkzeug" })).toBeVisible(); await userEvent.click(canvas.getByRole("button", { name: "Kuratierte Links" })); const header = within(within(document.body).getByRole("dialog", { name: "Kuratierte Links" })); await expect(header.getByRole("link", { name: /Mein Werkzeug/ })).toBeVisible();
} };
export const ConfirmedUploadSurvivesRejectedToolAndKeepsLocalDraft: Story = { args: { scenario: "rejected" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas); const input = canvasElement.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, new File([new Uint8Array([1])], "preview.png", { type: "image/png" })); await expect(await dialog.findByText("Vorschaubild übernommen.")).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Eintragen" })); await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Mein Werkzeug"); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
  await expect(canvas.getByText(/Vorschaubild hochgeladen: preview.png/)).toBeVisible(); await expect(canvas.getByText("Tools: 1")).toBeVisible(); await expect(canvas.getByText("Uploads: 1")).toBeVisible();
} };
export const MetadataEnrichesOnlyTheUnsubmittedDraft: Story = { args: { scenario: "metadata" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "Link eintragen" })); const dialog = within(canvas.getByRole("dialog", { name: "Link eintragen" })); await waitFor(() => expect(dialog.getByRole("button", { name: "Dialog schließen" })).toHaveFocus()); await userEvent.type(dialog.getByRole("textbox", { name: "Link" }), "https://metadata.example.test/"); await userEvent.tab();
  await waitFor(() => expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Metadaten-Titel")); await expect(dialog.getByRole("textbox", { name: "Beschreibung" })).toHaveValue("Beschreibung aus Metadaten"); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" })); await expect(canvas.getByText("Writes: 0")).toBeVisible(); await expect(canvas.getByText("Tools: 1")).toBeVisible();
} };
export const MetadataFailureDoesNotInventASavedTool: Story = { args: { scenario: "metadata-failure" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas); await userEvent.tab(); await expect(await dialog.findByText("Metadaten konnten nicht übernommen werden.")).toBeVisible(); await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Mein Werkzeug"); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" })); await expect(canvas.getByText("Writes: 0")).toBeVisible();
} };
export const UnknownToolChecksWithoutReplay: Story = { args: { scenario: "unknown" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas); await userEvent.click(dialog.getByRole("button", { name: "Eintragen" })); await expect(await dialog.findByText(/Ob der Link gespeichert wurde, ist noch unklar/)).toBeVisible(); await expect(dialog.getByRole("button", { name: "Eintragen" })).toBeDisabled(); await userEvent.click(dialog.getByRole("button", { name: "Aktuellen Stand prüfen" })); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" })); await expect(canvas.getByText("Writes: 1")).toBeVisible(); await expect(canvas.getByText(/Mein Werkzeug: Ob der Link gespeichert wurde, ist noch unklar/)).toBeVisible();
} };
export const OriginalBasisNeedsExplicitConflictAdoption: Story = { args: { scenario: "conflict" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "Founder-Werkzeug bearbeiten" })); const dialog = within(canvas.getByRole("dialog", { name: "Link bearbeiten" })); await waitFor(() => expect(dialog.getByRole("button", { name: "Dialog schließen" })).toHaveFocus()); const name = dialog.getByRole("textbox", { name: "Name" }); await userEvent.clear(name); await userEvent.type(name, "Mein Entwurf"); await userEvent.click(dialog.getByRole("button", { name: "Speichern" })); await expect(await dialog.findByText(/Der Link wurde inzwischen geändert/)).toBeVisible(); await userEvent.click(dialog.getByRole("button", { name: "Aktuellen Stand laden" })); await userEvent.click(await dialog.findByRole("button", { name: "Aktuellen Stand übernehmen" })); await expect(name).toHaveValue("Mein Entwurf"); await userEvent.click(dialog.getByRole("button", { name: "Speichern" })); await expect(await canvas.findByRole("heading", { name: "Mein Entwurf" })).toBeVisible();
} };
export const UnknownUploadHasNoReferenceAndNeverRepeats: Story = { args: { scenario: "lost-upload" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas), input = canvasElement.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, new File(["x"], "lost.png", { type: "image/png" })); await expect(await dialog.findByText(/Ob das Bild hochgeladen wurde, ist noch unklar/)).toBeVisible(); await expect(dialog.getByRole("button", { name: "Bild hochladen" })).toBeDisabled(); await userEvent.upload(input, new File(["x"], "lost.png", { type: "image/png" })); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" })); await userEvent.click(canvas.getByRole("button", { name: "Upload-Ergebnis prüfen" })); await expect(canvas.getByText(/Die Prüfung hat nichts erneut hochgeladen/)).toBeVisible(); await expect(canvas.getByText("Uploads: 1")).toBeVisible();
} };
export const ConfirmedUploadPreservesTypingMadeDuringTheUpload: Story = { args: { scenario: "held-upload" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas), input = canvasElement.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.upload(input, new File(["x"], "held.png", { type: "image/png" })); const name = dialog.getByRole("textbox", { name: "Name" }); await userEvent.clear(name); await userEvent.type(name, "Während Upload ergänzt"); transports.get("held-upload")!.completeUpload(); await expect(await dialog.findByText("Vorschaubild übernommen.")).toBeVisible(); await expect(name).toHaveValue("Während Upload ergänzt");
} };
export const LateMetadataCannotChangeAReplacementDialog: Story = { args: { scenario: "held-metadata" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), dialog = await create(canvas); await userEvent.tab(); await waitFor(() => expect(transports.get("held-metadata")!.metadataReads).toBe(1)); await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" })); await userEvent.click(canvas.getByRole("button", { name: "Link eintragen" })); const replacement = within(canvas.getByRole("dialog", { name: "Link eintragen" })); await waitFor(() => expect(replacement.getByRole("button", { name: "Dialog schließen" })).toHaveFocus()); await userEvent.type(replacement.getByRole("textbox", { name: "Name" }), "Neuer Entwurf"); transports.get("held-metadata")!.completeMetadata(); await expect(replacement.getByRole("textbox", { name: "Name" })).toHaveValue("Neuer Entwurf");
} };

export const LateConflictReadCannotRetargetAnotherLink: Story = {
  args: { scenario: "overlapping-conflicts" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const openEditor = async (label: string) => {
      await userEvent.click(canvas.getByRole("button", { name: label }));
      const dialog = within(canvas.getByRole("dialog", { name: "Link bearbeiten" }));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Dialog schließen" })).toHaveFocus());
      return dialog;
    };
    const first = await openEditor("Founder-Werkzeug bearbeiten");
    await userEvent.click(first.getByRole("button", { name: "Speichern" }));
    await userEvent.click(await first.findByRole("button", { name: "Aktuellen Stand laden" }));
    await userEvent.click(first.getByRole("button", { name: "Abbrechen" }));
    const second = await openEditor("Zweites Werkzeug bearbeiten");
    const name = second.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Mein zweiter Entwurf");
    await userEvent.click(second.getByRole("button", { name: "Speichern" }));
    await second.findByRole("button", { name: "Aktuellen Stand laden" });
    transports.get("overlapping-conflicts")!.releaseResponse();
    await canvas.findByText("Founder-Werkzeug aktuell");
    await expect(second.queryByRole("button", { name: "Aktuellen Stand übernehmen" })).not.toBeInTheDocument();
    await userEvent.click(second.getByRole("button", { name: "Aktuellen Stand laden" }));
    await userEvent.click(await second.findByRole("button", { name: "Aktuellen Stand übernehmen" }));
    await userEvent.click(second.getByRole("button", { name: "Speichern" }));
    await expect(await canvas.findByRole("heading", { name: "Mein zweiter Entwurf" })).toBeVisible();
    await expect(canvas.getByRole("heading", { name: "Founder-Werkzeug aktuell" })).toBeVisible();
  },
};

export const SavingKeepsKeyboardFocusAndProtectsTheSubmittedDraft: Story = {
  args: { scenario: "held-save" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await create(canvas);
    const name = dialog.getByRole("textbox", { name: "Name" });
    await userEvent.click(name);
    await userEvent.keyboard("{Enter}");
    await dialog.findByRole("button", { name: "Speichert..." });
    await userEvent.keyboard("x{Escape}");
    await expect(name).toHaveFocus();
    await expect(name).toHaveValue("Mein Werkzeug");
    transports.get("held-save")!.releaseResponse();
    await waitFor(() => expect(canvas.getByRole("button", { name: "Link eintragen" })).toHaveFocus());
    await expect(canvas.getByRole("heading", { name: "Mein Werkzeug" })).toBeVisible();
  },
};

export const FirstReadAndFailedRefreshKeepLinkStatesDistinct: Story = {
  args: { scenario: "first-read" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText(/Links sind in dieser Sitzung/)).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Load workspace" }));
    await expect(canvas.getByRole("status", { name: "Links werden geladen" })).toHaveAttribute("aria-busy", "true");
    await expect(canvas.queryByText("Noch keine Links eingetragen.")).not.toBeInTheDocument();
    await expect(canvas.queryByRole("button", { name: "Link eintragen" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Fail workspace" }));
    const retry = await canvas.findByRole("button", { name: "Links aktualisieren" });
    await expect(canvas.queryByText("Noch keine Links eingetragen.")).not.toBeInTheDocument();
    await userEvent.click(retry);
    const link = await canvas.findByRole("heading", { name: initial.name });
    await userEvent.click(canvas.getByRole("button", { name: "Load workspace" }));
    await expect(await canvas.findByRole("button", { name: "Links aktualisieren" })).toBeVisible();
    await expect(link).toBeVisible();
  },
};

export const MetadataCannotAddAnImageAfterSubmission: Story = {
  args: { scenario: "held-metadata-save" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await create(canvas);
    await userEvent.click(dialog.getByRole("button", { name: "Eintragen" }));
    await dialog.findByRole("button", { name: "Speichert..." });
    const server = transports.get("held-metadata-save")!;
    await expect(server.metadataReads).toBe(1);
    server.completeMetadata();
    await userEvent.tab();
    await expect(dialog.queryByText("Quelle: Open Graph")).not.toBeInTheDocument();
    await expect(dialog.queryByText("Metadaten übernommen.")).not.toBeInTheDocument();
    server.releaseResponse();
    await waitFor(() => expect(canvas.queryByRole("dialog")).not.toBeInTheDocument());
    await expect(canvas.getByRole("heading", { name: "Mein Werkzeug" })).toBeVisible();
  },
};
