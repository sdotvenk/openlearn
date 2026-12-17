/** @jsxImportSource react */
import { useEffect, type Ref } from "react";

import { t } from "../../../i18n";
import { useBootState } from "../../shell/boot-state";
import {
  Page,
  PageTitlebarRegion,
} from "@/components/page";
import { BRAND_BUTTON_PAPER, BRAND_BUTTON_PRIMARY, BrandBoard, BrandHeading } from "../../shell/brand-board";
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
          <BrandBoard sheet>
              <BrandHeading>{t("welcome.title")}</BrandHeading>

              <div className="flex max-w-[360px] flex-col gap-3">
                {onTeamSignIn ? (
                  <button
                    type="button"
                    className={BRAND_BUTTON_PRIMARY}
                    onClick={onTeamSignIn}
                    disabled={busy}
                    data-testid="welcome-team-signin"
                  >
                    {t("welcome.sign_in_cloud")}
                  </button>
                ) : null}

                <button
                  type="button"
                  className={onTeamSignIn ? BRAND_BUTTON_PAPER : BRAND_BUTTON_PRIMARY}
                  onClick={onGetStarted}
                  disabled={busy}
                  data-testid="welcome-use-without-cloud"
                >
                  {busy
                    ? t("welcome.creating_workspace")
                    : (getStartedLabel || t(onTeamSignIn ? "welcome.use_without_cloud" : "welcome.get_started"))}
                </button>

                {onJoinOrganization ? (
                <div>
                  <button
                    type="button"
                    className="w-fit py-2 text-left text-sm text-[#5A645F] transition-colors hover:text-[#1B2320]"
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
          </BrandBoard>
        </ScrollAreaViewport>
      </ScrollArea>
    </Page>
  );
}
