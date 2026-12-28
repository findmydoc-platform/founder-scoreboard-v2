import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { vi } from "vitest";
import { useModalDialog } from "./use-modal-dialog";

function ModalDialogStory() {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const dialog = useModalDialog<HTMLDivElement>({ open, onClose: () => setOpen(false) });
  const confirmation = useModalDialog<HTMLDivElement>({ open: confirming, onClose: () => setConfirming(false) });

  return <>
    <button type="button" onClick={() => setOpen(true)}>Öffnen</button>
    {open && <div ref={dialog} role="dialog" aria-modal="true" aria-label="Bearbeiten">
      <label>Titel<input data-autofocus /></label>
      <label>Hinweis<input /></label>
      <button type="button" onClick={() => setConfirming(true)}>Prüfen</button>
    </div>}
    {confirming && <div ref={confirmation} role="dialog" aria-modal="true" aria-label="Bestätigen">
      <button type="button" onClick={() => setConfirming(false)}>Zurück</button>
    </div>}
  </>;
}

const meta = { title: "Shared/Hooks/useModalDialog", component: ModalDialogStory } satisfies Meta<typeof ModalDialogStory>;
export default meta;
type Story = StoryObj<typeof meta>;

export const PreservesTypingBeforeInitialFocus: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      await userEvent.click(canvas.getByRole("button", { name: "Öffnen" }));
      const note = canvas.getByRole("textbox", { name: "Hinweis" });
      await userEvent.type(note, "A");
      vi.advanceTimersToNextFrame();
      await userEvent.keyboard("B");
      await expect(note).toHaveFocus();
      await expect(note).toHaveValue("AB");
      await expect(canvas.getByRole("textbox", { name: "Titel" })).toHaveValue("");
    } finally {
      vi.useRealTimers();
    }
  },
};

export const ClosingAConfirmationDoesNotInterruptNewTyping: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Öffnen" }));
    await userEvent.click(canvas.getByRole("button", { name: "Prüfen" }));
    const back = canvas.getByRole("button", { name: "Zurück" });
    await waitFor(() => expect(back).toHaveFocus());
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      await userEvent.click(back);
      const note = canvas.getByRole("textbox", { name: "Hinweis" });
      await userEvent.type(note, "A");
      vi.advanceTimersToNextFrame();
      await userEvent.keyboard("B");
      await expect(note).toHaveFocus();
      await expect(note).toHaveValue("AB");
    } finally { vi.useRealTimers(); }
  },
};

export const RestoresFocusAcrossNestedDialogs: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const opener = canvas.getByRole("button", { name: "Öffnen" });
    await userEvent.click(opener);
    await waitFor(() => expect(canvas.getByRole("textbox", { name: "Titel" })).toHaveFocus());
    const check = canvas.getByRole("button", { name: "Prüfen" });
    await userEvent.click(check);
    const confirmation = canvas.getByRole("dialog", { name: "Bestätigen" });
    const back = within(confirmation).getByRole("button", { name: "Zurück" });
    await waitFor(() => expect(back).toHaveFocus());
    await userEvent.tab();
    await expect(back).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(check).toHaveFocus());
    await expect(canvas.getByRole("dialog", { name: "Bearbeiten" })).toBeVisible();
    await expect(confirmation).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  },
};
