import type { ReactNode } from "react"

export type Section = "home" | "chat" | "book" | "materials" | "code" | "plan" | "practice" | "study" | "canvas" | "media" | "sources" | "voice" | "map"
export type IconName = Section | "more" | "pin" | "split" | "full" | "onboard" | "chat" | "apps" | "theme" | "desk" | "lecture" | "moving" | "sound" | "inbox" | "sun" | "moon" | "close" | "search" | "send" | "mic" | "plus" | "layout" | "deck" | "file" | "play"

export const ICONS: Record<IconName, ReactNode> = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  book: <path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14" />,
  materials: <><rect x="6" y="3" width="14" height="14" rx="2" /><path d="M4 7v12a2 2 0 0 0 2 2h12M10 8h6M10 12h4" /></>,
  study: <><rect x="4" y="6" width="13" height="10" rx="2" /><path d="M8 19h11a1 1 0 0 0 1-1V9" /></>,
  plan: <><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="10" y="4" width="5" height="11" rx="1.5" /><rect x="17" y="4" width="4" height="7" rx="1.5" /></>,
  voice: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  practice: <path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5" />,
  canvas: <path d="M4 18c3-6 6-9 9-6s5 1 7-4" />,
  media: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 9l5 3-5 3z" /></>,
  sources: <path d="M6 3h9l4 4v14H6zM14 3v5h5" />,
  map: <><circle cx="6" cy="6" r="2" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="12" r="2" /><path d="M8 6c6 0 4 6 8 6M8 18c6 0 4-6 8-6" /></>,
  more: <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
  theme: <><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" /></>,
  desk: <><rect x="3" y="5" width="18" height="11" rx="1.5" /><path d="M8 20h8M12 16v4" /></>,
  lecture: <><path d="M3 9l9-5 9 5-9 5z" /><path d="M7 11v5c3 2 7 2 10 0v-5" /></>,
  moving: <><circle cx="13" cy="4.5" r="1.8" /><path d="M9 21l2.5-6 3 3V22M7 12l3-4 4 1 3 3M11.5 15l1-6" /></>,
  sound: <><path d="M4 10v4h4l5 4V6L8 10z" /><path d="M16 9a4 4 0 0 1 0 6" /></>,
  inbox: <><path d="M4 13l2.5-8h11L20 13v6H4z" /><path d="M4 13h5a3 3 0 0 0 6 0h5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" /></>,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  pin: <path d="M9 4h6l-1 6 4 4H6l4-4zM12 14v7" />,
  split: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>,
  full: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  onboard: <><rect x="3" y="4" width="18" height="16" rx="2" /><rect x="12" y="11" width="6" height="6" rx="1" /></>,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  code: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  send: <path d="M12 19V5M5 12l7-7 7 7" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  layout: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 15h18M9 15v5" /></>,
  deck: <><rect x="6" y="3" width="13" height="16" rx="2" /><path d="M4 7v12a2 2 0 0 0 2 2h10" /></>,
  file: <path d="M6 3h9l4 4v14H6zM14 3v5h5" />,
  play: <path d="M8 5l11 7-11 7z" />,
  apps: <><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>,
}

export function Icon(props: { name: IconName }) {
  return <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[props.name]}</svg>
}

