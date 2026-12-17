/** @jsxImportSource react */
import type { CSSProperties, ReactNode } from "react";
import { resolveExtensionIconSrc } from "@/react-app/design-system/extension-icon-src";

export const BRAND = {
  board: "#1F3A35",
  dots: "#415751",
  chalk: "#F5F1E6",
  chalkDim: "#9DB5AE",
  paper: "#F7F3E8",
  ink: "#1B2320",
  muted: "#5A645F",
  line: "#E4DECF",
  pencil: "#F0A23A",
} as const;

export const BOARD_STYLE: CSSProperties = {
  backgroundColor: BRAND.board,
  backgroundImage: `radial-gradient(${BRAND.dots} 1px, transparent 1.2px)`,
  backgroundSize: "22px 22px",
  color: BRAND.chalk,
};

const BRAND_BUTTON =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-[15px] font-semibold transition-colors disabled:opacity-50";
export const BRAND_BUTTON_PRIMARY = `${BRAND_BUTTON} bg-[#1F3A35] text-[#F5F1E6] hover:bg-[#2B4A44]`;
export const BRAND_BUTTON_PAPER = `${BRAND_BUTTON} border border-[#E4DECF] bg-white text-[#1B2320] hover:border-[#C9C1AE]`;
export const BRAND_BUTTON_QUIET = "text-[13px] font-medium text-[#9DB5AE] underline-offset-4 transition-colors hover:text-[#F5F1E6] hover:underline";
export const BRAND_ROW =
  "flex h-14 w-full items-center gap-3 rounded-xl border border-[#E4DECF] bg-white px-4 text-left text-[15px] font-medium text-[#1B2320] transition-colors hover:border-[#C9C1AE]";

export function BrandTopBar() {
  return (
    <header className="flex h-[66px] w-full shrink-0 items-center gap-3 px-7">
      <img src={resolveExtensionIconSrc("/openlearn-sidebar-mark.svg")} alt="" aria-hidden="true" className="h-8 w-auto" />
      <span className="text-[17px] font-bold tracking-[-0.01em]" style={{ color: BRAND.chalk }}>OpenLearn</span>
    </header>
  );
}

export function BrandMark({ size = 56 }: { size?: number }) {
  return <img src={resolveExtensionIconSrc("/openlearn-sidebar-mark.svg")} alt="" aria-hidden="true" className="self-start" style={{ height: size, width: "auto" }} />;
}

export function BrandProgress() {
  return (
    <div className="h-[3px] w-40 overflow-hidden rounded-full bg-[#34504A]" aria-hidden="true">
      <div className="h-full w-2/5 rounded-full bg-[#F0A23A] animate-[ol-progress_1.4s_ease-in-out_infinite]" />
    </div>
  );
}

export function BrandSheet({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6 py-10">
      <div
        className="flex w-full max-w-[460px] flex-col gap-5 rounded-[24px] p-8 shadow-[0_18px_44px_rgba(0,0,0,0.28)]"
        style={{ backgroundColor: BRAND.paper, color: BRAND.ink }}
      >
        <BrandMark size={32} />
        {children}
      </div>
    </div>
  );
}

export function BrandStatus({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex flex-1 items-center justify-center px-6">
      <div className="flex flex-col items-center gap-7">
        <div className="self-center"><BrandMark size={128} /></div>
        <BrandProgress />
      </div>
      <div className="absolute inset-x-0 top-1/2 mt-[118px] flex flex-col items-center gap-2">{children}</div>
    </div>
  );
}

export function BrandBoard(props: {
  children: ReactNode;
  sheet?: boolean;
  as?: "main" | "div";
  role?: string;
  testId?: string;
}) {
  const Tag = props.as ?? "div";
  return (
    <Tag role={props.role} data-testid={props.testId} className="flex min-h-dvh w-full flex-col font-sans" style={BOARD_STYLE}>
      {props.sheet ? <BrandSheet>{props.children}</BrandSheet> : <BrandStatus>{props.children}</BrandStatus>}
    </Tag>
  );
}

export function BrandHeading({ children }: { children: ReactNode }) {
  return <h1 className="text-[22px] font-bold leading-tight tracking-[-0.02em]">{children}</h1>;
}
