import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { PlanningFilters } from "./planning-filters";
import { DEFAULT_PLANNING_FILTERS } from "../model/planning-board-query";

const current = { id: "selected-initiative", title: "Synthetic selected Initiative" };
const initiatives = [current, { id: "off-page-initiative", title: "Synthetic off-page Initiative" }];
function ParentOptionsFlow() {
  const [filters, setFilters] = useState({ ...DEFAULT_PLANNING_FILTERS, initiativeId: current.id });
  return <><output aria-label="Gewählte Initiative">{filters.initiativeId}</output><PlanningFilters
    filters={filters} profiles={[]} initiatives={initiatives} workstreams={[]}
    expanded visibleCount={1} totalCount={1} onExpandedChange={() => undefined} onChange={setFilters} /></>;
}
const meta = { title: "Planning/Scalar parent options", component: ParentOptionsFlow, parameters: { layout: "fullscreen" } } satisfies Meta<typeof ParentOptionsFlow>;
export default meta;
type Story = StoryObj<typeof meta>;
export const OffPageInitiativeRemainsSelectableWithoutAnItemRecord: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement), screen = within(document.body);
  await expect(canvas.getByLabelText("Gewählte Initiative")).toHaveTextContent(current.id);
  await userEvent.click(canvas.getByRole("combobox", { name: "Nach Initiative filtern" }));
  await userEvent.click(await screen.findByRole("option", { name: initiatives[1].title }));
  await expect(canvas.getByLabelText("Gewählte Initiative")).toHaveTextContent(initiatives[1].id);
  await userEvent.click(canvas.getByRole("combobox", { name: "Nach Initiative filtern" }));
  await userEvent.click(await screen.findByRole("option", { name: current.title }));
  await expect(canvas.getByLabelText("Gewählte Initiative")).toHaveTextContent(current.id);
} };
