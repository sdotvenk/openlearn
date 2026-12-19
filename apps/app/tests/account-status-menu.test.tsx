/** @jsxImportSource react */
import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const ownedDom = !GlobalRegistrator.isRegistered && typeof document === "undefined";
let createRoot: typeof import("react-dom/client")["createRoot"];
let AccountStatusMenu: typeof import("../src/react-app/domains/session/sidebar/account-status-menu")["AccountStatusMenu"];
let ShellConfigProvider: typeof import("../src/react-app/shell/shell-config")["ShellConfigProvider"];
let root: Root | null = null;
let host: HTMLDivElement;
let previousAct: unknown;

mock.module("../src/react-app/shell/control/control-provider", () => ({
  useControlAction: () => {},
}));

beforeAll(async () => {
  if (ownedDom) GlobalRegistrator.register({ url: "http://localhost/" });
  createRoot = (await import("react-dom/client")).createRoot;
  AccountStatusMenu = (await import("../src/react-app/domains/session/sidebar/account-status-menu")).AccountStatusMenu;
  ShellConfigProvider = (await import("../src/react-app/shell/shell-config")).ShellConfigProvider;
});
afterAll(async () => { if (ownedDom) await GlobalRegistrator.unregister(); });
beforeEach(() => {
  previousAct = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  host.remove();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", previousAct);
});

async function render(input: { profileName?: string; onSettings: () => void; onFeedback: () => void }) {
  const queryClient = new QueryClient();
  if (input.profileName) queryClient.setQueryData(["openlearn-profile"], { name: input.profileName, picture: null });
  await act(async () => root?.render(
    <QueryClientProvider client={queryClient}>
      <ShellConfigProvider>
        <AccountStatusMenu
          clientConnected
          openworkServerStatus="connected"
          showConnectionStatus
          onOpenAccountSettings={input.onSettings}
          onSendFeedback={input.onFeedback}
        />
      </ShellConfigProvider>
    </QueryClientProvider>,
  ));
}

test("the footer shows the student and opens settings, with no cloud sign-in", async () => {
  let settings = 0;
  let feedback = 0;
  await render({ profileName: "Ada", onSettings: () => { settings += 1; }, onFeedback: () => { feedback += 1; } });
  expect(host.textContent).toContain("Ada");
  expect(host.textContent).not.toContain("Sign in");
  expect(host.textContent).not.toContain("OpenWork");
  await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="account-status-menu"]')?.click(); });
  expect(settings).toBe(1);
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Feedback"]')?.click(); });
  expect(feedback).toBe(1);
});

test("without a profile the footer still shows a profile entry", async () => {
  await render({ onSettings: () => {}, onFeedback: () => {} });
  expect(host.querySelector('[data-testid="account-status-menu"]')?.textContent).toBe("Profile");
});
