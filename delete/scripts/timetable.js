// Academics personal timetable: own classes only, plain-text weekly
// view. Copy central in ACADEMICS.timetable. Signed-out / feature
// off shows nothing (no sign-in prompt, no public counts).
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const TT = ACADEMICS.timetable;
const EXPORT = TT.export ?? {};
const CLASH = TT.clashCheck ?? {};
const COPY = TT.copyText ?? {};
const panel = document.querySelector("#timetableView");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);
  const formatTime = (value) => {
    const [hour, minute] = String(value).slice(0, 5).split(":").map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
  };
  const timeText = (row) => row.endsAt
    ? fill(TT.timeRange, { start: formatTime(row.startsAt), end: formatTime(row.endsAt) })
    : formatTime(row.startsAt);
  const classText = (row) => fill(row.room ? TT.roomLine : TT.classLine,
    { time: timeText(row), subject: row.subject, room: row.room || "" });

  panel.innerHTML = `
    <div class="academic-help-heading"><div><p class="section-kicker">MY TIMETABLE</p><h2></h2></div><p data-tt-hint></p></div>
    <form class="timetable-form" data-tt-form>
      <label><span data-tt-subject-label></span><input name="subject" maxlength="80" required data-tt-subject></label>
      <label><span data-tt-day-label></span><select name="weekday" data-tt-day></select></label>
      <label><span data-tt-start-label></span><input name="startsAt" type="time" required></label>
      <label><span data-tt-end-label></span><input name="endsAt" type="time"></label>
      <label><span data-tt-room-label></span><input name="room" maxlength="40" data-tt-room></label>
      <button type="submit" class="timetable-add" data-tt-add></button>
    </form>
    <button type="button" class="timetable-add" data-tt-export hidden></button>
    <button type="button" class="timetable-add" data-tt-clash hidden aria-expanded="false"></button>
    <button type="button" class="timetable-add" data-tt-copy hidden></button>
    <div class="timetable-week" data-tt-clash-result hidden></div>
    <p class="timetable-status" data-tt-status role="status"></p>
    <div class="timetable-week" data-tt-week></div>`;
  panel.querySelector("h2").textContent = TT.title;
  panel.querySelector("[data-tt-hint]").textContent = TT.hint;
  panel.querySelector("[data-tt-subject-label]").textContent = TT.subjectLabel;
  panel.querySelector("[data-tt-subject]").placeholder = TT.subjectPlaceholder;
  panel.querySelector("[data-tt-day-label]").textContent = TT.dayLabel;
  panel.querySelector("[data-tt-start-label]").textContent = TT.startLabel;
  panel.querySelector("[data-tt-end-label]").textContent = TT.endLabel;
  panel.querySelector("[data-tt-room-label]").textContent = TT.roomLabel;
  panel.querySelector("[data-tt-room]").placeholder = TT.roomPlaceholder;
  const addButton = panel.querySelector("[data-tt-add]");
  addButton.textContent = TT.addLabel;
  const daySelect = panel.querySelector("[data-tt-day]");
  TT.days.forEach((day) => {
    const option = document.createElement("option");
    option.value = String(day.value);
    option.textContent = day.label;
    daySelect.append(option);
  });
  // Default to today (IST) so adding today's class is one step.
  const todayName = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", weekday: "long",
  }).format(new Date());
  const today = TT.days.find((day) => day.label === todayName);
  if (today) daySelect.value = String(today.value);

  const exportButton = panel.querySelector("[data-tt-export]");
  exportButton.textContent = EXPORT.label ?? "";
  const clashButton = panel.querySelector("[data-tt-clash]");
  clashButton.textContent = CLASH.buttonLabel ?? "";
  const clashResult = panel.querySelector("[data-tt-clash-result]");
  const copyButton = panel.querySelector("[data-tt-copy]");
  copyButton.textContent = COPY.buttonLabel ?? "";
  const status = panel.querySelector("[data-tt-status]");
  const week = panel.querySelector("[data-tt-week]");
  let classes = [];
  let exportEnabled = true;
  let clashEnabled = true;
  let copyEnabled = true;
  let clashOpen = false;

  // Clash checker + free slots (ACADEMICS.timetable.clashCheck):
  // own classes only, worked out on this device. Overlaps on the
  // same day are clashes; merged busy time inside the central
  // day window leaves the free slots on days with classes.
  const toMinutes = (value) => {
    const [hour, minute] = String(value).slice(0, 5).split(":").map(Number);
    return hour * 60 + minute;
  };
  const fromMinutes = (total) => formatTime(
    `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`);
  const rangeText = (start, end) => fill(TT.timeRange,
    { start: fromMinutes(start), end: fromMinutes(end) });
  const durationText = (minutes) => {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!hours) return fill(CLASH.durationMinutes, { minutes: rest });
    return fill(hours === 1 ? CLASH.durationHour : CLASH.durationHours,
      { hours, minutes: rest });
  };
  const intervalOf = (row) => {
    const start = toMinutes(row.startsAt);
    const end = row.endsAt ? toMinutes(row.endsAt)
      : start + (CLASH.defaultMinutes ?? 60);
    return { row, start, end: Math.max(end, start) };
  };
  function renderClashResult() {
    clashResult.replaceChildren();
    const clashes = [];
    const free = [];
    const windowStart = toMinutes(CLASH.dayWindowStart ?? "08:00");
    const windowEnd = toMinutes(CLASH.dayWindowEnd ?? "18:00");
    TT.days.forEach((day) => {
      const items = classes.filter((row) => row.weekday === day.value)
        .map(intervalOf).sort((a, b) => a.start - b.start || a.end - b.end);
      items.forEach((item, index) => {
        items.slice(index + 1).forEach((other) => {
          if (other.start >= item.end) return;
          clashes.push(fill(CLASH.clashLine, {
            day: day.label, a: item.row.subject, b: other.row.subject,
            range: rangeText(Math.max(item.start, other.start),
              Math.min(item.end, other.end)),
          }));
        });
      });
      if (!items.length) return;
      let cursor = windowStart;
      const busy = [];
      items.forEach((item) => {
        const start = Math.max(item.start, windowStart);
        const end = Math.min(item.end, windowEnd);
        if (end <= start) return;
        if (busy.length && start <= busy[busy.length - 1][1])
          busy[busy.length - 1][1] = Math.max(busy[busy.length - 1][1], end);
        else busy.push([start, end]);
      });
      [...busy, [windowEnd, windowEnd]].forEach(([start, end]) => {
        if (start - cursor >= (CLASH.minFreeMinutes ?? 30))
          free.push(fill(CLASH.freeLine, {
            day: day.label, range: rangeText(cursor, start),
            duration: durationText(start - cursor),
          }));
        cursor = Math.max(cursor, end);
      });
    });
    const block = (title, lines, emptyLine) => {
      const section = document.createElement("section");
      section.className = "timetable-day";
      const heading = document.createElement("h3");
      heading.textContent = title;
      section.append(heading);
      (lines.length ? lines : [emptyLine]).forEach((line) => {
        const node = document.createElement("p");
        node.className = lines.length ? "timetable-class" : "timetable-none";
        node.textContent = line;
        section.append(node);
      });
      return section;
    };
    clashResult.append(
      block(CLASH.clashesTitle, clashes, CLASH.noClashes),
      block(CLASH.freeTitle, free, fill(CLASH.freeNone, {
        minutes: CLASH.minFreeMinutes ?? 30,
        window: rangeText(windowStart, windowEnd),
      })));
  }
  function syncClashControls() {
    clashButton.hidden = !clashEnabled || !classes.length;
    if (clashButton.hidden) clashOpen = false;
    clashButton.textContent = clashOpen
      ? (CLASH.hideLabel ?? "") : (CLASH.buttonLabel ?? "");
    clashButton.setAttribute("aria-expanded", String(clashOpen));
    clashResult.hidden = !clashOpen;
    if (clashOpen) renderClashResult();
  }
  clashButton.addEventListener("click", () => {
    if (!clashEnabled || !classes.length) return;
    clashOpen = !clashOpen;
    syncClashControls();
    // Count only; subjects, days and times never leave the device.
    if (clashOpen && RPCS.recordTimetableClashCheck)
      void Promise.resolve(supabase.rpc(RPCS.recordTimetableClashCheck))
        .catch(() => {});
  });

  function render() {
    exportButton.hidden = !exportEnabled || !classes.length;
    copyButton.hidden = !copyEnabled || !classes.length;
    syncClashControls();
    week.replaceChildren();
    if (!classes.length) {
      const empty = document.createElement("p");
      empty.className = "timetable-empty";
      empty.textContent = TT.empty;
      week.append(empty);
      return;
    }
    TT.days.forEach((day) => {
      const rows = classes.filter((row) => row.weekday === day.value);
      const block = document.createElement("section");
      block.className = "timetable-day";
      const heading = document.createElement("h3");
      heading.textContent = day.label;
      block.append(heading);
      if (!rows.length) {
        const none = document.createElement("p");
        none.className = "timetable-none";
        none.textContent = TT.dayEmpty;
        block.append(none);
      }
      rows.forEach((row) => {
        const line = document.createElement("p");
        line.className = "timetable-class";
        const text = document.createElement("span");
        text.textContent = classText(row);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "timetable-delete";
        remove.textContent = TT.deleteLabel;
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          const { error } = await supabase.rpc(RPCS.deleteTimetableClass,
            { p_class: row.id });
          if (error) {
            status.textContent = TT.deleteFailedLabel;
            remove.disabled = false;
            return;
          }
          classes = classes.filter((item) => item.id !== row.id);
          status.textContent = "";
          render();
        });
        line.append(text, remove);
        block.append(line);
      });
      week.append(block);
    });
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { panel.dataset.ttHidden = "true"; return; }
      const { data: result, error } = await supabase.rpc(RPCS.myTimetable);
      if (error) throw error;
      if (result?.enabled === false) { panel.dataset.ttHidden = "true"; return; }
      exportEnabled = result?.exportEnabled !== false;
      clashEnabled = result?.clashEnabled !== false;
      copyEnabled = result?.copyTextEnabled !== false;
      classes = Array.isArray(result?.classes) ? result.classes : [];
      render();
    } catch (error) {
      console.warn("Timetable could not load.", error);
      status.textContent = TT.failedLabel;
    }
  }

  panel.querySelector("[data-tt-form]").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    addButton.disabled = true;
    addButton.textContent = TT.addingLabel;
    const { data: result, error } = await supabase.rpc(RPCS.addTimetableClass, {
      p_subject: form.subject.value.trim(),
      p_weekday: Number(form.weekday.value),
      p_starts_at: form.startsAt.value,
      p_ends_at: form.endsAt.value || null,
      p_room: form.room.value.trim() || null,
    });
    addButton.disabled = false;
    addButton.textContent = TT.addLabel;
    if (error || !result?.class) {
      status.textContent = TT.failedLabel;
      return;
    }
    classes = [...classes, result.class].sort((a, b) =>
      String(a.startsAt).localeCompare(String(b.startsAt)));
    form.subject.value = "";
    form.room.value = "";
    status.textContent = "";
    render();
  });

  const icsEscape = (value) => String(value ?? "")
    .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
  const icsFold = (line) => {
    const chars = Array.from(line);
    if (chars.length <= 75) return line;
    const parts = [chars.slice(0, 75).join("")];
    for (let at = 75; at < chars.length; at += 74)
      parts.push(` ${chars.slice(at, at + 74).join("")}`);
    return parts.join("\r\n");
  };
  // Next date (IST) with this weekday, so DTSTART matches BYDAY.
  const nextDateFor = (weekday) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: EXPORT.timeZone ?? "Asia/Kolkata",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    const base = new Date(Date.UTC(get("year"), get("month") - 1, get("day")));
    const delta = (weekday - base.getUTCDay() + 7) % 7;
    base.setUTCDate(base.getUTCDate() + delta);
    return base.toISOString().slice(0, 10).replaceAll("-", "");
  };
  const endTime = (row) => {
    if (row.endsAt) return String(row.endsAt).slice(0, 5).replace(":", "") + "00";
    const [hour, minute] = String(row.startsAt).slice(0, 5).split(":").map(Number);
    const total = hour * 60 + minute + (EXPORT.defaultMinutes ?? 60);
    return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}${String(total % 60).padStart(2, "0")}00`;
  };
  function buildTimetableIcs() {
    const stamp = new Date().toISOString().replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
    const tz = EXPORT.timeZone ?? "Asia/Kolkata";
    const lines = [
      "BEGIN:VCALENDAR",
      `PRODID:${EXPORT.prodId ?? ""}`,
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      `X-WR-CALNAME:${icsEscape(EXPORT.calendarName ?? TT.title)}`,
      "BEGIN:VTIMEZONE",
      `TZID:${tz}`,
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      "TZOFFSETFROM:+0530",
      "TZOFFSETTO:+0530",
      "TZNAME:IST",
      "END:STANDARD",
      "END:VTIMEZONE",
    ];
    classes.forEach((row, index) => {
      const date = nextDateFor(row.weekday);
      const start = `${String(row.startsAt).slice(0, 5).replace(":", "")}00`;
      lines.push(
        "BEGIN:VEVENT",
        `UID:timetable-${row.id ?? index}@${EXPORT.uidDomain ?? ""}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=${tz}:${date}T${start}`,
        `DTEND;TZID=${tz}:${date}T${endTime(row)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${(EXPORT.byDay ?? [])[row.weekday] ?? ""}`,
        `SUMMARY:${icsEscape(row.subject)}`,
        ...(row.room ? [`LOCATION:${icsEscape(row.room)}`] : []),
        "STATUS:CONFIRMED",
        "END:VEVENT",
      );
    });
    lines.push("END:VCALENDAR");
    return `${lines.map(icsFold).join("\r\n")}\r\n`;
  }
  exportButton.addEventListener("click", () => {
    if (!exportEnabled || !classes.length || exportButton.disabled) return;
    exportButton.disabled = true;
    exportButton.textContent = EXPORT.exporting ?? EXPORT.label ?? "";
    try {
      const blob = new Blob([buildTimetableIcs()],
        { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = EXPORT.fileName ?? "timetable.ics";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = EXPORT.done ?? "";
      // Count only; the file itself never leaves the device.
      if (RPCS.recordTimetableExport)
        void Promise.resolve(supabase.rpc(RPCS.recordTimetableExport))
          .catch(() => {});
    } catch {
      status.textContent = EXPORT.failed ?? "";
    } finally {
      exportButton.disabled = false;
      exportButton.textContent = EXPORT.label ?? "";
    }
  });

  // Copy timetable text (ACADEMICS.timetable.copyText): your
  // whole week as plain text, day by day for days you have
  // classes, built on this device for the clipboard only.
  const buildTimetableText = () => {
    const lines = [COPY.titleLine ?? TT.title, ""];
    TT.days.forEach((day) => {
      const rows = classes.filter((row) => row.weekday === day.value);
      if (!rows.length) return;
      lines.push(fill(COPY.dayLine ?? "{day}", { day: day.label }));
      rows.forEach((row) => lines.push(fill(
        row.room ? (COPY.roomLine ?? TT.roomLine) : (COPY.classLine ?? TT.classLine),
        { time: timeText(row), subject: row.subject, room: row.room || "" })));
      lines.push("");
    });
    return lines.join("\n").trimEnd();
  };
  copyButton.addEventListener("click", async () => {
    if (!copyEnabled || !classes.length || copyButton.disabled) return;
    copyButton.disabled = true;
    copyButton.textContent = COPY.copyingLabel ?? COPY.buttonLabel ?? "";
    try {
      await navigator.clipboard.writeText(buildTimetableText());
      status.textContent = COPY.done ?? "";
      // Count only; the text itself never leaves the device.
      if (RPCS.recordTimetableCopyText)
        void Promise.resolve(supabase.rpc(RPCS.recordTimetableCopyText))
          .catch(() => {});
    } catch {
      status.textContent = COPY.failed ?? "";
    } finally {
      copyButton.disabled = false;
      copyButton.textContent = COPY.buttonLabel ?? "";
    }
  });

  void load();
}
