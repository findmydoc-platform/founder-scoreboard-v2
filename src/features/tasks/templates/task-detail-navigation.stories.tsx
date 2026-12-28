import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { PlanningApp } from "@/features/planning/PlanningApp";
import { PlanningStateProvider } from "@/features/planning/organisms/planning-state-provider";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import { taskDetailModelToPlanningShellState } from "@/features/tasks/model/task-detail-planning-shell-projection";
import { parseTaskCommentTarget } from "@/features/tasks/model/task-comment-target";
import { readyHeaderSlot } from "@/lib/planning-header-data";
import { TaskDetailPage } from "./task-detail-page";
import { itemPageBoardResponse, itemPageHeaderData, itemPageModel, itemPageProfile, itemPageUser, mockItemPageBrowser } from "../../../../tests/helpers/task-detail-page-browser-fixture";

const task = itemPageModel();
const model = { ...task, item: { ...task.item, placement: "board" as const } };
const targetPath = `/tasks/${model.item.id}?focus=local:731`;
const detailModel = {
  ...model,
  discussion: { ...model.discussion, comments: [{
    id: 731, taskId: model.item.id, profileId: itemPageProfile.id,
    comment: "Please check this mentioned planning task.", createdAt: "2026-11-05T18:00:00Z",
    githubDeliveryStatus: "not_applicable" as const, githubCommentUrl: "",
  }] },
};
const summary = { ...model.item, detailAvailability: "summary" as const, problemStatement: "" };
const relatedSource = {
  ...model,
  item: { ...model.item, id: "related-source-task", title: "Related source task", description: "Source task context." },
  relatedItems: [model.item],
  relationships: [{
    id: 1, taskId: "related-source-task", relatedTaskId: model.item.id, relationType: "relates_to" as const,
    note: "", createdBy: itemPageProfile.id, createdAt: "2026-11-05T17:00:00Z",
  }],
};
function boardData(missingTask = false, relatedTaskFirst = false) {
  const tasks = missingTask ? [] : relatedTaskFirst ? [summary, { ...relatedSource.item, detailAvailability: "summary" as const }] : [summary];
  return { ...taskDetailModelToPlanningShellState(model), tasks };
}
const headerData = {
  ...itemPageHeaderData,
  notifications: readyHeaderSlot({ unreadCount: 1, items: [{
    id: 732, type: "task.mention", actorProfileId: itemPageProfile.id, actorLabel: "Mara",
    recipientProfileId: itemPageProfile.id, entityType: "task", entityId: model.item.id,
    title: "Mentioned in planning", body: "Please check this task.", targetPath, createdAt: "2026-11-05T18:00:00Z",
  }] }),
};

function TaskMentionNavigation({ missingTask = false, relatedTaskFirst = false }: { missingTask?: boolean; failFirstRead?: boolean; relatedTaskFirst?: boolean }) {
  const [destination, setDestination] = useState("");
  useEffect(() => {
    getRouter().push.mockImplementation(href => { setDestination(String(href)); });
    return () => { getRouter().push.mockReset(); };
  }, []);
  return <PlanningStateProvider>
    {destination ? <TaskDetailPage
      taskId={model.item.id} initialModel={detailModel} headerData={headerData}
      initialCommentTarget={parseTaskCommentTarget(new URL(destination, "https://example.test").searchParams.get("focus"))}
      source="supabase" authRequired initialAuthUser={itemPageUser} initialCurrentProfile={itemPageProfile}
    /> : <PlanningApp
      initialData={boardData(missingTask, relatedTaskFirst)} initialHeaderData={headerData} initialWorkspace="planning"
      source="supabase" authRequired initialAuthUser={itemPageUser} initialCurrentProfile={itemPageProfile}
      initialProtectedDataLoaded
    />}
  </PlanningStateProvider>;
}

let completeDetailRead: (() => void) | undefined;
const meta = {
  title: "Application shell/Item navigation",
  component: TaskMentionNavigation,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true } },
  beforeEach: async ({ args }) => {
    completeDetailRead = undefined;
    let detailReads = 0;
    let boardLoaded = false;
    const seenKey = `founderops.product-updates.seen.${itemPageProfile.id}`;
    const previousSeen = localStorage.getItem(seenKey);
    localStorage.setItem(seenKey, JSON.stringify(productUpdates.map(update => update.id)));
    const restore = await mockItemPageBrowser({ headerData, respond: (input, init) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path === "/api/notifications/732" && init?.method === "PATCH") return Response.json({ ok: true, action: "seen", status: "pending" });
      if (path === `/api/tasks/${relatedSource.item.id}/detail-data`) return Response.json({ taskDetail: relatedSource, unavailable: [] });
      if (path === "/api/planning-board-data") {
        if (boardLoaded && args.relatedTaskFirst) return Response.json({ error: "Planning refresh unavailable." }, { status: 503 });
        boardLoaded = true;
        return itemPageBoardResponse(input, init, boardData(args.missingTask, args.relatedTaskFirst).tasks);
      }
      if (path === `/api/tasks/${model.item.id}/detail-data`) {
        if (args.failFirstRead && detailReads++ === 0) return Response.json({ error: "Aufgabendetails sind vorübergehend nicht erreichbar." }, { status: 503 });
        return new Promise<Response>(resolve => {
          completeDetailRead = () => resolve(Response.json({ taskDetail: detailModel, unavailable: [] }));
        });
      }
      return undefined;
    } });
    return () => {
      restore();
      if (previousSeen === null) localStorage.removeItem(seenKey);
      else localStorage.setItem(seenKey, previousSeen);
    };
  },
} satisfies Meta<typeof TaskMentionNavigation>;
export default meta;
type Story = StoryObj<typeof meta>;

async function openMention(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: "Benachrichtigungen" }));
  await userEvent.click(canvas.getByRole("link", { name: /Mentioned in planning/ }));
}

async function completeAndExpectMention(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await waitFor(() => expect(completeDetailRead).toBeDefined());
  completeDetailRead?.();
  await expect(await canvas.findByRole("heading", { name: "Reliable planning", level: 1 })).toBeVisible();
  await expect(await canvas.findByText("Please check this mentioned planning task.")).toBeVisible();
  await expect(canvas.getByRole("tab", { name: /Aktivität/ })).toHaveAttribute("aria-selected", "true");
  await expect(canvas.queryByText("Aufgabendetails werden geladen …")).not.toBeInTheDocument();
}

export const PlanningMentionLoadsDetailsInSharedState: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openMention(canvasElement);
    await expect(await canvas.findByRole("link", { name: "Zur Planung" })).toBeVisible();
    await expect(canvas.getByText("Aufgabendetails werden geladen …")).toBeVisible();
    await completeAndExpectMention(canvasElement);
  },
};

export const MissingPlanningTaskLoadsFromMention: Story = {
  args: { missingTask: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const loading = { name: "Aufgabendetails werden geladen" };
    await openMention(canvasElement);
    await expect(await canvas.findByRole("status", loading)).toBeVisible();
    await expect(canvas.getByRole("main", { busy: true })).toBeVisible();
    await expect(canvas.getByLabelText("Hauptnavigation")).toBeInTheDocument();
    await completeAndExpectMention(canvasElement);
    await expect(canvas.queryByRole("status", loading)).not.toBeInTheDocument();
  },
};

export const FailedMentionDetailsCanBeRetried: Story = {
  args: { failFirstRead: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openMention(canvasElement);
    await expect(await canvas.findByText("Aufgabendetails sind vorübergehend nicht erreichbar.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Erneut laden" }));
    await expect(canvas.getByText("Aufgabendetails werden geladen …")).toBeVisible();
    await completeAndExpectMention(canvasElement);
    await expect(canvas.queryByText("Aufgabendetails sind vorübergehend nicht erreichbar.")).not.toBeInTheDocument();
  },
};

export const RelatedTaskStillLoadsItsOwnMentionDetails: Story = {
  args: { relatedTaskFirst: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("link", { name: relatedSource.item.title }));
    const panel = await canvas.findByRole("dialog", { name: relatedSource.item.title });
    await expect(await within(panel).findByRole("tab", { name: "Übersicht" })).toBeVisible();
    await userEvent.click(within(panel).getByRole("tab", { name: /Beziehungen/ }));
    await userEvent.click(within(panel).getByRole("button", { name: "Beziehungen laden" }));
    await expect(await within(panel).findByRole("link", { name: model.item.title })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(canvas.queryByRole("dialog")).not.toBeInTheDocument());
    await openMention(canvasElement);
    await completeAndExpectMention(canvasElement);
  },
};
