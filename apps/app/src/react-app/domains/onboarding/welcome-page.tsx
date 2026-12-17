/** @jsxImportSource react */
import { useEffect, type Ref } from "react";

import { t } from "../../../i18n";
import { useBootState } from "../../shell/boot-state";
import {
  Page,
  PageTitlebarRegion,
} from "@/components/page";
import { BrandBoard, BrandCard, BrandHeading, BrandLockup } from "../../shell/brand-board";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollAreaViewport } from "@/components/ui/scroll-area";

type WelcomePageProps = {
  ref?: Ref<HTMLDivElement>;
  onGetStarted: () => void;
  getStartedLabel?: string;
  busy?: boolean;
  error?: string | null;
  manualFolder?: string;
  onManualFolderChange?: (value: string) => void;
  onUseManualFolder?: () => void;
  showManualFolder?: boolean;
  onTeamSignIn?: () => void;
  onJoinOrganization?: () => void;
};

export function WelcomePage({
  ref,
  onGetStarted,
  getStartedLabel,
  busy,
  error,
  manualFolder,
  onManualFolderChange,
  onUseManualFolder,
  showManualFolder,
  onTeamSignIn,
  onJoinOrganization,
}: WelcomePageProps) {
  const { markRouteReady } = useBootState();

  useEffect(() => {
    markRouteReady();
  }, [markRouteReady]);

  return (
    <Page ref={ref} className="min-h-dvh">
      <PageTitlebarRegion />

      <ScrollArea className="relative z-10">
        <ScrollAreaViewport>
          <BrandBoard>
            <BrandLockup size="lg" />
            <div className="w-full max-w-[520px]"><BrandCard className="sm:p-10">
              <BrandHeading>{t("welcome.title")}</BrandHeading>

              <div className="mt-8 flex flex-col gap-3">
                {onTeamSignIn ? (
                  <Button
                    type="button"
                    size="lg"
                    className="h-12 w-full rounded-full bg-[#F0A23A] text-[15px] font-semibold text-[#1B2320] hover:bg-[#F8BD5E]"
                    onClick={onTeamSignIn}
                    disabled={busy}
                    data-testid="welcome-team-signin"
                  >
                    {t("welcome.sign_in_cloud")}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  size="lg"
                  variant={onTeamSignIn ? "outline" : "default"}
                  className={`h-12 w-full rounded-full text-[15px] font-semibold ${onTeamSignIn ? "" : "bg-[#F0A23A] text-[#1B2320] hover:bg-[#F8BD5E]"}`}
                  onClick={onGetStarted}
                  disabled={busy}
                  data-testid="welcome-use-without-cloud"
                >
                  {busy
                    ? t("welcome.creating_workspace")
                    : (getStartedLabel || t(onTeamSignIn ? "welcome.use_without_cloud" : "welcome.get_started"))}
                </Button>

                {onJoinOrganization ? (
                <div className="pt-2">
                  <button
                    type="button"
                    className="w-full rounded-lg px-3 py-2 text-center text-sm text-[#5A645F] transition-colors hover:bg-[#E4DECF]/50 hover:text-[#1B2320]"
                    onClick={onJoinOrganization}
                    data-testid="welcome-join-org"
                  >
                    <span className="font-medium">
                      {t("welcome.join_org")}
                    </span>
                  </button>
                </div>
                ) : null}

                {error ? (
                  <p className="text-center text-xs text-destructive">{error}</p>
                ) : null}

                {showManualFolder ? (
                  <div className="rounded-xl border border-dashed border-border p-3">
                    <label className="grid gap-2 text-xs font-medium text-muted-foreground">
                      Daytona folder path
                      <input
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm font-normal text-foreground outline-none focus:border-ring"
                        value={manualFolder ?? ""}
                        onChange={(event) => onManualFolderChange?.(event.target.value)}
                        placeholder="/workspace/my-project"
                      />
                    </label>
                    <Button
                      className="mt-2 w-full"
                      variant="outline"
                      onClick={onUseManualFolder}
                      disabled={busy || !manualFolder?.trim()}
                    >
                      Use this folder
                    </Button>
                  </div>
                ) : null}
              </div>
            </BrandCard></div>
          </BrandBoard>
        </ScrollAreaViewport>
      </ScrollArea>
    </Page>
  );
}
