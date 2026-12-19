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

// Built-in fallback menu. The live menu is edited in Admin and stored
// in Supabase site_settings (mess_menu_data); this copy is only used
// until that loads, or if it is unavailable. It used to be hardcoded
// as a table in mess-menu.html.
export const DEFAULT_MESS_MENU = {
  meals: [
    {
      "name": "Breakfast",
      "shared": "Bread (brown/white), butter (normal/peanut)* (L), jam (L), tea/coffee/milk (hot/cold), Bournvita, sugar, fruit (one piece), cornflakes/oats",
      "dailyItems": [
        "Sprouts, omelet (L) / idly sambhar, coconut chutney",
        "Boiled chana chat, aloo paratha, curd, garlic chutney, ketchup",
        "Sprouts, boiled eggs (L) / sambhar vada, coconut chutney",
        "Boiled moong chat, boiled eggs (L) / bedami puri, aloo sabji",
        "Sprouts, omelet (L) / namkeen poha, jalebi",
        "Sprouts, omelet (L) / dosa sambhar, coconut chutney",
        "Sprouts, omelet (L) / samosa (L), jalebi, green chutney, imli chutney"
      ]
    },
    {
      "name": "Lunch",
      "shared": "Salad (any two of cucumber, onion, tomato, beetroot, radish, carrot), plain & butter roti, missi roti",
      "dailyItems": [
        "Matar paneer, dal arhar, boondi raita (L), veg pulao, lemon pickle, fryums (L)",
        "Gajar sangri matar, dal makhani, veg Manchow soup (L), pudina rice, mixed pickle, chikki (L), papad (L)",
        "Lauki tamatar, rajma, palak boondi raita (L), plain rice, mixed pickle, besan burfi (L), fryums (L)",
        "Aloo bhujia, kadhi pakora, jeera rice, lemon pickle, papad (L)",
        "Dry chhole masala, dal fry, Schezwan rice, mixed pickle, angoori petha (L), fryums (L)",
        "Bati, mix dal, mirch ka salan, chhach (L), veg biryani, lemon pickle, papad (L)",
        "Panjabi chhole, masala mirch, lassi (L), lemon rice, bhature, mixed pickle, papad (L)"
      ]
    },
    {
      "name": "Snacks",
      "shared": "Tea, coffee",
      "dailyItems": [
        "Dahi puri with aloo (6 pcs), green chutney, imli chutney",
        "Dabeli, green chutney, ketchup",
        "Veg Maggi",
        "Aloo tikki (2 pcs), green chutney, imli chutney, chopped onion",
        "Moong dal chila (2 pcs), green chutney, ketchup",
        "Namkeen sewaiyan, ketchup",
        "Chana chaat"
      ]
    },
    {
      "name": "Dinner",
      "shared": "Salad (any one of cucumber, tomato, beetroot, radish, carrot, onion), plain & butter roti, roasted papad (L)",
      "dailyItems": [
        "Gobhi aloo matar sabji, dal urad tadka, aloo pyaz pulao, palak puri, lemon pickle, sama rice kheer (L)",
        "Veg kofta, masoor daal, tawa pulao, mixed pickle, imarti (L)",
        "Palak paneer, dal arhar, jeera rice, lemon pickle, gulab jamun (L)",
        "Methi matar masala, dal makhani, makke ki roti, pudina rice, mixed pickle, gud, tomato soup (L)",
        "Fried aloo pyaaz, dal fry, plain rice, mixed pickle, moong dal halwa (L)",
        "Kadhai paneer, dal urad fry, jeera rice, lemon pickle, peda (L)",
        "Bathua ki kadhi, mooli bhujia, dum biryani, lemon pickle, rasgulla (L)"
      ]
    }
  ],
  timings: DEFAULT_MESS_TIMINGS,
};
