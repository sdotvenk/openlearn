/** @jsxImportSource react */
import { useCallback, useEffect, useReducer, type ReactNode } from "react";

import { isDesktopRuntime } from "../../app/utils";
import { useBootState } from "./boot-state";
import { BrandBoard, BrandCard, BrandHeading, BrandLockup, BRAND_BUTTON_PAPER, BRAND_BUTTON_PRIMARY } from "./brand-board";
import { StartupScreen } from "./startup-screen";

type ArchitectureInfo = {
  appArch: string;
  appArchLabel: string;
  systemArch: string;
  systemArchLabel: string;
  mismatch: boolean;
  platform: "darwin" | "linux" | "windows";
  version: string;
  downloadUrl: string;
  releaseUrl: string;
};

type ArchitectureMismatchGateProps = {
  children: ReactNode;
};

type ArchitectureGateState = {
  info: ArchitectureInfo | null;
  checked: boolean;
};

type ArchitectureGateAction =
  | { type: "checked" }
  | { type: "resolved"; info: ArchitectureInfo };

function architectureGateReducer(
  state: ArchitectureGateState,
  action: ArchitectureGateAction,
): ArchitectureGateState {
  switch (action.type) {
    case "checked":
      return { ...state, checked: true };
    case "resolved":
      return { info: action.info, checked: true };
  }
}

function platformLabel(platform: ArchitectureInfo["platform"]): string {
  if (platform === "darwin") return "macOS";
  if (platform === "windows") return "Windows";
  return "Linux";
}

export function ArchitectureMismatchGate({ children }: ArchitectureMismatchGateProps) {
  const { markRouteReady } = useBootState();
  const [state, dispatch] = useReducer(architectureGateReducer, {
    info: null,
    checked: !isDesktopRuntime(),
  });
  const { info, checked } = state;

  useEffect(() => {
    let cancelled = false;
    const bridge = window.__OPENWORK_ELECTRON__?.system?.getArchitectureInfo;
    if (!bridge) {
      dispatch({ type: "checked" });
      return;
    }

    void bridge()
      .then((nextInfo) => {
        if (cancelled) return;
        dispatch({ type: "resolved", info: nextInfo });
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn("[architecture-gate] failed to resolve runtime architecture", error);
        dispatch({ type: "checked" });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (info?.mismatch) markRouteReady();
  }, [info?.mismatch, markRouteReady]);

  const openDownload = useCallback(() => {
    const url = info?.downloadUrl || info?.releaseUrl;
    if (!url) return;
    void window.__OPENWORK_ELECTRON__?.shell?.openExternal?.(url);
  }, [info?.downloadUrl, info?.releaseUrl]);

  const openRelease = useCallback(() => {
    if (!info?.releaseUrl) return;
    void window.__OPENWORK_ELECTRON__?.shell?.openExternal?.(info.releaseUrl);
  }, [info?.releaseUrl]);

  if (!checked) return <StartupScreen message="Checking this OpenLearn installation" />;
  if (!info?.mismatch) return <>{children}</>;

  return (
    <BrandBoard as="main">
      <BrandLockup size="md" />
      <div className="w-full max-w-md"><BrandCard>
        <div className="flex flex-col gap-5">
          <BrandHeading>Install the {info.systemArchLabel} version of OpenLearn</BrandHeading>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-[#E4DECF] bg-white p-3">
              <dt className="text-[#5A645F]">This copy</dt>
              <dd className="mt-1 text-lg font-semibold">{info.appArchLabel}</dd>
            </div>
            <div className="rounded-xl border border-[#E4DECF] bg-white p-3">
              <dt className="text-[#5A645F]">This {platformLabel(info.platform)}</dt>
              <dd className="mt-1 text-lg font-semibold">{info.systemArchLabel}</dd>
            </div>
          </dl>
          <div className="flex gap-3">
            <button type="button" onClick={openDownload} className={BRAND_BUTTON_PRIMARY}>Download</button>
            <button type="button" onClick={openRelease} className={BRAND_BUTTON_PAPER}>Release page</button>
          </div>
          <p className="font-mono text-xs text-[#5A645F]">v{info.version} · {platformLabel(info.platform)} · {info.systemArch}</p>
        </div>
      </BrandCard></div>
    </BrandBoard>
  );
}
