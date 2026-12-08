import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  filterMeetingsForDate,
  formatPortugueseDateHeader,
  parseLocalDateIso,
  shiftDateByDays,
  toLocalDateIso,
  type ScheduledMeeting,
} from "../src/domain/calendarSchedule";

const meeting = (over: Partial<ScheduledMeeting>): ScheduledMeeting =>
  ({ id: "1", title: "t", roomCode: "abc-defg-hij", dateIso: "2026-12-06", startTime: "10:00", endTime: "", hostName: "h", status: "SCHEDULED", unlimitedRecordingEnabled: true, description: "", ...over }) as ScheduledMeeting;

describe("calendarSchedule", () => {
  it("toLocalDateIso e parseLocalDateIso fazem ida e volta sem virar o dia (fuso)", () => {
    for (const iso of ["2026-01-01", "2026-03-08", "2026-10-25", "2026-12-31"]) {
      assert.equal(toLocalDateIso(parseLocalDateIso(iso)), iso);
    }
  });

  it("shiftDateByDays atravessa mês e ano", () => {
    assert.equal(toLocalDateIso(shiftDateByDays(parseLocalDateIso("2026-12-31"), 1)), "2027-01-01");
    assert.equal(toLocalDateIso(shiftDateByDays(parseLocalDateIso("2026-03-01"), -1)), "2026-02-28");
  });

  it("formatPortugueseDateHeader usa dia da semana e mês abreviados em pt-BR", () => {
    assert.equal(formatPortugueseDateHeader(parseLocalDateIso("2026-12-06")), "dom., 6 de dez.");
  });

  it("filterMeetingsForDate filtra o dia, ignora canceladas e ordena por horário", () => {
    const list = [
      meeting({ id: "a", startTime: "15:00" }),
      meeting({ id: "b", startTime: "09:00" }),
      meeting({ id: "c", status: "CANCELLED" }),
      meeting({ id: "d", dateIso: "2026-12-07" }),
    ];
    assert.deepEqual(filterMeetingsForDate(list, "2026-12-06").map((m) => m.id), ["b", "a"]);
  });
});
