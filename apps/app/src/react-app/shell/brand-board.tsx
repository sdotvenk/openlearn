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
export const BRAND_BUTTON_QUIET = `${BRAND_BUTTON} border border-[#F5F1E6]/20 text-[#F5F1E6] hover:bg-[#F5F1E6]/10`;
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

export function BrandSheet({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col px-7 pb-7">
      <div className="flex flex-1 flex-col rounded-[28px]" style={{ backgroundColor: BRAND.paper, color: BRAND.ink }}>
        <div className="flex w-full max-w-[600px] flex-col gap-6 px-12 py-11">{children}</div>
      </div>
    </div>
  );
}

export function BrandStatus({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-5 pb-[66px]">{children}</div>;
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
      <BrandTopBar />
      {props.sheet ? <BrandSheet>{props.children}</BrandSheet> : <BrandStatus>{props.children}</BrandStatus>}
    </Tag>
  );
}

export function BrandHeading({ children }: { children: ReactNode }) {
  return <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em]">{children}</h1>;
}
