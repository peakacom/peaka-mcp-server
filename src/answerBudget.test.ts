import { afterEach, describe, expect, it } from "vitest";
import { answerCharsFrom, answerCharsOf } from "./answerBudget";

describe("a connection's answer size (CUS-79)", () => {
  afterEach(() => { delete process.env.PEAKA_MCP_MAX_ANSWER_CHARS; });

  it("is the session's, else in stdio mode the environment's, else 40,000", () => {
    expect(answerCharsOf({ accessToken: "t", answerChars: 120_000 })).toBe(120_000);
    expect(answerCharsOf(undefined)).toBe(40_000);
    process.env.PEAKA_MCP_MAX_ANSWER_CHARS = "250000";
    expect(answerCharsOf(undefined)).toBe(250_000);
  });

  it("accepts only whole numbers from 10,000 to 1,000,000", () => {
    expect(answerCharsFrom("10000")).toBe(10_000);
    expect(answerCharsFrom("1000000")).toBe(1_000_000);
    expect(answerCharsFrom("2000000")).toBe(40_000);
    expect(answerCharsFrom("12.5")).toBe(40_000);
    expect(answerCharsFrom("")).toBe(40_000);
  });
});
