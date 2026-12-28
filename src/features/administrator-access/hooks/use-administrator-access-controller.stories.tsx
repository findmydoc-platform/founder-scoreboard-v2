import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { useState } from "react";
import { expect, userEvent, waitFor } from "storybook/test";
import { inactiveAdministratorAccess, type AdministratorAccessSnapshot } from "../model/administrator-access";
import type { BrowserApiClient, BrowserApiJsonResult } from "@/lib/browser-api-client";
import { useAdministratorAccessController } from "./use-administrator-access-controller";

function accessRequests() {
  const pending: PromiseWithResolvers<BrowserApiJsonResult<unknown>>[] = [];
  const client: BrowserApiClient = {
    requestJson: <T,>() => {
      const request = Promise.withResolvers<BrowserApiJsonResult<unknown>>();
      pending.push(request);
      return request.promise as Promise<BrowserApiJsonResult<T>>;
    },
    requestForm: async () => { throw new Error("Unexpected form"); },
    requestBlob: async () => { throw new Error("Unexpected blob"); },
  };
  return { client, pending };
}

function result(administratorAccess: AdministratorAccessSnapshot) {
  return { response: new Response(null), body: { administratorAccess } };
}

function activeAccess() {
  return { eligible: true, active: true, expiresAt: new Date(Date.now() + 60_000).toISOString() };
}

function AccessIndicator({ client }: { client: BrowserApiClient }) {
  const access = useAdministratorAccessController({
    apiClient: client,
    platformRole: "viewer",
    initialAccess: activeAccess(),
  });
  return <>
    <output>{access.administratorAccess.active ? "Aktiv" : "Inaktiv"}</output>
    <button onClick={() => void access.revalidate()}>Prüfen</button>
    <button onClick={() => void access.end()}>Beenden</button>
    <button disabled={access.busy} onClick={() => void access.activate()}>Aktivieren</button>
  </>;
}

function AccessPage({ client }: { client: BrowserApiClient }) {
  const [shown, setShown] = useState(true);
  return shown ? <>
    <AccessIndicator client={client} />
    <button onClick={() => setShown(false)}>Verlassen</button>
  </> : <p>Andere Seite</p>;
}

const meta = {
  title: "Administration/Access checks",
  component: AccessPage,
  parameters: { nextjs: { appDirectory: true, navigation: { pathname: "/administration" } } },
} satisfies Meta<typeof AccessPage>;
export default meta;
type Story = StoryObj;

export const VisibleAndFocusShareTheCurrentCheck: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0].resolve(result(activeAccess()));
    await pending[0].promise;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await expect(pending).toHaveLength(2);
    pending[1].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
    await expect(getRouter().replace.mock.calls).toEqual([["/planning"]]);
  },
};

export const RetryAfterNetworkFailure: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    pending[0].reject(new Error("Offline"));
    await Promise.resolve();
    window.dispatchEvent(new Event("focus"));
    pending[1].resolve({ response: new Response(null, { status: 503 }), body: null });
    await pending[1].promise;
    await expect(canvas.getByText("Aktiv")).toBeVisible();
    window.dispatchEvent(new Event("focus"));
    pending[2].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
  },
};

export const ExplicitCheckSupersedesPendingRead: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Prüfen" }));
    pending[0].resolve(result(activeAccess()));
    await pending[0].promise;
    window.dispatchEvent(new Event("focus"));
    await expect(pending).toHaveLength(2);
    pending[1].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
  },
};

export const RevocationSupersedesLateActivation: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    const activate = canvas.getByRole("button", { name: "Aktivieren" });
    await userEvent.click(activate);
    await userEvent.click(canvas.getByRole("button", { name: "Prüfen" }));
    pending[2].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
    pending[1].resolve(result(activeAccess()));
    await pending[1].promise;
    await waitFor(() => expect(activate).toBeEnabled());
    await expect(canvas.getByText("Inaktiv")).toBeVisible();
  },
};

export const NewerCheckStillAppliesAfterActivation: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Aktivieren" }));
    await userEvent.click(canvas.getByRole("button", { name: "Prüfen" }));
    pending[1].resolve(result(activeAccess()));
    await pending[1].promise;
    pending[2].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
  },
};

export const FailedCheckDoesNotCancelEnd: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Beenden" }));
    await userEvent.click(canvas.getByRole("button", { name: "Prüfen" }));
    pending[2].resolve({ response: new Response(null, { status: 503 }), body: null });
    await pending[2].promise;
    pending[1].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
    await expect(getRouter().replace.mock.calls).toEqual([["/planning"]]);
  },
};

export const ExpiredResponseAfterLeavingDoesNotRedirect: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Verlassen" }));
    pending[0].resolve(result(inactiveAdministratorAccess));
    await pending[0].promise;
    await expect(getRouter().replace).not.toHaveBeenCalled();
  },
};

export const EndRedirectsOnceAndInvalidatesLateRead: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Beenden" }));
    pending[1].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
    pending[0].resolve(result(activeAccess()));
    await pending[0].promise;
    await expect(canvas.getByText("Inaktiv")).toBeVisible();
    await expect(getRouter().replace.mock.calls).toEqual([["/planning"]]);
  },
};

export const DelayedEndAfterLeavingDoesNotRedirect: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    await userEvent.click(canvas.getByRole("button", { name: "Beenden" }));
    await userEvent.click(canvas.getByRole("button", { name: "Verlassen" }));
    pending[1].resolve(result(inactiveAdministratorAccess));
    await pending[1].promise;
    await expect(getRouter().replace).not.toHaveBeenCalled();
  },
};

export const ReturningInvalidatesPrecedingAutomaticCheck: Story = {
  play: async ({ mount }) => {
    const { client, pending } = accessRequests();
    const canvas = await mount(<AccessPage client={client} />);
    const original = Object.getOwnPropertyDescriptor(document, "visibilityState");
    try {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    } finally {
      if (original) Object.defineProperty(document, "visibilityState", original);
      else Reflect.deleteProperty(document, "visibilityState");
    }
    await expect(pending).toHaveLength(2);
    pending[1].resolve(result(inactiveAdministratorAccess));
    await expect(await canvas.findByText("Inaktiv")).toBeVisible();
    pending[0].resolve(result(activeAccess()));
    await pending[0].promise;
    await expect(canvas.getByText("Inaktiv")).toBeVisible();
  },
};
