/** @jsxImportSource react */
import { use, type ReactNode } from "react";
import { isOpenworkGatewayRuntime } from "@/app/lib/gateway-runtime";
import { BRAND, BRAND_BUTTON_QUIET, BrandBoard } from "./brand-board";
import { WebStartupScreen } from "./workspace-startup-status";

export function StartupScreen({ message = "Starting OpenLearn" }: { message?: string }) {
  if (isOpenworkGatewayRuntime()) return <WebStartupScreen message={message} />;
  return (
    <BrandBoard>
      <>
        <p role="status" aria-live="polite" className="text-sm" style={{ color: BRAND.chalkDim }}>{message}</p>
        <button type="button" className={BRAND_BUTTON_QUIET} onClick={() => window.location.reload()}>Reload</button>
      </>
    </BrandBoard>
  );
}

export function StartupApp({ startup }: { startup: Promise<ReactNode> }) {
  return use(startup);
}
