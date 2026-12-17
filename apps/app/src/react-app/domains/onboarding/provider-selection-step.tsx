/** @jsxImportSource react */
import type { Ref } from "react";
import {
  Page,
  PageHeader,
  PageTitlebarRegion,
} from "@/components/page";
import { Button } from "@/components/ui/button";
import { BOARD_STYLE, BrandHeading, BrandLockup } from "../../shell/brand-board";
import { KeyRoundIcon, SkipForwardIcon, SparklesIcon } from "lucide-react";

type ProviderSelectionStepProps = {
  ref?: Ref<HTMLDivElement>;
  showOpenWorkModels?: boolean;
  onOpenWorkModels: () => void;
  onBringYourOwn: () => void;
  onSkip: () => void;
};

export function ProviderSelectionStep({
  ref,
  showOpenWorkModels = true,
  onOpenWorkModels,
  onBringYourOwn,
  onSkip,
}: ProviderSelectionStepProps) {
  return (
    <div ref={ref} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 overflow-y-auto px-6 py-16" style={BOARD_STYLE}>
      <PageTitlebarRegion />
      <BrandLockup size="md" />

      <div className="relative z-10 w-full max-w-md rounded-[20px] bg-[#F7F3E8] px-8 py-9 text-[#1B2320] shadow-[0_18px_44px_rgba(0,0,0,0.22)]">
        <PageHeader className="mb-7 text-center">
          <BrandHeading>Choose a model</BrandHeading>
        </PageHeader>

        <div className="space-y-3">
          {showOpenWorkModels ? (
            <button
              type="button"
              className="flex w-full items-center gap-4 rounded-xl border border-[#F0A23A] bg-[#F0A23A]/10 p-4 text-left transition-colors hover:bg-[#F0A23A]/20"
              onClick={onOpenWorkModels}
            >
              <SparklesIcon className="size-5 shrink-0 text-[#B8741C]" />
              <div>
                <div className="text-sm font-medium text-[#1B2320]">
                  Use OpenWork Models
                </div>
              </div>
            </button>
          ) : null}

          <button
            type="button"
            className="flex w-full items-center gap-4 rounded-xl border border-[#E4DECF] bg-white p-4 text-left transition-colors hover:border-[#F0A23A]"
            onClick={onBringYourOwn}
          >
            <KeyRoundIcon className="size-5 shrink-0 text-[#5A645F]" />
            <div>
              <div className="text-sm font-medium text-[#1B2320]">
                Bring your own API key
              </div>
            </div>
          </button>

          <div className="pt-1 text-center">
            <Button variant="ghost" size="sm" onClick={onSkip}>
              <SkipForwardIcon className="mr-1.5 size-3.5" />
              Skip and use the free model
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
