/** @jsxImportSource react */
import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReactNode } from "react";
import type { OpenLearnProfile } from "../src/app/lib/openwork-server";

const ownsDom = !GlobalRegistrator.isRegistered;
if (ownsDom) GlobalRegistrator.register({ url: "http://localhost/" });
afterAll(async () => {
  if (ownsDom) await GlobalRegistrator.unregister();
});

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const withQuery = (node: ReactNode) => <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>;
const { ProfileSetupGate, useProfileReady } = await import("../src/react-app/shell/profile-setup");

test("first launch asks for a name, saves it to the server once, and stays away afterwards", async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.removeItem("openlearn.profile.v1");
  const saved: OpenLearnProfile[] = [];
  const client = {
    getOpenLearnProfile: async () => null,
    setOpenLearnProfile: async (profile: OpenLearnProfile) => {
      saved.push(profile);
      return profile;
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(withQuery(<ProfileSetupGate client={client} />)); });
    await settle();
    expect(container.querySelector("[data-testid=profile-setup]")).not.toBeNull();
    const submit = container.querySelector<HTMLButtonElement>("button[type=submit]");
    expect(submit?.disabled).toBe(true);

    const input = container.querySelector<HTMLInputElement>("input[aria-label='Your name']");
    if (!input) throw new Error("name field missing");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "  Ada ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit?.disabled).toBe(false);
    await act(async () => { submit?.click(); });

    expect(saved).toEqual([{ name: "Ada", picture: null }]);
    expect(container.querySelector("[data-testid=profile-setup]")).toBeNull();
    expect(window.localStorage.getItem("openlearn.profile.v1")).toBe("done");

    await act(async () => { root.render(withQuery(<ProfileSetupGate client={{ ...client, getOpenLearnProfile: async () => { throw new Error("not asked again"); } }} />)); });
    expect(container.querySelector("[data-testid=profile-setup]")).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    window.localStorage.removeItem("openlearn.profile.v1");
  }
});

test("useProfileReady flips when the name is saved", async () => {
  window.localStorage.removeItem("openlearn.profile.v1");
  const seen: boolean[] = [];
  function Probe() {
    seen.push(useProfileReady());
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = { getOpenLearnProfile: async () => null, setOpenLearnProfile: async (profile: OpenLearnProfile) => profile };
  try {
    await act(async () => { root.render(withQuery(<><Probe /><ProfileSetupGate client={client} /></>)); });
    await settle();
    expect(seen.at(-1)).toBe(false);
    const input = container.querySelector<HTMLInputElement>("input[aria-label='Your name']");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Ada");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { container.querySelector<HTMLButtonElement>("button[type=submit]")?.click(); });
    expect(seen.at(-1)).toBe(true);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    window.localStorage.removeItem("openlearn.profile.v1");
  }
});

test("a profile already on file skips setup", async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.removeItem("openlearn.profile.v1");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    const client = { getOpenLearnProfile: async () => ({ name: "Ada", picture: null }), setOpenLearnProfile: async () => null };
    await act(async () => { root.render(withQuery(<ProfileSetupGate client={client} />)); });
    await settle();
    expect(container.querySelector("[data-testid=profile-setup]")).toBeNull();
    expect(window.localStorage.getItem("openlearn.profile.v1")).toBe("done");
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    window.localStorage.removeItem("openlearn.profile.v1");
  }
});
