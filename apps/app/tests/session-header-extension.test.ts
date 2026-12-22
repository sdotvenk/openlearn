import { expect, test } from "bun:test";
import { sessionExtensionsAddHeader, type SessionExtensions } from "../src/react-app/kernel/session-extensions";

const Nothing = () => null;
const extensions: SessionExtensions = {
  SidebarSection: Nothing,
  HeaderTitle: Nothing,
  Greeting: Nothing,
  ProposalCard: Nothing,
  TranscriptFooter: Nothing,
  Panel: Nothing,
  proposalCards: false,
  ownedSessionIds: new Set(["agent-chat"]),
  hiddenSidebarSessionIds: new Set(),
  composerPlaceholders: new Map(),
};

test("only a chat the extension owns keeps a header bar", () => {
  expect(sessionExtensionsAddHeader(extensions, "agent-chat")).toBe(true);
  expect(sessionExtensionsAddHeader(extensions, "ordinary-chat")).toBe(false);
  expect(sessionExtensionsAddHeader(extensions, null)).toBe(false);
});
