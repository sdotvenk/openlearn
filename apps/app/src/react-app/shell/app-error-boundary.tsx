/** @jsxImportSource react */

import * as React from "react";
import { formatCrashDiagnostic } from "@/app/lib/crash-diagnostics";
import { openworkServerInfo, readDesktopDistributionInfo, revealDesktopItemInDir } from "@/app/lib/desktop";
import { reportCaughtWebError } from "@/app/lib/error-monitoring";
import { getOpenWorkDeployment } from "@/app/lib/openwork-deployment";
import { BRAND_BUTTON_PAPER, BRAND_BUTTON_PRIMARY, BrandBoard, BrandHeading } from "./brand-board";

const APP_VERSION = String(import.meta.env.VITE_OPENWORK_APP_VERSION ?? "").trim();

export type CrashDetails = {
  message: string;
  stack: string;
};

export type CrashContext = {
  version: string;
  deployment: string;
  flavor: string;
};

interface AppErrorBoundaryState {
  crash: CrashDetails | null;
}

export { redactCrashText } from "@/app/lib/crash-diagnostics";

export function describeCrash(thrown: unknown): CrashDetails {
  const { message, stack } = formatCrashDiagnostic(thrown);
  return { message, stack };
}

export function buildCrashReport(crash: CrashDetails, context: CrashContext): string {
  const header = `OpenLearn ${context.version} (${context.deployment}, ${context.flavor})`;
  return [header, crash.message, crash.stack].filter((line) => line.length > 0).join("\n\n");
}

function readCrashContext(): CrashContext {
  return {
    version: APP_VERSION,
    deployment: getOpenWorkDeployment(),
    flavor: readDesktopDistributionInfo().flavor,
  };
}

async function resolveLogFilePath(): Promise<string | null> {
  try {
    return (await openworkServerInfo()).logFilePath;
  } catch {
    return null;
  }
}

function RecoveryScreen({ crash }: { crash: CrashDetails }) {
  const [open, setOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);
  const [logFilePath, setLogFilePath] = React.useState<string | null>(null);
  const [logsError, setLogsError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void resolveLogFilePath().then((path) => {
      if (!cancelled) setLogFilePath(path);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const copy = async () => {
    setCopied(false);
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(buildCrashReport(crash, readCrashContext()));
      setCopied(true);
    } catch {
      setCopyError(true);
    }
  };

  const openLogs = async (path: string) => {
    try {
      await revealDesktopItemInDir(path);
    } catch {
      setLogsError("Could not open the logs folder.");
    }
  };

  return (
    <BrandBoard role="alert" sheet>
        <div className="flex flex-col gap-6 text-sm">
          <BrandHeading>OpenLearn hit an unexpected error</BrandHeading>
          <p data-crash-message="" className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#E4DECF] bg-white p-3 font-mono text-xs text-[#1B2320]">{crash.message}</p>
          <div>
            <button type="button" className={BRAND_BUTTON_PRIMARY} onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="flex w-fit items-center gap-1.5 text-xs text-[#5A645F] hover:text-[#1B2320]"
            >
              <span aria-hidden="true" className={open ? "inline-block rotate-90" : "inline-block"}>›</span>
              Technical details
            </button>
            {open ? (
              <div className="flex flex-col gap-3 rounded-xl border border-[#E4DECF] bg-white p-3 text-xs">
                {crash.stack ? (
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-[#5A645F]">{crash.stack}</pre>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BRAND_BUTTON_PAPER} onClick={copy}>
                    {copied ? "Copied" : "Copy details"}
                  </button>
                  {logFilePath ? (
                    <button type="button" className={BRAND_BUTTON_PAPER} onClick={() => openLogs(logFilePath)}>
                      Open logs folder
                    </button>
                  ) : null}
                </div>
                {copyError ? <p role="status" className="text-[#5A645F]">Could not copy details. You can select and copy the text above.</p> : null}
                {logsError ? <p className="text-[#5A645F]">{logsError}</p> : null}
              </div>
            ) : null}
          </div>
        </div>
    </BrandBoard>
  );
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { crash: null };

  static getDerivedStateFromError(thrown: unknown): AppErrorBoundaryState {
    return { crash: describeCrash(thrown) };
  }

  componentDidCatch(error: unknown, _info: React.ErrorInfo) {
    reportCaughtWebError(error);
  }

  render() {
    const { crash } = this.state;
    if (!crash) return this.props.children;
    return <RecoveryScreen crash={crash} />;
  }
}
