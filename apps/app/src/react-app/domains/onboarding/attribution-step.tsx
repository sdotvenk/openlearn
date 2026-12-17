/** @jsxImportSource react */
import { useState, type Ref } from "react";

import {
  PageHeader,
  PageTitlebarRegion,
} from "@/components/page";
import { Button } from "@/components/ui/button";
import { BOARD_STYLE, BrandHeading, BrandLockup } from "../../shell/brand-board";
import { Textarea } from "@/components/ui/textarea";
import {
  BotIcon,
  GithubIcon,
  MessageCircleIcon,
  SearchIcon,
  SkipForwardIcon,
  UsersIcon,
} from "lucide-react";

export type AttributionSource =
  | "ai_assistant"
  | "search"
  | "social"
  | "github"
  | "friend_or_colleague";

type AttributionOption = {
  source: AttributionSource;
  label: string;
  icon: typeof BotIcon;
};

const options: AttributionOption[] = [
  {
    source: "ai_assistant",
    label: "An AI assistant",
    icon: BotIcon,
  },
  {
    source: "search",
    label: "Search",
    icon: SearchIcon,
  },
  {
    source: "social",
    label: "Social media",
    icon: MessageCircleIcon,
  },
  {
    source: "github",
    label: "GitHub or open source community",
    icon: GithubIcon,
  },
  {
    source: "friend_or_colleague",
    label: "A friend or colleague",
    icon: UsersIcon,
  },
];

type AttributionStepProps = {
  ref?: Ref<HTMLDivElement>;
  onSubmit: (source: AttributionSource, aiPrompt?: string) => void;
  onSkip: () => void;
};

export function AttributionStep({ ref, onSubmit, onSkip }: AttributionStepProps) {
  const [aiSelected, setAiSelected] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");

  return (
    <div ref={ref} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 overflow-y-auto px-6 py-16" style={BOARD_STYLE}>
      <PageTitlebarRegion />
      <BrandLockup size="md" />

      <div className="relative z-10 w-full max-w-md rounded-[20px] bg-[#F7F3E8] px-8 py-9 text-[#1B2320] shadow-[0_18px_44px_rgba(0,0,0,0.22)]">
        <PageHeader className="mb-7 text-center">
          <BrandHeading>How did you hear about OpenLearn?</BrandHeading>
        </PageHeader>

        {aiSelected ? (
          <div className="space-y-3">
            <div className="text-sm font-medium text-[#1B2320]">
              What did you ask the AI?
            </div>
            <Textarea
              autoFocus
              value={aiPrompt}
              onChange={(event) => setAiPrompt(event.target.value)}
              placeholder={'e.g. "best open source alternative to Claude Cowork"'}
              rows={3}
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSubmit("ai_assistant")}
              >
                Skip this part
              </Button>
              <Button size="sm" onClick={() => onSubmit("ai_assistant", aiPrompt)}>
                Continue
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {options.map((option) => (
              <button
                key={option.source}
                type="button"
                className="flex w-full items-center gap-4 rounded-xl border border-[#E4DECF] bg-white p-4 text-left transition-colors hover:border-[#F0A23A]"
                onClick={() => {
                  if (option.source === "ai_assistant") {
                    setAiSelected(true);
                    return;
                  }
                  onSubmit(option.source);
                }}
              >
                <option.icon className="size-5 shrink-0 text-[#5A645F]" />
                <div>
                  <div className="text-sm font-medium text-[#1B2320]">
                    {option.label}
                  </div>
                </div>
              </button>
            ))}

            <div className="pt-1 text-center">
              <Button variant="ghost" size="sm" onClick={onSkip}>
                <SkipForwardIcon className="mr-1.5 size-3.5" />
                Skip
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
