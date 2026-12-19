/** @jsxImportSource react */
import { useEffect, useMemo, useRef, useState } from "react";
import { MessageCircleMore, Settings, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import type { OpenworkServerStatus } from "../../../../app/lib/openwork-server";
import { useControlAction, type OpenworkControlAction } from "../../../shell/control/control-provider";
import { useShellConfig } from "../../../shell/shell-config";
import { ProfileAvatar, useOpenLearnProfile } from "../../../shell/profile-setup";

const BOOT_STARTED_AT = Date.now();
const INITIALIZING_MS = 15_000;

type StatusDotVariant = "connected" | "loading" | "partial" | "disconnected";

function StatusDot({ variant }: { variant: StatusDotVariant }) {
  return (
    <span className="relative flex size-2 shrink-0 items-center justify-center">
      {variant === "loading" ? (
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-9/35" />
      ) : null}
      <span
        className={cn(
          "relative inline-flex size-2 rounded-full",
          variant === "connected" && "bg-green-9",
          variant === "loading" && "bg-amber-9",
          variant === "partial" && "bg-amber-9",
          variant === "disconnected" && "bg-red-9",
        )}
      />
    </span>
  );
}

type RuntimeStatus = {
  variant: StatusDotVariant;
  label: string;
  detail: string | null;
};

type RuntimeStatusInput = {
  clientConnected: boolean;
  openworkServerStatus: OpenworkServerStatus;
  initializing: boolean;
  reloadBusy?: boolean;
  reloadError?: string | null;
};

export function resolveRuntimeStatus(input: RuntimeStatusInput): RuntimeStatus {
  if (input.reloadBusy) {
    return {
      variant: "loading",
      label: t("status.reloading_config"),
      detail: t("config.reload_now_desc"),
    };
  }
  if (input.reloadError) {
    return { variant: "disconnected", label: t("system.reload_failed"), detail: input.reloadError };
  }
  if (input.openworkServerStatus === "disconnected" && input.initializing) {
    return {
      variant: "loading",
      label: t("session.preparing_workspace"),
      detail: t("session.loading_detail"),
    };
  }
  if (input.clientConnected) {
    return { variant: "connected", label: t("status.ready_for_tasks"), detail: null };
  }
  if (input.openworkServerStatus === "limited") {
    return { variant: "partial", label: t("status.limited_mode"), detail: t("status.limited_hint") };
  }
  return {
    variant: "disconnected",
    label: t("status.disconnected_label"),
    detail: t("status.disconnected_hint"),
  };
}

export type AccountStatusMenuProps = {
  clientConnected: boolean;
  openworkServerStatus: OpenworkServerStatus;
  showConnectionStatus: boolean;
  reloadBusy?: boolean;
  reloadError?: string | null;
  showSettingsButton?: boolean;
  onOpenAccountSettings?: () => void;
  onSendFeedback?: () => void;
};

export function AccountStatusMenu(props: AccountStatusMenuProps) {
  const { config: shellConfig } = useShellConfig();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const profile = useOpenLearnProfile();
  const [initializing, setInitializing] = useState(
    () => Date.now() - BOOT_STARTED_AT < INITIALIZING_MS,
  );

  useEffect(() => {
    if (!initializing) return;
    const remaining = Math.max(0, INITIALIZING_MS - (Date.now() - BOOT_STARTED_AT));
    const timeout = window.setTimeout(() => setInitializing(false), remaining);
    return () => window.clearTimeout(timeout);
  }, [initializing]);

  const openSettings = props.onOpenAccountSettings;
  const showSettings = props.showSettingsButton !== false && Boolean(openSettings);
  const showFeedback = shellConfig.feedbackButton && Boolean(props.onSendFeedback);

  const feedbackControlAction = useMemo<OpenworkControlAction>(() => ({
    id: "status.feedback.open",
    label: "Send feedback",
    description: "Open a new OpenLearn issue from the sidebar footer.",
    sideEffect: "external",
    disabled: !props.onSendFeedback,
    targetRef: triggerRef,
    execute: () => props.onSendFeedback?.(),
  }), [props.onSendFeedback]);
  useControlAction(feedbackControlAction);

  const settingsControlAction = useMemo<OpenworkControlAction>(() => ({
    id: "status.settings.open",
    label: "Open settings from the sidebar footer",
    description: "Use the profile button in the sidebar footer.",
    sideEffect: "navigation",
    disabled: !showSettings,
    targetRef: triggerRef,
    execute: () => openSettings?.(),
  }), [openSettings, showSettings]);
  useControlAction(settingsControlAction);

  const runtimeStatus = props.showConnectionStatus && shellConfig.statusBar
    ? resolveRuntimeStatus({
      clientConnected: props.clientConnected,
      openworkServerStatus: props.openworkServerStatus,
      initializing,
      reloadBusy: props.reloadBusy,
      reloadError: props.reloadError,
    })
    : null;
  const problem = runtimeStatus && runtimeStatus.variant !== "connected" ? runtimeStatus : null;
  const name = profile?.name.trim() ?? "";

  if (!showSettings && !showFeedback) return null;

  return (
    <div className="flex w-full min-w-0 items-center gap-1">
      {showSettings ? (
        <button
          ref={triggerRef}
          type="button"
          data-testid="account-status-menu"
          data-runtime-state={runtimeStatus?.variant}
          className="group/profile flex min-w-0 flex-1 items-center gap-2 rounded-lg ps-1.5 pe-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent max-lg:min-h-11"
          aria-label={t("status.settings")}
          title={problem ? [problem.label, problem.detail].filter(Boolean).join(" · ") : undefined}
          onClick={openSettings}
        >
          {name ? (
            <ProfileAvatar name={name} picture={profile?.picture} size={26} />
          ) : (
            <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-muted-foreground">
              <UserRound size={15} />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-sidebar-foreground">
            {name || "Profile"}
          </span>
          {problem ? <StatusDot variant={problem.variant} /> : null}
          <Settings size={14} aria-hidden="true" className="shrink-0 text-muted-foreground opacity-70 transition-opacity group-hover/profile:opacity-100" />
        </button>
      ) : <span className="flex-1" />}
      {showFeedback ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-muted-foreground"
          aria-label={t("status.feedback")}
          title={t("status.feedback")}
          onClick={props.onSendFeedback}
        >
          <MessageCircleMore size={15} />
        </Button>
      ) : null}
    </div>
  );
}
