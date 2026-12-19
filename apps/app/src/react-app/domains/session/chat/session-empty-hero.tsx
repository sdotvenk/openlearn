/** @jsxImportSource react */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Zap } from "lucide-react";

import { useIsMobile } from "@/hooks/use-mobile";
import { DescriptiveButton, DescriptiveButtonTitle } from "@/components/descriptive-button";
import type { ComposerAttachment } from "@/app/types";
import { useCheckDesktopRestriction } from "@/react-app/domains/cloud/desktop-config-provider";
import { persistableComposerDraftText, useComposerStateStore } from "@/react-app/domains/session/surface/composer-state-store";
import { useNewTaskDraftState } from "@/react-app/domains/session/sync/draft-store";
import {
  NewTaskComposer,
  type NewTaskComposerContext,
  type NewTaskComposerHandoff,
} from "./new-task-composer";
import { consumePendingChatSeed, pendingChatSeedEvent } from "./pending-chat-seed";
import { hideEmptyHeroIntroduction } from "./empty-hero-introduction";
import { useOpenLearnProfile } from "@/react-app/shell/profile-setup";

type HeroSuggestion = {
  title: string;
  prompt: string;
};

const DEFAULT_SUGGESTIONS: HeroSuggestion[] = [
  {
    title: "Learn a new topic",
    prompt: "I want to learn something new. Ask me what the topic is and what I already know, then teach the core ideas one step at a time and check my understanding as we go.",
  },
  {
    title: "Explain my notes",
    prompt: "I'm adding my notes, slides or readings. Explain them in plain language, pull out the key ideas and how they connect, then ask me a few questions about them.",
  },
  {
    title: "Quiz me",
    prompt: "Quiz me on a topic I pick. Ask one question at a time, wait for my answer, then tell me what I got right and explain what I missed.",
  },
  {
    title: "Plan my studying",
    prompt: "Help me plan my studying. Ask what I'm preparing for, when it is and how much time I have each week, then make a week-by-week plan.",
  },
];

export type SessionEmptyHeroProps = {
  providerCount: number;
  busy?: boolean;
  onRunTask: (
    prompt: string,
    attachments: ComposerAttachment[],
    handoff?: NewTaskComposerHandoff,
  ) => void | Promise<void>;
  onOpenProviderAuth?: () => void;
  composer?: NewTaskComposerContext | null;
};

export function SessionEmptyHero(props: SessionEmptyHeroProps) {
  const profile = useOpenLearnProfile();
  const persistedDraft = useNewTaskDraftState(props.composer?.draftScope, props.composer?.workspaceId, props.composer?.draftSessionId);
  const [prompt, setPromptState] = useState(() => (
    props.composer?.draftOwnerKey ? useComposerStateStore.getState().sessions[props.composer.draftOwnerKey]?.draft : undefined
  ) ?? persistedDraft.snapshot?.text ?? "");
  const promptRef = useRef(prompt);
  const sendInFlightRef = useRef(false);
  const [sendInFlight, setSendInFlight] = useState(false);
  const [composing, setComposing] = useState(false);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const hideIntroduction = hideEmptyHeroIntroduction(isMobile, composing, prompt, sendInFlight || Boolean(props.busy));

  useEffect(() => {
    const leaveComposer = (event: Event) => {
      if (event.target instanceof Node && !composerDockRef.current?.contains(event.target)) {
        setComposing(false);
      }
    };
    document.addEventListener("pointerdown", leaveComposer);
    document.addEventListener("focusin", leaveComposer);
    return () => {
      document.removeEventListener("pointerdown", leaveComposer);
      document.removeEventListener("focusin", leaveComposer);
    };
  }, []);
  const persistPrompt = persistedDraft.save;
  const setPrompt = useCallback((value: string) => {
    setPromptState(value);
    promptRef.current = value;
    if (sendInFlightRef.current) return;
    persistPrompt({ text: persistableComposerDraftText(value), mode: "prompt" });
  }, [persistPrompt]);
  const checkDesktopRestriction = useCheckDesktopRestriction();
  const canAddProviders = !checkDesktopRestriction({ restriction: "allowCustomProviders" });

  useEffect(() => {
    const seed = () => {
      const draft = consumePendingChatSeed();
      if (draft === null) return;
      setPrompt(draft);
      window.dispatchEvent(new Event("openwork:focusPrompt"));
    };
    seed();
    window.addEventListener(pendingChatSeedEvent, seed);
    return () => window.removeEventListener(pendingChatSeedEvent, seed);
  }, []);

  const submit = async (
    resolvedPrompt: string,
    attachments: ComposerAttachment[],
    handoff?: NewTaskComposerHandoff,
  ) => {
    const trimmedPrompt = resolvedPrompt.trim();
    if ((!trimmedPrompt && !attachments.length) || props.busy) return;
    sendInFlightRef.current = true;
    setSendInFlight(true);
    try {
      const work = props.onRunTask(trimmedPrompt, attachments, handoff);
      persistedDraft.clear();
      await work;
    } catch (error) {
      sendInFlightRef.current = false;
      setSendInFlight(false);
      persistPrompt({ text: persistableComposerDraftText(promptRef.current), mode: "prompt" });
      throw error;
    }
  };

  const firstName = profile?.name.trim().split(/\s+/)[0] ?? "";

  const fillPrompt = (value: string) => {
    setPrompt(value);
    window.dispatchEvent(new Event("openwork:focusPrompt"));
  };

  return (
    <div data-chat-empty-hero className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-4 max-lg:h-full max-lg:min-h-0 max-lg:gap-4 max-lg:overflow-y-auto max-lg:px-3 max-lg:pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <div data-empty-greeting hidden={hideIntroduction} className="text-center max-lg:pt-6">
        <h2 className="text-[28px] font-semibold leading-tight tracking-tight text-foreground max-lg:text-2xl">
          {firstName ? `What do you want to learn, ${firstName}?` : "What do you want to learn?"}
        </h2>
      </div>

      <div ref={composerDockRef} onFocusCapture={() => setComposing(true)} data-empty-composer-dock className="max-lg:sticky max-lg:bottom-0 max-lg:order-last max-lg:mt-auto max-lg:shrink-0 max-lg:bg-dls-surface">
      <NewTaskComposer
        draft={prompt}
        onDraftChange={setPrompt}
        onRunTask={submit}
        busy={props.busy ?? false}
        context={props.composer ?? null}
      />
      </div>

      {canAddProviders && props.providerCount === 0 && props.onOpenProviderAuth ? (
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-3.5 py-3 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-primary/10"
          onClick={props.onOpenProviderAuth}
        >
          <Zap className="size-4 shrink-0 text-primary" />
          <span className="flex-1">Connect a model</span>
          <ArrowRight className="size-3.5 text-muted-foreground" />
        </button>
      ) : null}

      <div data-empty-suggestions hidden={hideIntroduction} className={hideIntroduction ? "hidden" : "grid gap-2 sm:grid-cols-2"}>
        {DEFAULT_SUGGESTIONS.map((suggestion) => (
          <DescriptiveButton
            key={suggestion.title}
            className="min-h-10 items-center rounded-xl bg-card px-3 py-2 text-foreground hover:border-foreground/20 hover:bg-muted/60 max-lg:min-h-11"
                        onClick={() => fillPrompt(suggestion.prompt)}
          >
            <DescriptiveButtonTitle>{suggestion.title}</DescriptiveButtonTitle>
          </DescriptiveButton>
        ))}
      </div>
    </div>
  );
}
