// Regression test for the Server settings save (Phase 3D): one click saves, only real edits are
// sent, risky edits ask first, and success is reported only when the file really changed.
import { describe, expect, it } from "vitest";
import { notSaved, planChanges, riskyChanges, savedMessage } from "../settingsSave";

const entries = [
  { key: "max-players", value: "20", label: "Player limit", restart: true },
  { key: "difficulty", value: "easy", label: "Difficulty", restart: false },
  { key: "online-mode", value: "true", label: "Check accounts", restart: true },
];

describe("server settings save", () => {
  it("sends only values that differ from the file", () => {
    const c = planChanges(entries, { "max-players": "25", difficulty: "easy" });
    expect(c).toEqual([{ key: "max-players", label: "Player limit", from: "20", to: "25", restart: true }]);
    expect(planChanges(entries, {})).toEqual([]);
  });
  it("asks first only for risky edits", () => {
    expect(riskyChanges(planChanges(entries, { "max-players": "25" }))).toEqual([]);
    expect(riskyChanges(planChanges(entries, { "online-mode": "false" })).map((c) => c.key)).toEqual(["online-mode"]);
  });
  it("reports success only when the re-read file holds every saved value", () => {
    const c = planChanges(entries, { "max-players": "25", difficulty: "hard" });
    expect(notSaved(c, [{ key: "max-players", value: "25" }, { key: "difficulty", value: "hard" }])).toEqual([]);
    // The file didn't change (the bug the owner saw): both edits are reported as not saved.
    expect(notSaved(c, [{ key: "max-players", value: "20" }, { key: "difficulty", value: "easy" }]).map((x) => x.key)).toEqual(["max-players", "difficulty"]);
  });
  it("says when a restart is needed", () => {
    const c = planChanges(entries, { "max-players": "25" });
    expect(savedMessage("server.properties", c, true)).toBe("Saved 1 change to server.properties. Restart the server to use them.");
    expect(savedMessage("server.properties", c, false)).toBe("Saved 1 change to server.properties.");
  });
});

import { checkPending } from "../settingsSave";
describe("edits saved while the server runs", () => {
  const p = { at: 1_000_000, values: { "max-players": "25" } };
  it("reports values the file lost", () => {
    expect(checkPending(p, [{ key: "max-players", value: "20" }], null, false).lost).toEqual([{ key: "max-players", want: "25", now: "20" }]);
  });
  it("forgets only after a restart that kept them", () => {
    expect(checkPending(p, [{ key: "max-players", value: "25" }], null, false).done).toBe(false);
    expect(checkPending(p, [{ key: "max-players", value: "25" }], 2000, true).done).toBe(true);
    expect(checkPending(p, [{ key: "max-players", value: "25" }], 500, true).done).toBe(false);
  });
});
