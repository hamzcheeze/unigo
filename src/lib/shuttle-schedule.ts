export const DEPARTURE_MINUTES = [360, 390, 420, 450, 480, 510, 540, 570, 600, 660, 720, 780, 840, 900, 960, 1020, 1050, 1080, 1110, 1140, 1170];
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function nextScheduledDeparture({ after, inclusive }: { after: number; inclusive: boolean }):
  { kind: "today" | "tomorrow"; at: number; label: string } {
  const bangkok = after + BANGKOK_OFFSET_MS;
  const midnight = Math.floor(bangkok / DAY_MS) * DAY_MS - BANGKOK_OFFSET_MS;
  const minute = DEPARTURE_MINUTES.find(value => inclusive ? midnight + value * 60000 >= after : midnight + value * 60000 > after);
  const selectedMinute = minute ?? DEPARTURE_MINUTES[0];
  return {
    kind: minute === undefined ? "tomorrow" : "today",
    at: midnight + selectedMinute * 60000 + (minute === undefined ? DAY_MS : 0),
    label: `${String(Math.floor(selectedMinute / 60)).padStart(2, "0")}:${String(selectedMinute % 60).padStart(2, "0")}`,
  };
}
