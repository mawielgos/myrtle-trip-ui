import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { deriveTeeTimeGeneratorSettings, moveGroupToAdjacentSlot, placeGroupPlayer } from "./roundGroupBuilderLogic";
import type { UiGroup, UiPlayer } from "./roundGroupsLogic";

const golfer = (id: number, overrides: Partial<UiPlayer> = {}): UiPlayer => ({
  scorecardId: id * 10, playerId: id, playerName: `Golfer ${id}`,
  tripIndex: id, gender: "M", seatOrder: null, roundTeeId: 7,
  participationStatus: "ACTIVE", ...overrides,
});
const group = (number: number, players: UiPlayer[]): UiGroup => ({
  groupId: number * 100, groupNumber: number, teeTime: number === 1 ? "08:00" : "08:10",
  startingHole: number === 1 ? 1 : 10,
  players: players.map((player, index) => ({ ...player, seatOrder: index + 1 })),
});
const ids = (g: UiGroup) => g.players.map(player => player.playerId);
const seats = (g: UiGroup) => g.players.map(player => player.seatOrder);

describe("Group Builder golfer and tee-slot moves", () => {
  it("assigns an unassigned golfer to the requested slot and preserves identity", () => {
    const original = [group(1, []), group(2, [golfer(2)])];
    const result = placeGroupPlayer(original, golfer(1, { roundTeeId: null }), 1, 8);
    assert.equal(result.error, undefined);
    assert.deepEqual(ids(result.groups[0]), [1]);
    assert.deepEqual(result.groups[0].players[0], golfer(1, { seatOrder: 1, roundTeeId: 8 }));
    assert.deepEqual(original[0].players, []);
    assert.equal(result.groups[1], original[1]);
  });

  it("moves golfers between groups, inserts at a requested seat and keeps tee overrides", () => {
    const original = [group(1, [golfer(1), golfer(2, { roundTeeId: 9 }), golfer(3)]),
      group(2, [golfer(4), golfer(5)])];
    const result = placeGroupPlayer(original, golfer(2), 2, 8, 1);
    assert.deepEqual(ids(result.groups[0]), [1, 3]);
    assert.deepEqual(seats(result.groups[0]), [1, 2]);
    assert.deepEqual(ids(result.groups[1]), [4, 2, 5]);
    assert.deepEqual(seats(result.groups[1]), [1, 2, 3]);
    assert.equal(result.groups[1].players[1].roundTeeId, 9);
    assert.deepEqual(ids(original[0]), [1, 2, 3]);
  });

  it("rejects an incoming golfer when the destination is full", () => {
    const original = [group(1, [golfer(1), golfer(2), golfer(3), golfer(4)]),
      group(2, [golfer(5)])];
    const result = placeGroupPlayer(original, golfer(5), 1, 7);
    assert.match(result.error ?? "", /already has 4 players/);
    assert.equal(result.groups, original);
    assert.deepEqual(ids(result.groups[1]), [5]);
  });

  it("reorders golfers within a full group, including top, bottom, and no-op drops", () => {
    const original = [group(1, [golfer(1), golfer(2), golfer(3), golfer(4)])];
    const moved = placeGroupPlayer(original, golfer(1), 1, 7, 4).groups;
    assert.deepEqual(ids(moved[0]), [2, 3, 4, 1]);
    assert.deepEqual(seats(moved[0]), [1, 2, 3, 4]);
    assert.deepEqual(ids(placeGroupPlayer(moved, golfer(1), 1, 7, 0).groups[0]), [1, 2, 3, 4]);
    assert.equal(placeGroupPlayer(original, golfer(2), 1, 7, 2).groups, original);
  });

  it("does not assign inactive golfers or invent a missing destination", () => {
    const original = [group(1, [])];
    assert.match(placeGroupPlayer(original, golfer(1, { participationStatus: "NO_SHOW" }), 1, 7).error ?? "", /active golfers/);
    assert.match(placeGroupPlayer(original, golfer(1), 7, 7).error ?? "", /no longer available/);
    assert.deepEqual(original[0].players, []);
  });

  it("moves whole groups earlier/later without changing tee times, start holes or group numbers", () => {
    const original = [group(1, [golfer(1), golfer(2)]), group(2, [golfer(3)])];
    const result = moveGroupToAdjacentSlot(original, 2, "earlier");
    assert.deepEqual(ids(result[0]), [3]);
    assert.deepEqual(ids(result[1]), [1, 2]);
    assert.deepEqual(seats(result[1]), [1, 2]);
    for (let i = 0; i < original.length; i++) {
      const { players: _original, ...slot } = original[i];
      const { players: _moved, ...after } = result[i];
      assert.deepEqual(after, slot);
    }
    assert.equal(moveGroupToAdjacentSlot(original, 1, "earlier"), original);
    assert.equal(moveGroupToAdjacentSlot(original, 2, "later"), original);
  });
});


describe("Saved tee-time generator settings", () => {
  it("defaults an empty schedule to 08:00 and ten minutes", () => {
    assert.deepEqual(deriveTeeTimeGeneratorSettings([]), { start: "08:00", intervalMinutes: "10", groupsStartingOnTen: "0" });
  });

  it("recovers the start and interval in group order without modifying the saved slots", () => {
    const slots = [
      { ...group(2, []), teeTime: "11:12:00", startingHole: 1 },
      { ...group(1, []), teeTime: "11:00:00", startingHole: 1 },
      { ...group(3, []), teeTime: "11:24:00", startingHole: 1 },
    ];
    const original = JSON.stringify(slots);
    assert.deepEqual(deriveTeeTimeGeneratorSettings(slots), { start: "11:00", intervalMinutes: "12", groupsStartingOnTen: "0" });
    assert.equal(JSON.stringify(slots), original);
  });

  it("uses same-hole differences for split tees and counts the tenth-tee slots", () => {
    const slots = [
      { ...group(1, []), teeTime: "09:00", startingHole: 1 },
      { ...group(2, []), teeTime: "09:08", startingHole: 1 },
      { ...group(3, []), teeTime: "09:00", startingHole: 10 },
      { ...group(4, []), teeTime: "09:08", startingHole: 10 },
    ];
    assert.deepEqual(deriveTeeTimeGeneratorSettings(slots), { start: "09:00", intervalMinutes: "8", groupsStartingOnTen: "2" });
  });

  it("falls back to ten minutes for a single usable time or an unreliable interval", () => {
    const slots = [{ ...group(1, []), teeTime: "bad", startingHole: 1 }, { ...group(2, []), teeTime: "13:25", startingHole: 10 }];
    assert.deepEqual(deriveTeeTimeGeneratorSettings(slots), { start: "13:25", intervalMinutes: "10", groupsStartingOnTen: "1" });
  });
});
