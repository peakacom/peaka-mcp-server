import { DEFAULT_ANSWER_CHARS, MAX_ANSWER_CHARS, MIN_ANSWER_CHARS } from "./constants";
import type { PeakaSession } from "./types";

/**
 * A connection's answer size from its setting (the `maxAnswerChars` query parameter, or `PEAKA_MCP_MAX_ANSWER_CHARS` in
 * stdio mode), CUS-79: a whole number from MIN_ANSWER_CHARS to MAX_ANSWER_CHARS; anything else is the default.
 */
export const answerCharsFrom = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim() === "") return DEFAULT_ANSWER_CHARS;
  const value = Number(raw);
  return Number.isInteger(value) && value >= MIN_ANSWER_CHARS && value <= MAX_ANSWER_CHARS ? value : DEFAULT_ANSWER_CHARS;
};

/** How large a tool answer may be on this connection: its session's, or in stdio mode the environment's. */
export const answerCharsOf = (session: PeakaSession | undefined): number =>
  session?.answerChars ?? answerCharsFrom(process.env.PEAKA_MCP_MAX_ANSWER_CHARS);
