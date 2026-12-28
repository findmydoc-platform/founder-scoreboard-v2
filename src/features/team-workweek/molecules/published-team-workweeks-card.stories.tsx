import { useCalendarPlanningState } from "../../../../tests/helpers/workweek-calendar-owner";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { PublishedTeamWorkweeksCard } from "./published-team-workweeks-card";
import type { BrowserApiClient } from "@/lib/browser-api-client";

const profile = { id: "sebastian", name: "Sebastian", platformRole: "ceo" as const, orgRole: "CEO", githubLogin: "sebastian", color: "#2563eb" };
const workweek = {
  id: "confirmed", ownerProfileId: profile.id, effectiveFrom: "2026-09-07", effectiveTo: null,
  timezone: "Europe/Berlin", publicationRevision: 1, lastSyncAt: "2026-09-07T07:00:00.000Z",
  windows: { monday: [{ start: "09:00", end: "17:00" }], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: [], sunday: [] },
};
function client(failInitially: boolean): BrowserApiClient {
  let loaded = false;
  return {
    requestJson: async () => {
      if (failInitially || loaded) return { response: new Response(null, { status: 503 }), body: { error: "Arbeitszeiten konnten nicht geladen werden." } };
      loaded = true;
      return { response: new Response(null, { status: 200 }), body: { currentWorkweeks: [workweek], referenceDate: "2026-09-07" } };
    },
  } as unknown as BrowserApiClient;
}
let invalidatePublished = () => {};
function CalendarCardFixture({ apiClient, ...props }: Omit<Parameters<typeof PublishedTeamWorkweeksCard>[0], "planningState"> & { apiClient: BrowserApiClient }) {
  const planningState = useCalendarPlanningState(apiClient, props.profiles, invalidate => { invalidatePublished = invalidate; });
  return <PublishedTeamWorkweeksCard {...props} planningState={planningState} />;
}
const meta = {
  component: CalendarCardFixture,
  title: "Team Workweek/Molecules/PublishedTeamWorkweeksCard",
  tags: ["layer:molecule", "status:stable"],
} satisfies Meta<typeof CalendarCardFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const KeepsInitialFailureSeparateFromMissingHours: Story = {
  args: { apiClient: client(true), profiles: [profile] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Arbeitszeiten konnten nicht geladen werden.")).toBeVisible();
    await expect(canvas.queryByText("Keine veröffentlichten Arbeitszeiten")).not.toBeInTheDocument();
  },
};
export const RetainsAndNamesTheLastConfirmedScheduleAfterAnUpdateFails: Story = {
  args: { apiClient: client(false), profiles: [profile] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByText("09:00–17:00");
    invalidatePublished();
    await expect(await canvas.findByText("Aktualisierung verzögert. Zuletzt bestätigte Zeiten.")).toBeVisible();
    await waitFor(() => expect(canvas.getAllByText("09:00–17:00").length).toBeGreaterThan(0));
    await expect(canvas.queryByText("Keine veröffentlichten Arbeitszeiten")).not.toBeInTheDocument();
  },
};

function activatingClient(): BrowserApiClient {
  let activationAt: string | null = null;
  return {
    requestJson: async () => {
      activationAt ||= new Date(Date.now() + 500).toISOString();
      const active = Date.now() >= new Date(activationAt).getTime();
      return {response:new Response(null,{status:200}),body:{
        referenceDate:new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()),
        currentWorkweeks:active?[{...workweek,effectiveAt:activationAt}]:[],
        workweeks:[{...workweek,effectiveAt:activationAt}],
      }};
    },
  } as unknown as BrowserApiClient;
}

export const RefreshesAtTheConfirmedActivationBoundary: Story = {
  args:{apiClient:activatingClient(),profiles:[profile]},
  play:async({canvasElement})=>{
    const canvas=within(canvasElement);
    await expect(await canvas.findByText("Für diese Woche sind noch keine Arbeitszeiten veröffentlicht.")).toBeVisible();
    await waitFor(()=>expect(canvas.getAllByText("Arbeitszeiten veröffentlicht").length).toBeGreaterThan(0),{timeout:3000});
    await expect(canvas.getAllByText("Arbeitszeiten veröffentlicht").length).toBeGreaterThan(0);
  },
};


function changingWeekClient(): BrowserApiClient {
  let reads = 0;
  return { requestJson: async () => {
    const first = ++reads === 1;
    if (first) await new Promise<void>((resolve) => window.addEventListener("fixture:release-team-week", () => resolve(), { once: true }));
    return { response: new Response(null, { status: 200 }), body: {
      currentWorkweeks: [{ ...workweek, windows: { ...workweek.windows, monday: [{ start: first ? "09:00" : "11:00", end: "17:00" }] } }],
      referenceDate: "2026-09-14",
    } };
  } } as unknown as BrowserApiClient;
}

export const IgnoresAnOlderWeekResponse: Story = {
  args: { apiClient: changingWeekClient(), profiles: [profile], initialDate: "2026-09-07" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Arbeitswochen werden geladen.");
    await userEvent.click(canvas.getByRole("button", { name: "Nächste Woche" }));
    await canvas.findAllByText("11:00–17:00");
    window.dispatchEvent(new Event("fixture:release-team-week"));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    await expect(canvas.queryByText("09:00–17:00")).not.toBeInTheDocument();
    await expect(canvas.getAllByText("11:00–17:00").length).toBeGreaterThan(0);
  },
};


function cachedWeekClient(): BrowserApiClient {
  let reads = 0;
  return { requestJson: fn(async () => {
    if (++reads > 2) await new Promise(() => {});
    return { response: new Response(null, { status: 200 }), body: {
      currentWorkweeks: [workweek], calendarWorkweeks: [workweek], referenceDate: "2026-09-07",
    } };
  }) } as unknown as BrowserApiClient;
}

export const ReusesAFreshWeekUntilInvalidated: Story = {
  args: { apiClient: cachedWeekClient(), profiles: [profile], initialDate: "2026-09-07" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByText("09:00–17:00");
    await userEvent.click(canvas.getByRole("button", { name: "Nächste Woche" }));
    await canvas.findAllByText("09:00–17:00");
    await userEvent.click(canvas.getByRole("button", { name: "Vorherige Woche" }));
    await expect(await canvas.findAllByText("09:00–17:00")).not.toHaveLength(0);
    await new Promise(resolve => window.setTimeout(resolve, 0));
    await expect(args.apiClient.requestJson).toHaveBeenCalledTimes(2);
    invalidatePublished();
    await waitFor(() => expect(args.apiClient.requestJson).toHaveBeenCalledTimes(3));
    await userEvent.click(canvas.getByRole("button", { name: "Nächste Woche" }));
    await expect(canvas.queryByText("09:00–17:00")).not.toBeInTheDocument();
  },
};

export const WaitsForVisibilityAndRechecksOnlyAnExpiredOrInvalidatedWeek: Story = {
  args: { apiClient: { requestJson: fn(async () => ({
    response: new Response(null, { status: 200 }),
    body: { currentWorkweeks: [workweek], calendarWorkweeks: [workweek], referenceDate: "2026-09-07" },
  })) } as unknown as BrowserApiClient, profiles: [profile], initialDate: "2026-09-07" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByText("09:00–17:00");
    const original = Object.getOwnPropertyDescriptor(document, "visibilityState");
    const now = Date.now;
    const setVisibility = async (value: DocumentVisibilityState) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise(resolve => window.setTimeout(resolve, 0));
    };
    try {
      await setVisibility("hidden");
      invalidatePublished();
      await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      await expect(args.apiClient.requestJson).toHaveBeenCalledTimes(1);
      await setVisibility("visible");
      await waitFor(() => expect(args.apiClient.requestJson).toHaveBeenCalledTimes(2));
      await setVisibility("hidden");
      await setVisibility("visible");
      await expect(args.apiClient.requestJson).toHaveBeenCalledTimes(2);
      await setVisibility("hidden");
      Date.now = () => now() + 60_000;
      await setVisibility("visible");
      await waitFor(() => expect(args.apiClient.requestJson).toHaveBeenCalledTimes(3));
      await expect(canvas.getAllByText("09:00–17:00").length).toBeGreaterThan(0);
    } finally {
      Date.now = now;
      if (original) Object.defineProperty(document, "visibilityState", original);
      else Reflect.deleteProperty(document, "visibilityState");
    }
  },
};
