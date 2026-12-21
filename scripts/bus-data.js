// Central bus schedule data, mirroring scripts/mess-menu-data.js.
//
// The live schedule is edited in Admin and stored in Supabase
// site_settings (bus_schedule_data). DEFAULT_BUS_SCHEDULE below is the
// built-in fallback used until that loads, or if it is unavailable.
// It used to be hardcoded as tables in bus-timings.html.
//
// Entry shape: { from, to, time: "HH:MM" (24h), days: [0=Sunday..6] }
export const BUS_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const DEFAULT_BUS_SCHEDULE = {
  "weekday": [
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "06:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "07:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "07:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "08:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "07:00",
      "days": [
        1
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "08:00",
      "days": [
        1
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "10:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "11:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "14:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "16:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "16:30",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "18:05",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "18:45",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "17:30",
      "days": [
        5
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "19:30",
      "days": [
        5
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "20:15",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "21:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "21:00",
      "days": [
        1,
        2,
        3,
        4,
        5
      ]
    }
  ],
  "weekend": [
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "07:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "08:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "10:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "12:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "13:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "15:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "16:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "16:30",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "17:15",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Raja Park",
      "time": "17:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Campus",
      "to": "Ajmeri Gate",
      "time": "18:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "20:15",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Raja Park",
      "to": "Campus",
      "time": "21:00",
      "days": [
        0,
        6
      ]
    },
    {
      "from": "Ajmeri Gate",
      "to": "Campus",
      "time": "21:00",
      "days": [
        0,
        6
      ]
    }
  ]
};

// Saved schedules may still carry the old campus place name; always
// display the generic label.
export const displayPlaceName = (value) => String(value ?? "").replace(/\bLNMIIT\b/gi, "Campus");

const isValidTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export function isValidBusSchedule(data) {
  if (!data || typeof data !== "object") return false;
  return ["weekday", "weekend"].every((period) =>
    Array.isArray(data[period])
    && data[period].length > 0
    && data[period].every((entry) =>
      typeof entry?.from === "string" && entry.from.trim()
      && typeof entry?.to === "string" && entry.to.trim()
      && isValidTime(entry.time)
      && Array.isArray(entry.days) && entry.days.length > 0
      && entry.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    ),
  );
}

export function formatBusTime(time) {
  const [hour, minute] = time.split(":").map(Number);
  if (hour === 12 && minute === 0) return "12:00 noon";
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

export function busDaysLabel(days) {
  const key = [...days].sort((a, b) => a - b).join(",");
  if (key === "1,2,3,4,5") return "Monday to Friday";
  if (key === "0,6") return "Saturday, Sunday & holidays";
  if (days.length === 1) return days[0] === 5 ? "Fridays" : BUS_DAY_NAMES[days[0]];
  return days.map((day) => BUS_DAY_NAMES[day]).join(", ");
}

// Fills the (empty) source tables in bus-timings.html. scripts/service-tables.js
// then builds the route view and next-bus cards from these tables.
export function renderBusTables(weekdayTable, weekendTable, data) {
  if (!isValidBusSchedule(data)) throw new Error("The saved bus schedule has an invalid format.");
  const fill = (table, entries, withDays) => {
    if (!table) return;
    const rows = document.createDocumentFragment();
    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const cells = [displayPlaceName(entry.from), displayPlaceName(entry.to), formatBusTime(entry.time)];
      if (withDays) cells.push(busDaysLabel(entry.days));
      cells.forEach((text) => {
        const cell = document.createElement("td");
        cell.textContent = text;
        row.append(cell);
      });
      rows.append(row);
    });
    table.tBodies[0].replaceChildren(rows);
  };
  fill(weekdayTable, data.weekday, true);
  fill(weekendTable, data.weekend, false);
}

// Admin editor format: one departure per line, e.g.
//   06:00 Campus > Raja Park
//   07:00 Campus > Ajmeri Gate (Mon)
// Weekday lines default to Mon-Fri, weekend lines to Sat-Sun.
const DAY_ALIASES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

export function busScheduleToText(entries) {
  return entries.map((entry) => {
    const standard = [1, 2, 3, 4, 5].join() === [...entry.days].sort().join()
      || [0, 6].join() === [...entry.days].sort().join();
    const suffix = standard ? "" : ` (${entry.days.map((day) => BUS_DAY_NAMES[day].slice(0, 3)).join(",")})`;
    return `${entry.time} ${displayPlaceName(entry.from)} > ${displayPlaceName(entry.to)}${suffix}`;
  }).join("\n");
}

export function parseBusScheduleText(text, defaultDays) {
  const entries = [];
  text.split("\n").map((line) => line.trim()).filter(Boolean).forEach((line) => {
    const match = line.match(/^(\d{1,2}:\d{2})\s+(.+?)\s*>\s*(.+?)(?:\s*\(([^)]+)\))?$/);
    if (!match) throw new Error(`Could not read line: "${line}". Use "06:00 Campus > Raja Park".`);
    const [, time, from, to, dayList] = match;
    const normalizedTime = time.padStart(5, "0");
    if (!isValidTime(normalizedTime)) throw new Error(`Invalid time in line: "${line}".`);
    let days = defaultDays;
    if (dayList) {
      days = dayList.split(",").map((part) => DAY_ALIASES[part.trim().slice(0, 3).toLowerCase()]);
      if (days.some((day) => day === undefined)) throw new Error(`Invalid days in line: "${line}". Use e.g. (Mon) or (Mon,Wed,Fri).`);
    }
    entries.push({ from: displayPlaceName(from.trim()), to: displayPlaceName(to.trim()), time: normalizedTime, days });
  });
  if (!entries.length) throw new Error("Add at least one departure.");
  return entries;
}
