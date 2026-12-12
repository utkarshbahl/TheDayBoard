export const MESS_MEAL_NAMES = ["Breakfast", "Lunch", "Snacks", "Dinner"];
export const MESS_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const DEFAULT_MESS_TIMINGS = {
  weekday: [
    { name: "Breakfast", start: "07:30", end: "09:00" },
    { name: "Lunch", start: "12:00", end: "14:00" },
    { name: "Snacks", start: "17:00", end: "18:00" },
    { name: "Dinner", start: "19:30", end: "21:30" },
  ],
  weekend: [
    { name: "Breakfast", start: "08:00", end: "10:00" },
    { name: "Lunch", start: "12:30", end: "14:30" },
    { name: "Snacks", start: "17:30", end: "18:30" },
    { name: "Dinner", start: "20:00", end: "22:00" },
  ],
};

const isValidTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export function isValidMessMenuData(data) {
  if (!data || !Array.isArray(data.meals) || data.meals.length !== MESS_MEAL_NAMES.length) return false;
  if (!data.meals.every((meal, index) =>
    meal?.name === MESS_MEAL_NAMES[index]
    && typeof meal.shared === "string"
    && Array.isArray(meal.dailyItems)
    && meal.dailyItems.length === MESS_DAYS.length
    && meal.dailyItems.every((item) => typeof item === "string"),
  )) return false;
  return ["weekday", "weekend"].every((period) =>
    Array.isArray(data.timings?.[period])
    && data.timings[period].length === MESS_MEAL_NAMES.length
    && data.timings[period].every((timing, index) =>
      timing?.name === MESS_MEAL_NAMES[index]
      && isValidTime(timing.start)
      && isValidTime(timing.end)
      && timing.start < timing.end,
    ),
  );
}

export function createMessMenuDataFromTable(table) {
  const rows = [...(table?.tBodies[0]?.rows ?? [])];
  if (!rows.length || rows.length % 2 !== 0) throw new Error("The current mess menu table is incomplete.");
  const meals = [];
  for (let index = 0; index < rows.length; index += 2) {
    const sharedRow = rows[index];
    const dailyRow = rows[index + 1];
    meals.push({
      name: sharedRow.cells[0]?.textContent.trim() ?? "",
      shared: sharedRow.cells[1]?.textContent.trim() ?? "",
      dailyItems: [...dailyRow.cells].slice(1).map((cell) => cell.textContent.trim()),
    });
  }
  const data = { meals, timings: JSON.parse(JSON.stringify(DEFAULT_MESS_TIMINGS)) };
  if (!isValidMessMenuData(data)) throw new Error("The current mess menu table has an unexpected format.");
  return data;
}

export function renderMessMenuTable(table, data) {
  if (!table || !isValidMessMenuData(data)) throw new Error("The saved mess menu has an invalid format.");
  const rows = document.createDocumentFragment();
  data.meals.forEach((meal) => {
    const sharedRow = document.createElement("tr");
    const mealName = document.createElement("th");
    mealName.textContent = meal.name;
    const shared = document.createElement("td");
    shared.className = "shared";
    shared.colSpan = MESS_DAYS.length;
    shared.textContent = meal.shared;
    sharedRow.append(mealName, shared);
    rows.append(sharedRow);

    const dailyRow = document.createElement("tr");
    dailyRow.append(document.createElement("th"));
    meal.dailyItems.forEach((item) => {
      const cell = document.createElement("td");
      cell.textContent = item;
      dailyRow.append(cell);
    });
    rows.append(dailyRow);
  });
  table.tBodies[0].replaceChildren(rows);
  table.dataset.mealTimes = JSON.stringify(data.timings);
}
