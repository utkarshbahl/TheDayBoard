// People group hangout plan: create a hangout (title,
// date, time, place), join by code, members by @username
// mark coming, a shared checklist and notes. Members only
// (RLS + RPCs); live updates arrive for members only.
// Copy central in PEOPLE.hangout. Signed-out / feature off
// shows nothing. No reminders, no public counts.
import { RPCS, PEOPLE, CHANNELS } from "./config.js";
import { supabase } from "./supabase.js";

const RC = PEOPLE.hangout ?? {};
const panel = document.querySelector("#peopleHangout");
if (panel) {
  const fill = (text, values) => Object.entries(values).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text ?? "");
  // Pure helpers (unit-tested by extraction): join codes are
  // trimmed, upper-cased and stripped of spaces/hyphens;
  // upcoming = open and dated today or later (local date
  // string), everything else is past/closed.
  function normaliseCode(value) {
    return String(value ?? "").trim().toUpperCase().replace(/[\s-]/g, "");
  }
  function buildHangoutSections(hangouts, today) {
    const upcoming = [];
    const past = [];
    (hangouts ?? []).forEach((hangout) => {
      if (hangout.status === "open"
          && String(hangout.date ?? "") >= today) {
        upcoming.push(hangout);
      } else {
        past.push(hangout);
      }
    });
    return { upcoming, past };
  }
  const HC = RC.copy ?? {};
  let copyEnabled = false;
  // Pure helper (unit-tested by extraction): the hangout as
  // plain text -- title, when/place, members coming,
  // checklist, notes. Clipboard only, never sent anywhere.
  function buildHangoutCopyText(hangout, copyCfg) {
    const lines = [
      fill(copyCfg.heading, { title: hangout.title ?? "" }),
      fill(copyCfg.whenLine, {
        date: hangout.date ?? "", time: hangout.time ?? "",
        place: hangout.place ?? "" })];
    if (hangout.status !== "open") lines.push(copyCfg.closedLine);
    lines.push("", copyCfg.membersTitle);
    (hangout.members ?? []).forEach((member) => {
      lines.push(fill(member.coming ? copyCfg.memberComing
        : copyCfg.memberNotComing,
        { username: member.username ?? "" }));
    });
    lines.push("", copyCfg.checklistTitle);
    if ((hangout.items ?? []).length) {
      hangout.items.forEach((item) => {
        lines.push(fill(item.done ? copyCfg.itemDone
          : copyCfg.itemOpen, { body: item.body ?? "",
            username: item.username ?? "" }));
      });
    } else {
      lines.push(copyCfg.checklistEmpty);
    }
    lines.push("", copyCfg.notesTitle);
    if ((hangout.notes ?? []).length) {
      hangout.notes.forEach((note) => {
        lines.push(fill(copyCfg.noteLine,
          { username: note.username ?? "",
            body: note.body ?? "" }));
      });
    } else {
      lines.push(copyCfg.notesEmpty);
    }
    return lines.join("\n");
  }
  function hangoutWhenLine(hangout) {
    return fill(RC.whenLine, {
      date: hangout.date ?? "", time: hangout.time ?? "",
      place: hangout.place ?? "" });
  }
  const todayString = () => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
      + `-${pad(now.getDate())}`;
  };

  panel.innerHTML = `
    <p class="hangout-title" data-rc-title></p>
    <p class="hangout-intro" data-rc-hint></p>
    <form class="hangout-form" data-rc-create>
      <label><span data-rc-name-label></span><input name="title" required data-rc-name></label>
      <label><span data-rc-date-label></span><input name="date" required type="date" data-rc-date></label>
      <label><span data-rc-time-label></span><input name="time" required type="time" data-rc-time></label>
      <label><span data-rc-place-label></span><input name="place" required data-rc-place></label>
      <button type="submit" data-rc-create-btn></button>
    </form>
    <form class="hangout-form" data-rc-join>
      <label><span data-rc-join-label></span><input name="code" required data-rc-code autocomplete="off"></label>
      <button type="submit" data-rc-join-btn></button>
    </form>
    <p class="hangout-status" data-rc-message role="status"></p>
    <div data-rc-list></div>`;
  panel.querySelector("[data-rc-title]").textContent = RC.title ?? "";
  panel.querySelector("[data-rc-hint]").textContent = RC.hint ?? "";
  panel.querySelector("[data-rc-name-label]").textContent =
    RC.nameLabel ?? "";
  const nameInput = panel.querySelector("[data-rc-name]");
  nameInput.placeholder = RC.namePlaceholder ?? "";
  nameInput.maxLength = RC.nameMax ?? 80;
  panel.querySelector("[data-rc-date-label]").textContent =
    RC.dateLabel ?? "";
  const dateInput = panel.querySelector("[data-rc-date]");
  dateInput.min = todayString();
  panel.querySelector("[data-rc-time-label]").textContent =
    RC.timeLabel ?? "";
  const timeInput = panel.querySelector("[data-rc-time]");
  panel.querySelector("[data-rc-place-label]").textContent =
    RC.placeLabel ?? "";
  const placeInput = panel.querySelector("[data-rc-place]");
  placeInput.placeholder = RC.placePlaceholder ?? "";
  placeInput.maxLength = RC.placeMax ?? 120;
  panel.querySelector("[data-rc-create-btn]").textContent =
    RC.create ?? "";
  panel.querySelector("[data-rc-join-label]").textContent =
    RC.joinLabel ?? "";
  const codeInput = panel.querySelector("[data-rc-code]");
  codeInput.placeholder = RC.joinPlaceholder ?? "";
  codeInput.maxLength = (RC.codeLength ?? 6) + 4;
  panel.querySelector("[data-rc-join-btn]").textContent = RC.join ?? "";
  const message = panel.querySelector("[data-rc-message]");
  const list = panel.querySelector("[data-rc-list]");
  message.textContent = RC.loading ?? "";
  let hangouts = [];
  let counted = false;
  let reloadTimer = null;

  function hideAll() { panel.hidden = true; }

  async function act(rpc, args, doneLabel, failedLabel) {
    const { data: result, error } = await supabase.rpc(rpc, args);
    if (error || result?.ok === false) {
      message.textContent = failedLabel ?? RC.failed ?? "";
      return null;
    }
    if (doneLabel) {
      message.textContent = typeof doneLabel === "function"
        ? doneLabel(result) : doneLabel;
    }
    await load();
    return result;
  }

  const text = (tag, className, value) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = value ?? "";
    return el;
  };
  const button = (label, className, onClick) => {
    const btn = text("button", className, label);
    btn.type = "button";
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      await onClick();
    });
    return btn;
  };
  const field = (label, draftKey, drafts, attrs = {}) => {
    const wrap = document.createElement("label");
    wrap.append(text("span", "", label));
    const input = document.createElement("input");
    Object.assign(input, attrs);
    input.dataset.rcDraft = draftKey;
    if (drafts[draftKey]) input.value = drafts[draftKey];
    wrap.append(input);
    return { wrap, input };
  };

  function renderHangout(hangout, drafts) {
    const isOpen = hangout.status === "open";
    const box = document.createElement("div");
    box.append(text("p", "hangout-title",
      hangout.title ?? ""
      + (isOpen ? "" : ` · ${RC.closed ?? ""}`)));
    box.append(text("p", "hangout-title", hangoutWhenLine(hangout)));
    box.append(text("p", "hangout-title",
      fill(RC.codeLine, { code: hangout.code })));
    if (copyEnabled) {
      box.append(button(HC.button, "", async () => {
        try {
          await navigator.clipboard.writeText(
            buildHangoutCopyText(hangout, HC));
        } catch {
          message.textContent = HC.failed ?? "";
          return;
        }
        message.textContent = HC.copied ?? "";
        void supabase.rpc(RPCS.recordPeopleHangoutCopy,
          { p_hangout: hangout.id }).then(() => {}, () => {});
      }));
    }
    if (isOpen && hangout.isCreator) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const title = field(RC.nameLabel, `title-${hangout.id}`,
        drafts, { required: true, maxLength: RC.nameMax ?? 80 });
      if (!title.input.value) title.input.value = hangout.title ?? "";
      const date = field(RC.dateLabel, `date-${hangout.id}`,
        drafts, { type: "date", required: true, min: todayString() });
      if (!date.input.value) date.input.value = hangout.date ?? "";
      const time = field(RC.timeLabel, `time-${hangout.id}`,
        drafts, { type: "time", required: true });
      if (!time.input.value) time.input.value = hangout.time ?? "";
      const place = field(RC.placeLabel, `place-${hangout.id}`,
        drafts, { required: true, maxLength: RC.placeMax ?? 120 });
      if (!place.input.value) place.input.value = hangout.place ?? "";
      const save = text("button", "", RC.detailsSave);
      save.type = "submit";
      form.append(title.wrap, date.wrap, time.wrap, place.wrap, save);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        save.disabled = true;
        await act(RPCS.setPeopleHangoutDetails, {
          p_hangout: hangout.id,
          p_title: title.input.value.trim(),
          p_date: date.input.value,
          p_time: time.input.value,
          p_place: place.input.value.trim(),
        }, RC.detailsSaved, RC.detailsFailed);
      });
      box.append(form);
    }
    box.append(text("p", "hangout-title", RC.membersTitle));
    const members = document.createElement("ul");
    (hangout.members ?? []).forEach((member) => {
      const tags = [member.isMe ? RC.you : "",
        member.isCreator ? RC.creator : ""].filter(Boolean).join(", ");
      const row = text("li", "", fill(RC.memberLine, {
        username: `${member.username ?? ""}${tags ? ` (${tags})` : ""}`,
        coming: member.coming ? RC.comingLabel : RC.notComingLabel }));
      if (isOpen && member.isMe) {
        row.append(button(
          member.coming ? RC.markNotComing : RC.markComing,
          "", () => act(RPCS.setPeopleHangoutComing,
            { p_hangout: hangout.id, p_coming: !member.coming },
            "", RC.comingFailed)));
      }
      members.append(row);
    });
    box.append(members);
    box.append(text("p", "hangout-title", RC.checklistTitle));
    if ((hangout.items ?? []).length) {
      const items = document.createElement("ul");
      hangout.items.forEach((item) => {
        const row = text("li", "", fill(RC.itemLine, {
          body: item.body ?? "", username: item.username ?? "" })
          + (item.done ? ` · ${RC.itemDone ?? ""}` : ""));
        if (isOpen) {
          row.append(button(item.done ? RC.itemReopen : RC.itemTick,
            "", () => act(RPCS.setPeopleHangoutItemDone,
              { p_item: item.id, p_done: !item.done },
              "", RC.itemFailed)));
        }
        if (item.isMe || hangout.isCreator) {
          row.append(button(RC.deleteItem, "", () => act(
            RPCS.deletePeopleHangoutItem,
            { p_item: item.id }, "", RC.itemFailed)));
        }
        items.append(row);
      });
      box.append(items);
    } else {
      box.append(text("p", "hangout-empty", RC.checklistEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const body = field(RC.checklistTitle, `item-${hangout.id}`,
        drafts, { required: true, maxLength: RC.itemMax ?? 200,
          placeholder: RC.itemPlaceholder ?? "" });
      const add = text("button", "", RC.addItem);
      add.type = "submit";
      form.append(body.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.addPeopleHangoutItem,
          { p_hangout: hangout.id,
            p_body: body.input.value.trim() }, "", RC.itemFailed);
      });
      box.append(form);
    }
    box.append(text("p", "hangout-title", RC.notesTitle));
    if ((hangout.notes ?? []).length) {
      const notes = document.createElement("ul");
      hangout.notes.forEach((note) => {
        const row = text("li", "", fill(RC.noteLine, {
          username: note.username ?? "", body: note.body ?? "" }));
        if (note.isMe) row.append(button(RC.deleteNote,
          "", () => act(RPCS.deletePeopleHangoutNote,
            { p_note: note.id }, "", RC.noteFailed)));
        notes.append(row);
      });
      box.append(notes);
    } else {
      box.append(text("p", "hangout-empty", RC.notesEmpty));
    }
    if (isOpen) {
      const form = document.createElement("form");
      form.className = "hangout-form";
      const body = field(RC.notesTitle, `note-${hangout.id}`,
        drafts, { required: true, maxLength: RC.noteMax ?? 500,
          placeholder: RC.notePlaceholder ?? "" });
      const add = text("button", "", RC.addNote);
      add.type = "submit";
      form.append(body.wrap, add);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        add.disabled = true;
        await act(RPCS.addPeopleHangoutNote,
          { p_hangout: hangout.id,
            p_body: body.input.value.trim() }, "", RC.noteFailed);
      });
      box.append(form);
      box.append(button(hangout.isCreator ? RC.close : RC.leave,
        "", async () => {
          if (!confirm(hangout.isCreator
              ? RC.closeConfirm : RC.leaveConfirm)) return;
          await act(RPCS.leavePeopleHangout,
            { p_hangout: hangout.id },
            (result) => result?.closed ? RC.closedDone : RC.left,
            RC.leaveFailed);
        }));
    }
    return box;
  }

  function render() {
    const drafts = {};
    list.querySelectorAll("[data-rc-draft]").forEach((input) => {
      if (input.value) drafts[input.dataset.rcDraft] = input.value;
    });
    list.replaceChildren();
    const { upcoming, past } = buildHangoutSections(
      hangouts, todayString());
    if (!upcoming.length && !past.length) {
      list.append(text("p", "hangout-empty", RC.empty));
      return;
    }
    if (upcoming.length) {
      list.append(text("p", "hangout-title", RC.upcomingTitle));
      upcoming.forEach((hangout) =>
        list.append(renderHangout(hangout, drafts)));
    }
    if (past.length) {
      list.append(text("p", "hangout-title", RC.pastTitle));
      past.forEach((hangout) =>
        list.append(renderHangout(hangout, drafts)));
    }
  }

  async function load() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) { hideAll(); return; }
      const countView = !counted;
      const { data: result, error } = await supabase.rpc(
        RPCS.myPeopleHangouts, { p_count_view: countView });
      if (error) throw error;
      if (result?.enabled === false) { hideAll(); return; }
      panel.hidden = false;
      if (countView) counted = true;
      copyEnabled = result?.copyEnabled !== false;
      hangouts = Array.isArray(result?.hangouts)
        ? result.hangouts : [];
      if (message.textContent === (RC.loading ?? ""))
        message.textContent = "";
      render();
    } catch (error) {
      console.warn("Hangouts could not load.", error);
      message.textContent = RC.failed ?? "";
    }
  }

  panel.querySelector("[data-rc-create]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.createPeopleHangout, {
        p_title: nameInput.value.trim(),
        p_date: dateInput.value,
        p_time: timeInput.value,
        p_place: placeInput.value.trim(),
      }, RC.created, RC.createFailed);
      if (result) {
        nameInput.value = ""; dateInput.value = "";
        timeInput.value = ""; placeInput.value = "";
      }
    });
  panel.querySelector("[data-rc-join]")
    .addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await act(RPCS.joinPeopleHangout,
        { p_code: normaliseCode(codeInput.value) },
        (data) => data?.already ? RC.joinAlready : RC.joined,
        RC.joinFailed);
      if (result) codeInput.value = "";
    });

  // Live for members: RLS limits realtime rows to your hangouts.
  const scheduleReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { void load(); }, 400);
  };
  supabase.channel(CHANNELS.hangoutLive)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "people_hangouts" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public",
        table: "people_hangout_members" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public",
        table: "people_hangout_items" },
      scheduleReload)
    .on("postgres_changes",
      { event: "*", schema: "public",
        table: "people_hangout_notes" },
      scheduleReload)
    .subscribe();

  void load();
}
