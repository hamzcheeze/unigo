import { test } from "node:test";
import assert from "node:assert/strict";
import { nextScheduledDeparture } from "../src/lib/shuttle-schedule";

const expectedMinutes = [360, 390, 420, 450, 480, 510, 540, 570, 600, 660, 720, 780, 840, 900, 960, 1020, 1050, 1080, 1110, 1140, 1170];
const midnight = Date.parse("2026-11-07T00:00:00+07:00");

for (const [index, minute] of expectedMinutes.entries()) {
  test(`schedule boundary before, at and after departure minute ${minute}`, () => {
    const at = midnight + minute * 60000;
    const label = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    for (const inclusive of [true, false]) {
      assert.deepEqual(nextScheduledDeparture({ after: at - 1, inclusive }), { kind: "today", at, label });
    }
    assert.deepEqual(nextScheduledDeparture({ after: at, inclusive: true }), { kind: "today", at, label });
    const nextMinute = expectedMinutes[index + 1];
    const expected = nextMinute === undefined
      ? { kind: "tomorrow", at: midnight + 86400000 + 360 * 60000, label: "06:00" }
      : { kind: "today", at: midnight + nextMinute * 60000, label: `${String(Math.floor(nextMinute / 60)).padStart(2, "0")}:${String(nextMinute % 60).padStart(2, "0")}` };
    assert.deepEqual(nextScheduledDeparture({ after: at, inclusive: false }), expected);
    assert.deepEqual(nextScheduledDeparture({ after: at + 1, inclusive: false }), expected);
    assert.deepEqual(nextScheduledDeparture({ after: at + 1, inclusive: true }), expected);
  });
}

test("Bangkok service date is independent of the host timezone and UTC date", () => {
  const previous = process.env.TZ;
  try {
    for (const timezone of ["UTC", "America/Los_Angeles", "Asia/Tokyo", "Asia/Bangkok"]) {
      process.env.TZ = timezone;
      assert.deepEqual(nextScheduledDeparture({ after: Date.parse("2026-11-06T23:00:00Z"), inclusive: true }), {
        kind: "today", at: Date.parse("2026-11-06T23:00:00Z"), label: "06:00",
      });
      assert.deepEqual(nextScheduledDeparture({ after: Date.parse("2026-11-06T17:00:00Z"), inclusive: false }), {
        kind: "today", at: Date.parse("2026-11-06T23:00:00Z"), label: "06:00",
      });
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

for (const [date, tomorrow] of [["2026-12-31", "2027-01-01"], ["2028-02-28", "2028-02-29"], ["2028-02-29", "2028-03-01"], ["2026-11-30", "2026-12-01"]]) {
  test(`schedule rolls ${date} over to ${tomorrow}`, () => {
    assert.deepEqual(nextScheduledDeparture({ after: Date.parse(`${date}T23:59:59+07:00`), inclusive: false }), {
      kind: "tomorrow", at: Date.parse(`${tomorrow}T06:00:00+07:00`), label: "06:00",
    });
  });
}
