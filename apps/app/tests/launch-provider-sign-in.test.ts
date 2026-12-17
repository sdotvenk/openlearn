import { expect, test } from "bun:test";
import { needsProviderSignIn } from "../src/react-app/domains/connections/provider-auth/use-session-provider-auth";

test("launch asks for a provider sign-in only when nothing but keyless free models is connected", () => {
  const zen = { id: "opencode", source: "custom" };
  const openai = { id: "openai", source: "api" };
  expect(needsProviderSignIn([zen, openai], [])).toBe(true);
  expect(needsProviderSignIn([zen, openai], ["opencode"])).toBe(true);
  expect(needsProviderSignIn([zen, openai], ["openai"])).toBe(false);
  expect(needsProviderSignIn([{ id: "opencode", source: "api" }], ["opencode"])).toBe(false);
});
