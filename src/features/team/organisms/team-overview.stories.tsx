import { useCalendarPlanningState } from "../../../../tests/helpers/workweek-calendar-owner";
import { useState, useSyncExternalStore } from "react";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { useProfileSettingsCommands } from "../hooks/use-profile-settings-commands";
import { useOwnProfileSettingsCommands } from "@/features/profile/hooks/use-own-profile-settings-commands";
import type { Profile } from "@/lib/types";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { addCalendarDays, berlinCivilInstant, type CalendarTeamWorkweek } from "@/features/team-workweek/model/team-workweek-calendar";
import { emptyTeamWorkweekWindows, flattenTeamWorkweekWindows } from "@/features/team-workweek/model/team-workweek-draft";
import { workweekStart } from "@/features/team-workweek/model/team-workweek-week";
import type { BrowserApiClient } from "@/lib/browser-api-client";
import { TeamOverview } from "./team-overview";

const profile = {id:"preview-owner",name:"Alex",platformRole:"ceo" as const,orgRole:"CEO",githubLogin:"preview-owner",color:"#2563eb"};
const nextWeek = addCalendarDays(workweekStart(),7);
const planned:CalendarTeamWorkweek = {
  id:"11111111-1111-4111-8111-111111111111",ownerProfileId:profile.id,effectiveFrom:nextWeek,effectiveAt:new Date(berlinCivilInstant(nextWeek,"00:00")).toISOString(),effectiveTo:null,
  timezone:"Europe/Berlin",publicationRevision:1,lastSyncAt:new Date().toISOString(),
  windows:{...emptyTeamWorkweekWindows(),monday:[{start:"09:00",end:"16:00"}],friday:[{start:"09:00",end:"16:00"}]},
};

function previewClient(hasPlan:boolean):BrowserApiClient {
  return {requestJson:async(input,init)=>{
    const url=new URL(String(input),"http://localhost");
    const response=(body:unknown)=>({response:new Response(null,{status:200}),body});
    if(init?.method==='POST')return {response:new Response(null,{status:503}),body:{error:"Diese Vorschau speichert keine Daten."}};
    if(url.pathname==='/api/team-workweek/team')return response({referenceDate:workweekStart(),
      currentWorkweeks:[],calendarWorkweeks:hasPlan && String(url.searchParams.get('to'))>=nextWeek?[planned]:[],
      upcomingWorkweeks:hasPlan?[planned]:[],publishedOwnerIds:hasPlan?[profile.id]:[],workweeks:hasPlan?[planned]:[],
    });
    if(url.pathname==='/api/team-workweek/private-draft'){
      const week=url.searchParams.get('week')||workweekStart();
      const base=hasPlan && week>=nextWeek?planned:null;
      const publication=hasPlan?{...planned,status:'published',syncState:'confirmed',googleReconciliationState:'confirmed'}:null;
      return response({version:null,publication:null,latestPublished:publication,preparedSuccessor:publication,immediateAllowed:true,minimumEffectiveFrom:nextWeek,
        weekContext:{weekStart:week,contextToken:'a'.repeat(32),basePublicationId:base?.id||null,basePublicationRevision:base?.publicationRevision||null,
          windows:base?flattenTeamWorkweekWindows(base.windows):[],effectiveUntil:hasPlan && !base?planned.effectiveAt:null},
        editBase:null,
      });
    }
    if(url.pathname==='/api/team-workweek/conflict')return response({conflict:null});
    if(url.pathname==='/api/google-workspace/status')return response({connection:{state:'connected',calendarLabel:'team@example.test',connectedAt:null,refreshedAt:null,lastUsedAt:null,accessTokenExpiresAt:null}});
    if(url.pathname==='/api/google-workspace/disconnect')return response({disconnect:{state:'idle',activePublicationCount:0,futureSeriesCount:0,pendingSeriesCount:0,teamVisibilityWillBeDisabled:false}});
    throw Error('Unexpected preview request');
  }} as BrowserApiClient;
}

function TeamCalendarFixture(props: Omit<Parameters<typeof TeamOverview>[0], "planningState">) {
  const planningState = useCalendarPlanningState(props.apiClient, [profile]);
  return <TeamOverview {...props} planningState={planningState} />;
}
const meta={component:TeamCalendarFixture,title:"Team/Organisms/TeamOverview",parameters:{layout:"padded",nextjs:{appDirectory:true,navigation:{pathname:'/team',query:{}}}},tags:["layer:organism","status:stable"],
  args:{actualProfile:profile,pending:false,canManageTeam:false,onSaveProfileSettings:fn(async()=>{}),apiClient:previewClient(true)},
} satisfies Meta<typeof TeamCalendarFixture>;
export default meta;
type Story=StoryObj<typeof meta>;

function ArrivingTeam(props: Parameters<typeof TeamCalendarFixture>[0]) {
  const [owner] = useState(() => createPlanningState({
    userId: "user", initialWorkspace: "planning", initialData: emptyPlanningShellState,
    adapter: { saveTask: async task => ({ task }), readWorkspace: async () => ({ data: { ...emptyPlanningShellState, profiles: [profile] }, coverage: { profiles: "complete" } }) },
  }));
  useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <>
    <button onClick={() => void owner.planning.refreshWorkspace("team")}>Load directory</button>
    <TeamOverview {...props} actualProfile={null} planningState={owner.planning} />
  </>;
}

export const DelayedDirectoryDoesNotReportZeroPeople: Story = {
  render: args => <ArrivingTeam {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("heading", { name: "Rollen & Vertretung" })).not.toBeInTheDocument();
    await expect(canvas.getByRole("status", { name: "Team wird geladen" })).toHaveAttribute("aria-busy", "true");
    await userEvent.click(canvas.getByRole("button", { name: "Load directory" }));
    await expect(await canvas.findByRole("heading", { name: "Rollen & Vertretung" })).toBeVisible();
    await expect(canvas.queryByRole("status", { name: "Team wird geladen" })).not.toBeInTheDocument();
  },
};

export const ShowsAConfirmedPlanInItsSelectedWeek:Story={
  play:async({canvasElement})=>{
    const canvas=within(canvasElement);
    await userEvent.click(await canvas.findByRole('button',{name:'Geplante Woche ansehen'}));
    await waitFor(()=>expect(canvas.getAllByText('09:00–16:00').length).toBeGreaterThan(0));
    await expect(canvas.queryByRole('button',{name:'Geplante Woche ansehen'})).not.toBeInTheDocument();
  },
};
export const StartsWithoutPublishedTimes:Story={args:{apiClient:previewClient(false)}};


function TeamEditingFixture({ lost = false, conflict = false, waitForSave }: { lost?: boolean; conflict?: boolean; waitForSave?: (id: string) => Promise<void> }) {
  const target = { ...profile, id: "target", name: "Bea", platformRole: "founder" as const, orgRole: "Founder" };
  const [counts] = useState(() => ({ writes: 0, reads: 0 }));
  const [owner] = useState(() => createPlanningState({ userId: "preview", initialData: { ...emptyPlanningShellState, profiles: [profile, target] }, initialWorkspace: "team", adapter: {
    saveTask: async () => ({ task: {} }),
    readWorkspace: async () => { counts.reads++; return { data: { ...emptyPlanningShellState, profiles: [profile, { ...target, orgRole: conflict && counts.writes === 1 ? "Engineering" : "Operations" }] }, coverage:{profiles:"complete"} }; },
    saveTeamProfile: async (profileId, patch) => { counts.writes++; await waitForSave?.(profileId); if (conflict && counts.writes === 1) throw Object.assign(new Error("Das Profil wurde zwischenzeitlich geändert."), { status: 409, code: "profile_revision_conflict" }); if (lost) throw new Error("Die Profiländerung ist noch nicht bestätigt."); return { id: profileId, ...patch }; },
    saveOwnProfileSettings: async patch => ({ profile: { ...target, ...patch.profilePatch }, notificationPreferences: [] }),
  } }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const [error, setSaveError] = useState("");
  const { saveProfileSettings } = useProfileSettingsCommands({ planningState: owner.planning, setSaveError });
  const { saveOwnProfileSettings } = useOwnProfileSettingsCommands({ planningState: owner.planning, currentProfile: target as Profile, setSaveError });
  return <><p>{error}</p><p>Writes: {counts.writes}; reads: {counts.reads}</p><button onClick={() => { void owner.planning.refreshWorkspace("team"); }}>Team aktualisieren</button><button onClick={() => { void saveOwnProfileSettings({ profilePatch: { focus: "Eigener Fokus bestätigt" } }); }}>Eigenen Fokus speichern</button><p>Eigener Fokus: {data.profiles.find(person => person.id === target.id)?.focus || "leer"}</p><TeamOverview planningState={owner.planning} actualProfile={null} pending={false} canManageTeam apiClient={previewClient(false)} onSaveProfileSettings={saveProfileSettings} /></>;
}
export const IndependentSavesKeepTheCurrentDialogBusy: Story = {
  play: async ({ mount, userEvent }) => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const canvas = await mount(<TeamEditingFixture waitForSave={id => id === profile.id ? second.promise : first.promise} />);
    const save = async (name: string, value: string) => {
      await userEvent.click(canvas.getByRole("button", { name }));
      const dialog = within(canvas.getByRole("dialog", { name }));
      const role = dialog.getByRole("textbox", { name: "Rolle im Team" });
      await userEvent.clear(role);
      await userEvent.type(role, value);
      await userEvent.click(dialog.getByRole("button", { name: "Speichern" }));
      return dialog;
    };
    const bea = await save("Bea bearbeiten", "Operations");
    await userEvent.click(bea.getByRole("button", { name: "Dialog schließen" }));
    const alex = await save("Alex bearbeiten", "Strategy");
    first.resolve();
    await expect(await canvas.findByText("Writes: 2; reads: 1")).toBeInTheDocument();
    await expect(canvas.getByRole("dialog", { name: "Alex bearbeiten" })).toBeVisible();
    await expect(alex.getByRole("textbox", { name: "Rolle im Team" })).toHaveValue("Strategy");
    await expect(alex.getByRole("textbox", { name: "Rolle im Team" })).toBeDisabled();
    second.resolve();
    await waitFor(() => expect(canvas.queryByRole("dialog")).not.toBeInTheDocument());
  },
};

export const KeepsUnknownTeamDraftOpenAndChecksWithoutReplay: Story = {
  render: () => <TeamEditingFixture lost />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    const dialog = within(await canvas.findByRole("dialog", { name: "Bea bearbeiten" }));
    await userEvent.clear(dialog.getByRole("textbox", { name: "Rolle im Team" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Rolle im Team" }), "Operations");
    await userEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByRole("dialog", { name: "Bea bearbeiten" })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Rolle im Team" })).toHaveValue("Operations");
    await userEvent.click(dialog.getByText("Abgesendete Angaben"));
    await expect(dialog.getByText("Operations")).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Plattformrolle" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "Aktuellen Stand prüfen" }));
    await expect(dialog.getByText("Profil geprüft. Ob die Änderungen gespeichert wurden, bleibt unklar.")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
  },
};
export const KeepsTeamDraftDuringOwnSettingsConfirmation: Story = {
  render: () => <TeamEditingFixture />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Eigenen Fokus speichern" }));
    await expect(canvas.getByText("Eigener Fokus: Eigener Fokus bestätigt")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    const dialog = within(await canvas.findByRole("dialog", { name: "Bea bearbeiten" }));
    await userEvent.clear(dialog.getByRole("textbox", { name: "Rolle im Team" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Rolle im Team" }), "Operations");
    await userEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(canvas.queryByRole("dialog", { name: "Bea bearbeiten" })).not.toBeInTheDocument());
    await expect(canvas.getByText("Eigener Fokus: Eigener Fokus bestätigt")).toBeVisible();
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
  },
};

export const KeepsConflictingTeamDraftUntilConsciousSave: Story = {
  render: () => <TeamEditingFixture conflict />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    const dialog = within(await canvas.findByRole("dialog", { name: "Bea bearbeiten" }));
    await userEvent.clear(dialog.getByRole("textbox", { name: "Rolle im Team" }));
    await userEvent.type(dialog.getByRole("textbox", { name: "Rolle im Team" }), "Operations");
    await userEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    await expect(dialog.getByText("Engineering")).toBeVisible();
    await expect(canvas.getAllByText(/Das Profil wurde zwischenzeitlich geändert/)).toHaveLength(1);
    await expect(dialog.getByRole("textbox", { name: "Rolle im Team" })).toHaveValue("Operations");
    await expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await expect(canvas.getByText("Writes: 1; reads: 1")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Erneut speichern" }));
    await waitFor(() => expect(canvas.queryByRole("dialog", { name: "Bea bearbeiten" })).not.toBeInTheDocument());
    await expect(canvas.getByText("Writes: 2; reads: 2")).toBeVisible();
  },
};

export const CleanDialogReopensOnTheLatestTeamRole: Story = {
  render: () => <TeamEditingFixture />,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    await userEvent.click(canvas.getByRole("button", { name: "Dialog schließen" }));
    await userEvent.click(canvas.getByRole("button", { name: "Team aktualisieren" }));
    await expect(await canvas.findByText("Writes: 0; reads: 1")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    const role = canvas.getByRole("textbox", { name: "Rolle im Team" });
    await expect(role).toHaveValue("Operations");
    await userEvent.type(role, " Lead");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByText("Writes: 1; reads: 2")).toBeVisible();
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
  },
};

export const DelayedErrorStaysWithTheSubmittedProfile: Story = {
  play: async ({ mount, userEvent }) => {
    const request = Promise.withResolvers<void>();
    const canvas = await mount(<TeamEditingFixture waitForSave={() => request.promise} />);
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    const bea = within(canvas.getByRole("dialog", { name: "Bea bearbeiten" }));
    await userEvent.type(bea.getByRole("textbox", { name: "Rolle im Team" }), " Ops");
    await userEvent.click(bea.getByRole("button", { name: "Speichern" }));
    await userEvent.click(bea.getByRole("button", { name: "Dialog schließen" }));
    await userEvent.click(canvas.getByRole("button", { name: "Alex bearbeiten" }));
    request.reject(Object.assign(new Error("Rolle für Bea abgelehnt."), { status: 422 }));
    const alex = within(canvas.getByRole("dialog", { name: "Alex bearbeiten" }));
    await userEvent.type(alex.getByRole("textbox", { name: "Rolle im Team" }), " Ops");
    await expect(canvas.queryByText("Rolle für Bea abgelehnt.")).not.toBeInTheDocument();
    await userEvent.click(alex.getByRole("button", { name: "Dialog schließen" }));
    await userEvent.click(canvas.getByRole("button", { name: "Bea bearbeiten" }));
    await expect(within(canvas.getByRole("dialog")).getByText("Rolle für Bea abgelehnt.")).toBeVisible();
  },
};
