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

export const BRAND_BUTTON =
  "inline-flex h-10 items-center justify-center rounded-full px-5 text-sm font-semibold transition-colors disabled:opacity-50";
export const BRAND_BUTTON_PRIMARY = `${BRAND_BUTTON} bg-[#F0A23A] text-[#1B2320] hover:bg-[#F8BD5E]`;
export const BRAND_BUTTON_QUIET = `${BRAND_BUTTON} border border-[#F5F1E6]/25 text-[#F5F1E6] hover:bg-[#F5F1E6]/10`;
export const BRAND_BUTTON_PAPER = `${BRAND_BUTTON} border border-[#E4DECF] bg-white text-[#1B2320] hover:bg-[#F7F3E8]`;

export function BrandLockup({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const mark = size === "lg" ? 72 : size === "md" ? 48 : 28;
  return (
    <div className="flex items-center gap-[0.35em]" style={{ fontSize: mark }} data-openlearn-lockup="">
      <img src={resolveExtensionIconSrc("/openlearn-mark.svg")} alt="" aria-hidden="true" style={{ height: mark, width: "auto" }} />
      <img src={resolveExtensionIconSrc("/openlearn-wordmark.svg")} alt="OpenLearn" style={{ height: mark * 0.78, width: "auto" }} />
    </div>
  );
}

export function BrandBoard(props: {
  children: ReactNode;
  className?: string;
  as?: "main" | "div";
  role?: string;
  testId?: string;
}) {
  const Tag = props.as ?? "div";
  return (
    <Tag
      role={props.role}
      data-testid={props.testId}
      className={`flex min-h-dvh w-full flex-col items-center justify-center gap-8 px-6 py-16 font-sans ${props.className ?? ""}`}
      style={BOARD_STYLE}
    >
      {props.children}
    </Tag>
  );
}

export function BrandCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`w-full rounded-[20px] p-7 shadow-[0_18px_44px_rgba(0,0,0,0.22)] ${className ?? ""}`}
      style={{ backgroundColor: BRAND.paper, color: BRAND.ink }}
    >
      {children}
    </div>
  );
}

export function BrandHeading({ children }: { children: ReactNode }) {
  return <h1 className="font-heading text-[26px] font-semibold leading-tight tracking-[-0.01em]">{children}</h1>;
}
