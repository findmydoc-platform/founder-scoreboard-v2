import { useEffect, useState } from "react";
import type { Meta,StoryObj } from "@storybook/nextjs-vite";
import { expect,fireEvent,userEvent,waitFor,within } from "storybook/test";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { PlanningDecisionLog } from "./planning-decision-log";
import type { NotionDecisionLogEntry, NotionDecisionLogResult } from "@/lib/notion-decision-log";

const first: NotionDecisionLogEntry = {
  id: "original", decision: "Freigabe Marketing", category: "Marketing", owners: [], decisionCircle: [],
  notionUrl: "", date: "2026-10-28", status: "Beschlossen", summary: "", resolution: "",
  requiredApproval: "", vote: "", confirmation: "", reviewDate: "", sourceUrl: "", googleFormUrl: "", pdfArchiveUrl: "",
};
const second = { ...first, id: "replacement", decision: "Freigabe Produkt", category: "Produkt" };
function InterruptedReads() {
  const [owner] = useState(() => {
    let attempts = 0;
    return createPlanningState({
      userId: "reader", initialData: emptyPlanningShellState,
      adapter: {
        saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
        readDecisionLog: async () => {
          if (++attempts !== 2) throw new Error("Offline");
          return { ok: true, entries: [first], fetchedAt: "2026-10-28" };
        },
      },
    });
  });
  return <PlanningDecisionLog planningState={owner.planning} />;
}
let finishRefresh: () => void;
function RefreshScenario({ firstRead = false }: { firstRead?: boolean }) {
  const [owner] = useState(() => createPlanningState({
    userId: "reader", initialData: emptyPlanningShellState,
    initialDecisionLogResult: firstRead ? undefined : { ok: true, entries: [first], fetchedAt: "2026-10-28" },
    adapter: {
      saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readDecisionLog: () => new Promise<NotionDecisionLogResult>(resolve => {
        finishRefresh = () => resolve({ ok: true, entries: [second], fetchedAt: "2026-10-29" });
      }),
    },
  }));
  return <PlanningDecisionLog planningState={owner.planning} />;
}

function HydratedLog() {
  const [reads, setReads] = useState(0);
  const [owner] = useState(() => createPlanningState({
    userId: "reader", initialData: emptyPlanningShellState,
    adapter: {
      saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readDecisionLog: async () => {
        setReads(count => count + 1);
        return { ok: true, entries: [second], fetchedAt: "2026-10-29" };
      },
    },
  }));
  useEffect(() => {
    owner.internal.acceptDecisionLogHydration({ ok: true, entries: [first], fetchedAt: "2026-10-28" });
  }, [owner]);
  return <>
    <output aria-label="Log-Abfragen">{reads}</output>
    <button onClick={() => owner.internal.acceptDecisionLogHydration({ ok: true, entries: [second], fetchedAt: "2026-10-30" })}>Neue Serverdaten</button>
    <button onClick={() => owner.internal.acceptDecisionLogHydration({ ok: true, entries: [first], fetchedAt: "2026-10-29" })}>Frühere Serverdaten</button>
    <PlanningDecisionLog planningState={owner.planning} />
  </>;
}
function Fixture(){const [owner]=useState(()=>createPlanningState({userId:"reader",initialData:emptyPlanningShellState,initialDecisionLogResult:{ok:true,entries:[{id:"decision",decision:"Gemeinsame Entscheidung",owners:[],decisionCircle:[],notionUrl:"",date:"2026-10-28",status:"Beschlossen",category:"",summary:"",resolution:"",requiredApproval:"",vote:"",confirmation:"",reviewDate:"",sourceUrl:"",googleFormUrl:"",pdfArchiveUrl:""} as unknown as NotionDecisionLogEntry],fetchedAt:"2026-10-28"},adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,readDecisionLog:async()=>{throw Object.assign(new Error("Denied"),{status:403});}}}));return <><button onClick={()=>owner.internal.endSession()}>Sitzung beenden</button><PlanningDecisionLog planningState={owner.planning}/></>;}
const meta={title:"Features/DecisionLog/SharedReadonly",component:Fixture} satisfies Meta<typeof Fixture>;export default meta;type Story=StoryObj<typeof meta>;
export const WaitingForTheFirstDecisionReservesContentWithoutAnInterimMessage: Story = {
  render: () => <RefreshScenario firstRead />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const pending = await canvas.findByRole("status", { name: "Decision Log wird geladen" });
    const refresh = canvas.getByRole("button", { name: "Decision Log aktualisieren" });
    await expect(refresh).toBeDisabled();
    await expect(pending).toHaveAttribute("aria-busy", "true");
    await expect(pending).toBeVisible();
    await expect(canvas.queryByText(/Decision Log (ist nicht|wird) geladen\./)).not.toBeInTheDocument();
    finishRefresh();
    await expect(await canvas.findByRole("button", { name: second.decision })).toBeVisible();
    await expect(pending).not.toBeInTheDocument();
    await expect(refresh).toBeEnabled();
  },
};

export const InterruptedReadsShowOneNoticeAndKeepConfirmedRows: Story = {
  render: () => <InterruptedReads />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const refresh = canvas.getByRole("button", { name: "Decision Log aktualisieren" });
    await expect(await canvas.findByText("Decision Log nicht verfügbar.")).toBeVisible();
    await expect(canvas.queryByText("Decision Log konnte nicht aktualisiert werden.")).not.toBeInTheDocument();
    await userEvent.click(refresh);
    const row = await canvas.findByRole("button", { name: first.decision });
    await userEvent.click(refresh);
    await expect(await canvas.findByText("Decision Log konnte nicht aktualisiert werden.")).toBeVisible();
    await expect(row).toBeVisible();
  },
};

export const FirstVisitUsesDeliveredEntriesUntilExplicitRefresh: Story = {
  render: () => <HydratedLog />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Log-Abfragen")).toHaveTextContent("0");
    await expect(await canvas.findByRole("button", { name: first.decision })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Decision Log aktualisieren" }));
    await expect(await canvas.findByRole("button", { name: second.decision })).toBeVisible();
    await expect(canvas.getByLabelText("Log-Abfragen")).toHaveTextContent("1");
  },
};

export const ReturningUsesOnlyNewerServerResultsWithoutRefetching: Story = {
  render: () => <HydratedLog />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: first.decision })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Neue Serverdaten" }));
    await expect(await canvas.findByRole("button", { name: second.decision })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Frühere Serverdaten" }));
    await expect(canvas.getByRole("button", { name: second.decision })).toBeVisible();
    await expect(canvas.getByLabelText("Log-Abfragen")).toHaveTextContent("0");
  },
};

export const RemovedSelectionDoesNotOpenAnotherDecision: Story = {
  render: () => <RefreshScenario />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Decision Log aktualisieren" }));
    await expect(canvas.queryByRole("status", { name: "Decision Log wird geladen" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: first.decision }));
    finishRefresh();
    await waitFor(() => expect(canvas.queryByRole("dialog")).not.toBeInTheDocument());
    await expect(await canvas.findByRole("button", { name: second.decision })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(canvas.getByRole("searchbox", { name: "Entscheidungen durchsuchen" })).toHaveFocus());
  },
};

export const DelayedCategoryRefreshKeepsPendingSearch: Story = {
  render: () => <RefreshScenario />,
  beforeEach: () => {
    const url = window.location.href;
    return () => window.history.replaceState(null, "", url);
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Decision Log aktualisieren" }));
    const search = canvas.getByRole("searchbox", { name: "Entscheidungen durchsuchen" });
    await userEvent.click(search);
    fireEvent.change(search, { target: { value: "Produkt" } });
    finishRefresh();
    await waitFor(() => expect(new URL(window.location.href).searchParams.get("decisions.query")).toBe("Produkt"));
    await expect(search).toHaveValue("Produkt");
    await expect(search).toHaveFocus();
    await expect(canvas.getByRole("button", { name: "Freigabe Produkt" })).toBeVisible();
  },
};
export const DeniedReadWithholdsConfirmedEntries:Story={play:async({canvasElement})=>{const c=within(canvasElement);await expect(c.getAllByText("Gemeinsame Entscheidung").find(element=>element.checkVisibility())!).toBeVisible();await userEvent.click(c.getByRole("button",{name:"Decision Log aktualisieren"}));await expect(await c.findByText("Kein Zugriff auf das Decision Log.")).toBeVisible();await expect(c.queryAllByText("Gemeinsame Entscheidung")).toHaveLength(0);}};
export const SessionEndWithholdsConfirmedEntries:Story={play:async({canvasElement})=>{const c=within(canvasElement);await expect(c.getAllByText("Gemeinsame Entscheidung").find(element=>element.checkVisibility())!).toBeVisible();await userEvent.click(c.getByRole("button",{name:"Sitzung beenden"}));await expect(c.queryAllByText("Gemeinsame Entscheidung")).toHaveLength(0);}};
