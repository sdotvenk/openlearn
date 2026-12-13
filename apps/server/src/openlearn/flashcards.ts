import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { OPENLEARN_DIR } from "./course.js";
import { readJson, serialized, writeJson } from "./course-state.js";

export const FLASHCARDS_DIR = join(OPENLEARN_DIR, "flashcards");
const DECK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DAY_MS = 24 * 60 * 60_000;
const MAX_CARDS = 2_000;

export const cardInputSchema = z.object({
  front: z.string().trim().min(1).max(1_000).describe("The prompt side. LaTeX goes inside \\( \\)."),
  back: z.string().trim().min(1).max(2_000).describe("The answer side, short enough to check at a glance."),
  cite: z.string().max(300).optional().describe("Where this comes from, such as materials/lecture-03.pdf#page=4."),
  concept: z.string().max(120).optional(),
});

const scheduleSchema = z.object({
  due: z.string(),
  intervalDays: z.number().min(0).default(0),
  ease: z.number().min(1.3).max(3).default(2.5),
  reps: z.number().int().min(0).default(0),
  lapses: z.number().int().min(0).default(0),
  lastReviewed: z.string().optional(),
});

export const cardSchema = cardInputSchema.extend({ id: z.string(), createdAt: z.string(), schedule: scheduleSchema });
export type Card = z.infer<typeof cardSchema>;

export const deckSchema = z.object({
  version: z.literal(1).default(1),
  id: z.string(),
  title: z.string().min(1).max(160),
  cards: z.array(cardSchema).max(MAX_CARDS).default([]),
});
export type Deck = z.infer<typeof deckSchema>;

export const gradeSchema = z.enum(["again", "hard", "good", "easy"]);
export type Grade = z.infer<typeof gradeSchema>;

export function assertDeckId(id: string): string {
  if (!DECK_ID.test(id)) throw new Error("Deck ids use lowercase letters, digits and dashes.");
  return id;
}

export function deckIdFor(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "deck";
}

const deckPath = (root: string, id: string) => join(root, FLASHCARDS_DIR, `${assertDeckId(id)}.json`);

export async function readDeck(root: string, id: string): Promise<Deck | null> {
  const raw = await readJson(deckPath(root, id));
  return raw === undefined ? null : deckSchema.parse(raw);
}

export async function listDecks(root: string, now = new Date()): Promise<{ id: string; title: string; cards: number; due: number }[]> {
  let names: string[];
  try {
    names = await readdir(join(root, FLASHCARDS_DIR));
  } catch {
    return [];
  }
  const decks = await Promise.all(names.filter((name) => name.endsWith(".json") && DECK_ID.test(name.slice(0, -5))).sort().map((name) => readDeck(root, name.slice(0, -5)).catch(() => null)));
  return decks.filter((deck) => deck !== null).map((deck) => ({ id: deck.id, title: deck.title, cards: deck.cards.length, due: dueCards(deck, now).length }));
}

export function addCards(root: string, title: string, cards: z.input<typeof cardInputSchema>[], now = new Date()): Promise<{ deck: string; added: number; skipped: number }> {
  const id = deckIdFor(title);
  return serialized(deckPath(root, id), async () => {
    const deck = (await readDeck(root, id)) ?? deckSchema.parse({ id, title });
    const seen = new Set(deck.cards.map((card) => card.front.toLowerCase()));
    const fresh = cards.map((card) => cardInputSchema.parse(card)).filter((card) => {
      const key = card.front.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const created = fresh.map((card) => cardSchema.parse({ ...card, id: randomUUID().slice(0, 12), createdAt: now.toISOString(), schedule: { due: now.toISOString() } }));
    const next = { ...deck, cards: [...deck.cards, ...created].slice(-MAX_CARDS) };
    await writeJson(deckPath(root, id), next);
    return { deck: id, added: created.length, skipped: cards.length - created.length };
  });
}

export function dueCards(deck: Deck, now = new Date()): Card[] {
  return deck.cards.filter((card) => Date.parse(card.schedule.due) <= now.getTime()).sort((left, right) => left.schedule.due.localeCompare(right.schedule.due));
}

export function schedule(card: Card, grade: Grade, now = new Date()): Card {
  const current = card.schedule;
  let { ease, intervalDays, reps, lapses } = current;
  if (grade === "again") {
    lapses += 1;
    reps = 0;
    ease = Math.max(1.3, ease - 0.2);
    intervalDays = 0;
  } else {
    reps += 1;
    if (grade === "hard") ease = Math.max(1.3, ease - 0.15);
    if (grade === "easy") ease = Math.min(3, ease + 0.15);
    const base = reps === 1 ? 1 : reps === 2 ? 3 : intervalDays * ease;
    const factor = grade === "hard" ? 0.6 : grade === "easy" ? 1.3 : 1;
    intervalDays = Math.max(1, Math.round(base * factor));
  }
  const due = grade === "again" ? new Date(now.getTime() + 10 * 60_000) : new Date(now.getTime() + intervalDays * DAY_MS);
  return { ...card, schedule: { due: due.toISOString(), intervalDays, ease: Math.round(ease * 100) / 100, reps, lapses, lastReviewed: now.toISOString() } };
}

export function reviewCard(root: string, deckId: string, cardId: string, grade: Grade, now = new Date()): Promise<Card> {
  return serialized(deckPath(root, deckId), async () => {
    const deck = await readDeck(root, deckId);
    const card = deck?.cards.find((entry) => entry.id === cardId);
    if (!deck || !card) throw new Error(`No card ${cardId} in deck ${deckId}.`);
    const next = schedule(card, grade, now);
    await writeJson(deckPath(root, deckId), { ...deck, cards: deck.cards.map((entry) => (entry.id === cardId ? next : entry)) });
    return next;
  });
}

export function flashcardSummary(decks: { title: string; cards: number; due: number }[]): string {
  if (!decks.length) return "";
  return `Flashcards: ${decks.map((deck) => `${deck.title} ${deck.due} due of ${deck.cards}`).join("; ")}.`;
}
