/** @jsxImportSource react */
import type { Ref } from "react";
import {
  Page,
  PageTitlebarRegion,
} from "@/components/page";
import { Button } from "@/components/ui/button";
import { BOARD_STYLE, BRAND_ROW, BrandHeading, BrandSheet, BrandTopBar } from "../../shell/brand-board";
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
    <div ref={ref} className="fixed inset-0 z-50 flex flex-col overflow-y-auto font-sans" style={BOARD_STYLE}>
      <PageTitlebarRegion />
      <BrandTopBar />
      <BrandSheet>
        <BrandHeading>Choose a model</BrandHeading>

        <div className="flex max-w-[420px] flex-col gap-3">
          {showOpenWorkModels ? (
            <button
              type="button"
              className={BRAND_ROW}
              onClick={onOpenWorkModels}
            >
              <SparklesIcon className="size-5 shrink-0 text-[#5A645F]" />
              <div>
                <div>
                  Use OpenWork Models
                </div>
              </div>
            </button>
          ) : null}

          <button
            type="button"
            className={BRAND_ROW}
            onClick={onBringYourOwn}
          >
            <KeyRoundIcon className="size-5 shrink-0 text-[#5A645F]" />
            <div>
              <div>
                Bring your own API key
              </div>
            </div>
          </button>

          <div className="pt-1">
            <Button variant="ghost" size="sm" onClick={onSkip}>
              <SkipForwardIcon className="mr-1.5 size-3.5" />
              Skip and use the free model
            </Button>
          </div>
        </div>
      </BrandSheet>
    </div>
  );
}
