import { describe, expect, it } from "vitest";
import { nextVote, voteScore } from "./leaderboard-rules";
describe("Leaderboard votes", () => {
  it("ranks tracks by upvotes minus downvotes", () => {
    expect(voteScore(7, 3)).toBe(4);
    expect(voteScore(1, 4)).toBe(-3);
  });
  it("lets each user change or remove their vote", () => {
    expect(nextVote(0, 1)).toBe(1);
    expect(nextVote(1, -1)).toBe(-1);
    expect(nextVote(-1, 1)).toBe(1);
    expect(nextVote(1, 1)).toBe(0);
    expect(nextVote(-1, -1)).toBe(0);
  });
});