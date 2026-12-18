import { afterEach, expect, test } from "bun:test";
import { openWorkServiceEnabled, OPENWORK_SERVICES, parseOpenWorkServices } from "../src/app/lib/openwork-deployment";
import { resolvePosthogKey } from "../src/app/lib/analytics-key";
import { checkDesktopAppRestriction, showsRetiredOpencodeZen } from "../src/app/cloud/desktop-app-restrictions";
import { getGlobalSettingsTabs, getSettingsNavGroups } from "../src/react-app/domains/settings/shell/settings-page";

const previous = process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
afterEach(() => {
  if (previous === undefined) delete process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
  else process.env.VITE_OPENLEARN_OPENWORK_SERVICES = previous;
});

test("every OpenWork hosted service is off unless a build names it", () => {
  delete process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
  for (const service of OPENWORK_SERVICES) expect(openWorkServiceEnabled(service)).toBe(false);
  expect([...parseOpenWorkServices("cloud, Models ,bogus")]).toEqual(["cloud", "models"]);
  expect([...parseOpenWorkServices("all")]).toEqual([...OPENWORK_SERVICES]);
});

test("analytics sends nothing to OpenWork's PostHog by default", () => {
  delete process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
  expect(resolvePosthogKey(undefined, false)).toBe("");
  expect(resolvePosthogKey("phc_example", false)).toBe("");
  process.env.VITE_OPENLEARN_OPENWORK_SERVICES = "analytics";
  expect(resolvePosthogKey("phc_example", false)).toBe("phc_example");
});

test("OpenCode Zen stays available while OpenWork Models is off", () => {
  delete process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
  expect(checkDesktopAppRestriction({ config: null, restriction: "allowZenModel" })).toBe(false);
  expect(showsRetiredOpencodeZen({ providerIds: [], query: "" })).toBe(false);
  process.env.VITE_OPENLEARN_OPENWORK_SERVICES = "models";
  expect(checkDesktopAppRestriction({ config: null, restriction: "allowZenModel" })).toBe(true);
});

test("settings leave out cloud account, usage, devices and computer use", () => {
  delete process.env.VITE_OPENLEARN_OPENWORK_SERVICES;
  const groups = getSettingsNavGroups({ developerMode: false, capabilities: { autoUpdate: true }, checkRestriction: () => false });
  expect(groups.cloud).toEqual([]);
  expect(getGlobalSettingsTabs(false, { autoUpdate: true }, { desktop: true })).not.toContain("computer");
});
