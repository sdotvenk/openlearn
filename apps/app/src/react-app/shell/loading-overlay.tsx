/** @jsxImportSource react */
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import type { RecoveryActionResult, RecoveryRelease } from "@/app/lib/desktop";
import type { DenAppVersionMetadata, DenDesktopConfig } from "@/app/lib/den";
import { readFreshDenAppVersionMetadata } from "@/app/lib/version-gate";
import { useDesktopConfig } from "@/react-app/domains/cloud/desktop-config-provider";
import { bootOverlayCanHide, useBootState, useBootOverlayVisible } from "./boot-state";
import { useCloudWorkspaceStatus } from "./cloud-workspace-overlay";
import { shouldSuppressBootOverlayForGateway } from "./cloud-workspace-status";
import { BOARD_STYLE, BRAND, BRAND_BUTTON_PAPER, BRAND_BUTTON_PRIMARY, BRAND_BUTTON_QUIET, BrandLockup } from "./brand-board";
import { useOrgOnboardingOnScreen } from "./org-onboarding-visibility";

async function loadRecoveryPolicy(
  refreshDesktopConfig: () => Promise<DenDesktopConfig>,
): Promise<{ metadata: DenAppVersionMetadata; policy: DenDesktopConfig } | null> {
  const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 10_000));
  return Promise.race([
    Promise.all([readFreshDenAppVersionMetadata(), refreshDesktopConfig()])
      .then(([metadata, policy]) => ({ metadata, policy }))
      .catch(() => null),
    timeout,
  ]);
}

export function LoadingOverlay() {
  const { pathname } = useLocation();
  const permissionsOnScreen = /^(?:\/workspace\/[^/]+)?\/settings\/permissions(?:\/|$)/.test(pathname);
  const visible = useBootOverlayVisible();
  const { phase, routeReady, message, detail, error } = useBootState();
  const cloudWorkspace = useCloudWorkspaceStatus();
  const orgOnboardingOnScreen = useOrgOnboardingOnScreen();
  const suppressForGateway = shouldSuppressBootOverlayForGateway({
    gatewayMode: cloudWorkspace.gatewayMode,
    signedIn: cloudWorkspace.visible,
    variant: cloudWorkspace.viewModel.variant,
  });
  const { config: desktopPolicy, refreshFresh: refreshDesktopPolicy } = useDesktopConfig();
  const [releases, setReleases] = useState<RecoveryRelease[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [actionState, setActionState] = useState<string | null>(null);
  const engineTimedOut = error?.startsWith("Timeout waiting for OpenCode server after ");

  useEffect(() => {
    if (!error) return;
    let cancelled = false;
    const bridge = window.__OPENWORK_ELECTRON__?.recovery;
    if (!bridge?.list) return;
    const cachedPolicy = {
      versions: [],
      minimumVersion: "0.0.0",
      ...(Array.isArray(desktopPolicy.allowedDesktopVersions)
        ? { allowedVersions: desktopPolicy.allowedDesktopVersions }
        : {}),
    };
    void bridge.list(cachedPolicy)
      .then((result) => {
        if (!cancelled && result.ok) setReleases(result.releases);
      })
      .catch(() => undefined);
    if (window.__openworkRecoveryControl) {
      return () => {
        cancelled = true;
      };
    }
    void loadRecoveryPolicy(refreshDesktopPolicy)
      .then((fresh) => fresh ? bridge.list?.({
        versions: fresh.metadata.publishedDesktopVersions,
        minimumVersion: fresh.metadata.minAppVersion,
        ...(Array.isArray(fresh.policy.allowedDesktopVersions)
          ? { allowedVersions: fresh.policy.allowedDesktopVersions }
          : {}),
      }) : null)
      .then((result) => {
        if (!cancelled && result?.ok) setReleases(result.releases);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [desktopPolicy, error, refreshDesktopPolicy]);

  const runRecovery = async (action: (() => Promise<RecoveryActionResult>) | undefined) => {
    if (!action) return;
    setActionState("Preparing verified recovery…");
    try {
      const result = await action();
      setActionState(result.ok
        ? result.message ?? "Recovery is ready."
        : result.reason ?? "Recovery could not be started. Please retry.");
    } catch {
      setActionState("Recovery could not be started. Please retry.");
    }
  };

  const useRelease = window.__OPENWORK_ELECTRON__?.recovery?.use;

  if (!visible || ((permissionsOnScreen || suppressForGateway || orgOnboardingOnScreen) && !error)) return null;

  const fading = bootOverlayCanHide(phase, routeReady);
  const primary = BRAND_BUTTON_PRIMARY;
  const secondary = BRAND_BUTTON_PAPER;

  return (
    <div
      className={`pointer-events-auto fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-8 transition-opacity duration-[160ms] ${
        fading ? "opacity-0" : "opacity-100"
      }`}
      style={BOARD_STYLE}
      aria-live="polite"
      aria-busy={!fading && !error}
      role="status"
    >
      <BrandLockup size={error ? "md" : "lg"} />
      <div className={`flex w-full flex-col items-center gap-4 px-6 text-center ${error ? "max-w-[360px]" : "max-w-[320px]"}`}>
        {error ? (
          <div className="flex w-full flex-col gap-3 rounded-[20px] bg-[#F7F3E8] p-6 text-left text-[12px] leading-5 text-[#1B2320] shadow-[0_18px_44px_rgba(0,0,0,0.22)]">
            <div className="font-heading text-xl font-semibold">
              {engineTimedOut ? "OpenLearn couldn't start in time" : "OpenLearn couldn't start"}
            </div>
            <button
              type="button"
              className={engineTimedOut ? primary : secondary}
              onClick={() => window.location.reload()}
            >
              {engineTimedOut ? "Try again" : "Reload"}
            </button>
            <button
              type="button"
              disabled={!releases.some((release) => release.marking === "previous")}
              className={engineTimedOut ? secondary : primary}
              onClick={() => void runRecovery(window.__OPENWORK_ELECTRON__?.recovery?.restorePrevious)}
            >
              Restore previous version
            </button>
            <button
              type="button"
              className={BRAND_BUTTON_PAPER}
              onClick={() => setShowPicker((value) => !value)}
            >
              Pick another version
            </button>
            {showPicker ? (
              <div className="flex flex-col gap-2">
                {releases.map((release) => (
                  <div key={release.id} className="flex items-center gap-2">
                    {release.marking === "current" ? (
                      <div className="flex-1 rounded-md border border-[#E4DECF] px-3 py-2 text-left text-[#5A645F]">
                        {release.version}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="flex-1 rounded-md border border-[#E4DECF] px-3 py-2 text-left text-[#1B2320]"
                        onClick={() => void runRecovery(
                          useRelease
                            ? () => useRelease(release.id)
                            : undefined,
                        )}
                      >
                        Use {release.version}
                      </button>
                    )}
                    {release.marking ? <span className="text-[#5A645F]">{release.marking}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}
            {actionState ? <div className="text-[#5A645F]">{actionState}</div> : null}
            <details className="text-left text-[#5A645F]">
              <summary className="cursor-pointer">Technical details</summary>
              <div className="mt-2 break-words" data-testid="boot-error-detail">{error}</div>
            </details>
          </div>
        ) : (
          <>
            <div className="text-sm" style={{ color: BRAND.chalkDim }}>
              {phase === "starting-engine" && detail ? detail : message || "Preparing workspace"}
            </div>
            <button type="button" className={BRAND_BUTTON_QUIET} onClick={() => window.location.reload()}>
              Reload
            </button>
          </>
        )}
      </div>
    </div>
  );
}
