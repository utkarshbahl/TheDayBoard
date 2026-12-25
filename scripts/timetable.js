// Academics personal timetable: own classes only, plain-text weekly
// view. Copy central in ACADEMICS.timetable. Signed-out / feature
// off shows nothing (no sign-in prompt, no public counts).
import { RPCS, ACADEMICS } from "./config.js";
import { supabase } from "./supabase.js";

const TT = ACADEMICS.timetable;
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

  const status = panel.querySelector("[data-tt-status]");
  const week = panel.querySelector("[data-tt-week]");
  let classes = [];

  function render() {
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

  void load();
}
