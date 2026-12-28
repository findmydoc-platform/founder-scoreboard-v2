import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, within } from "storybook/test";
import { setAdvancingStoryDate } from "../../../../tests/helpers/story-date";
import { productUpdates } from "../model/product-update-registry";
import { ProductUpdatesProvider } from "./product-updates-provider";

function GallerySession() {
  const [profile, setProfile] = useState("gallery-a");
  return <>
    <button onClick={() => setProfile("gallery-b")}>Profil wechseln</button>
    <output>{profile}</output>
    <ProductUpdatesProvider profileId={profile} />
  </>;
}

const meta = {
  title: "Help/Product updates lifetime", component: GallerySession,
  beforeEach: () => {
    const restore = setAdvancingStoryDate("2026-12-27T12:00:00Z");
    const key = "founderops.product-updates.seen.gallery-b";
    const prior = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify(productUpdates.map(update => update.id)));
    return () => {
      if (prior === null) localStorage.removeItem(key); else localStorage.setItem(key, prior);
      restore();
    };
  },
} satisfies Meta<typeof GallerySession>;
export default meta;

export const AlreadySeenByTheNewProfile: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = await canvas.findByRole("dialog");
    fireEvent.click(canvas.getByText("Profil wechseln"));
    await canvas.findByText("gallery-b");
    await expect(dialog).not.toBeInTheDocument();
  },
};
