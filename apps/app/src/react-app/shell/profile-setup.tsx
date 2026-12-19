/** @jsxImportSource react */
import { useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OpenLearnProfile, OpenworkServerClient } from "@/app/lib/openwork-server";
import { BRAND_BUTTON_PRIMARY, BrandBoard, BrandHeading } from "./brand-board";

const PROFILE_DONE_KEY = "openlearn.profile.v1";
export const OPENLEARN_PROFILE_QUERY_KEY = ["openlearn-profile"] as const;
const PICTURE_SIZE = 256;

function readDone(): boolean {
  try {
    return window.localStorage.getItem(PROFILE_DONE_KEY) === "done";
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function markDone() {
  try {
    window.localStorage.setItem(PROFILE_DONE_KEY, "done");
  } catch {
    return;
  } finally {
    for (const listener of listeners) listener();
  }
}

export function useOpenLearnProfile(): OpenLearnProfile | null {
  return useQuery<OpenLearnProfile | null>({ queryKey: OPENLEARN_PROFILE_QUERY_KEY, queryFn: skipToken }).data ?? null;
}

export function useProfileReady(): boolean {
  return useSyncExternalStore(subscribe, readDone, () => false);
}

async function squarePicture(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE_SIZE;
  canvas.height = PICTURE_SIZE;
  canvas.getContext("2d")?.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export function ProfileAvatar({ name, picture, size }: { name: string; picture?: string | null; size: number }) {
  const initial = name.trim().charAt(0).toUpperCase();
  return picture ? (
    <img src={picture} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full bg-[#F0A23A] font-bold text-[#1B2320]"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initial}
    </span>
  );
}

export function ProfileSetup({ onSave }: { onSave: (profile: OpenLearnProfile) => Promise<void> }) {
  const [name, setName] = useState("");
  const [picture, setPicture] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const choosePicture = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setPicture(await squarePicture(file));
      setError(null);
    } catch {
      setError("That image couldn't be opened.");
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), picture });
    } catch {
      setError("Couldn't save. Try again.");
      setBusy(false);
    }
  };

  return (
    <BrandBoard sheet testId="profile-setup">
      <BrandHeading>Welcome to OpenLearn</BrandHeading>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !busy) void save();
        }}
      >
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-label={picture ? "Change picture" : "Add a picture"}
            onClick={() => fileRef.current?.click()}
            className="rounded-full outline-offset-4 transition-opacity hover:opacity-85"
          >
            {picture || name.trim() ? (
              <ProfileAvatar name={name} picture={picture} size={72} />
            ) : (
              <span className="flex size-[72px] items-center justify-center rounded-full border-2 border-dashed border-[#C9C1AE] text-2xl text-[#5A645F]">+</span>
            )}
          </button>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(event) => void choosePicture(event)} />
          <input
            autoFocus
            aria-label="Your name"
            placeholder="Your name"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            className="h-12 min-w-0 flex-1 rounded-xl border border-[#E4DECF] bg-white px-4 text-[16px] text-[#1B2320] outline-none placeholder:text-[#9A9F98] focus:border-[#1F3A35]"
          />
        </div>
        {error ? <p role="alert" className="text-sm text-[#B8322A]">{error}</p> : null}
        <button type="submit" disabled={!name.trim() || busy} className={`${BRAND_BUTTON_PRIMARY} w-full`}>
          Continue
        </button>
      </form>
    </BrandBoard>
  );
}

type ProfileClient = Pick<OpenworkServerClient, "getOpenLearnProfile" | "setOpenLearnProfile">;

function useOpenLearnProfileQuery(client: ProfileClient | null) {
  return useQuery({
    queryKey: OPENLEARN_PROFILE_QUERY_KEY,
    enabled: Boolean(client),
    retry: false,
    queryFn: async () => {
      const stored = await client?.getOpenLearnProfile() ?? null;
      if (stored) markDone();
      return stored;
    },
  });
}

export function ProfileEditor({ client }: { client: ProfileClient | null }) {
  const queryClient = useQueryClient();
  const profile = useOpenLearnProfileQuery(client);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const storedName = profile.data?.name ?? "";
  const name = draft ?? storedName;

  const save = async (next: OpenLearnProfile) => {
    if (!client || !next.name.trim()) return;
    try {
      queryClient.setQueryData(OPENLEARN_PROFILE_QUERY_KEY, await client.setOpenLearnProfile({ ...next, name: next.name.trim() }));
      markDone();
      setDraft(null);
      setError(null);
    } catch {
      setError("Couldn't save. Try again.");
    }
  };

  const choosePicture = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      await save({ name, picture: await squarePicture(file) });
    } catch {
      setError("That image couldn't be opened.");
    }
  };

  return (
    <div data-testid="profile-editor" className="flex items-center gap-4 rounded-2xl border border-dls-border bg-card p-4">
      <button
        type="button"
        aria-label={profile.data?.picture ? "Change picture" : "Add a picture"}
        disabled={!client || !name.trim()}
        onClick={() => fileRef.current?.click()}
        className="rounded-full outline-offset-4 transition-opacity hover:opacity-85 disabled:opacity-60"
      >
        <ProfileAvatar name={name || "?"} picture={profile.data?.picture} size={56} />
      </button>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(event) => void choosePicture(event)} />
      <div className="min-w-0 flex-1">
        <input
          aria-label="Your name"
          placeholder="Your name"
          value={name}
          maxLength={80}
          disabled={!client}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft !== null && draft.trim() && draft.trim() !== storedName) void save({ name: draft, picture: profile.data?.picture ?? null });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") setDraft(null);
          }}
          className="h-10 w-full rounded-lg border border-transparent bg-transparent px-2 text-[17px] font-semibold text-dls-text outline-none hover:border-dls-border focus:border-ring"
        />
        {error ? <p role="alert" className="px-2 text-[12px] text-red-11">{error}</p> : null}
      </div>
    </div>
  );
}

export function ProfileSetupGate({ client }: { client: ProfileClient | null }) {
  const finished = useProfileReady();
  const queryClient = useQueryClient();
  const profile = useOpenLearnProfileQuery(client);

  if (!client || finished || !profile.isSuccess || profile.data) return null;
  return (
    <div className="fixed inset-0 z-[900] overflow-y-auto">
      <ProfileSetup
        onSave={async (next) => {
          queryClient.setQueryData(OPENLEARN_PROFILE_QUERY_KEY, await client.setOpenLearnProfile(next));
          markDone();
        }}
      />
    </div>
  );
}
