// Built-in fallback data, ported verbatim from legacy
// scripts/mess-menu-data.js and scripts/bus-data.js. The live menu /
// schedule is edited in Admin and stored in Supabase site_settings
// (mess_menu_data / bus_schedule_data); these copies only paint until
// that loads, or if it is unavailable — same as legacy.
import type { BusSchedule, MessMenu } from "./schemas";

export const MESS_MEAL_NAMES = ["Breakfast", "Lunch", "Snacks", "Dinner"] as const;
export const MESS_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const DEFAULT_MESS_MENU: MessMenu = {
  meals: [
    {
      name: "Breakfast",
      shared:
        "Bread (brown/white), butter (normal/peanut)* (L), jam (L), tea/coffee/milk (hot/cold), Bournvita, sugar, fruit (one piece), cornflakes/oats",
      dailyItems: [
        "Sprouts, omelet (L) / idly sambhar, coconut chutney",
        "Boiled chana chat, aloo paratha, curd, garlic chutney, ketchup",
        "Sprouts, boiled eggs (L) / sambhar vada, coconut chutney",
        "Boiled moong chat, boiled eggs (L) / bedami puri, aloo sabji",
        "Sprouts, omelet (L) / namkeen poha, jalebi",
        "Sprouts, omelet (L) / dosa sambhar, coconut chutney",
        "Sprouts, omelet (L) / samosa (L), jalebi, green chutney, imli chutney",
      ],
    },
    {
      name: "Lunch",
      shared:
        "Salad (any two of cucumber, onion, tomato, beetroot, radish, carrot), plain & butter roti, missi roti",
      dailyItems: [
        "Matar paneer, dal arhar, boondi raita (L), veg pulao, lemon pickle, fryums (L)",
        "Gajar sangri matar, dal makhani, veg Manchow soup (L), pudina rice, mixed pickle, chikki (L), papad (L)",
        "Lauki tamatar, rajma, palak boondi raita (L), plain rice, mixed pickle, besan burfi (L), fryums (L)",
        "Aloo bhujia, kadhi pakora, jeera rice, lemon pickle, papad (L)",
        "Dry chhole masala, dal fry, Schezwan rice, mixed pickle, angoori petha (L), fryums (L)",
        "Bati, mix dal, mirch ka salan, chhach (L), veg biryani, lemon pickle, papad (L)",
        "Panjabi chhole, masala mirch, lassi (L), lemon rice, bhature, mixed pickle, papad (L)",
      ],
    },
    {
      name: "Snacks",
      shared: "Tea, coffee",
      dailyItems: [
        "Dahi puri with aloo (6 pcs), green chutney, imli chutney",
        "Dabeli, green chutney, ketchup",
        "Veg Maggi",
        "Aloo tikki (2 pcs), green chutney, imli chutney, chopped onion",
        "Moong dal chila (2 pcs), green chutney, ketchup",
        "Namkeen sewaiyan, ketchup",
        "Chana chaat",
      ],
    },
    {
      name: "Dinner",
      shared:
        "Salad (any one of cucumber, tomato, beetroot, radish, carrot, onion), plain & butter roti, roasted papad (L)",
      dailyItems: [
        "Gobhi aloo matar sabji, dal urad tadka, aloo pyaz pulao, palak puri, lemon pickle, sama rice kheer (L)",
        "Veg kofta, masoor daal, tawa pulao, mixed pickle, imarti (L)",
        "Palak paneer, dal arhar, jeera rice, lemon pickle, gulab jamun (L)",
        "Methi matar masala, dal makhani, makke ki roti, pudina rice, mixed pickle, gud, tomato soup (L)",
        "Fried aloo pyaaz, dal fry, plain rice, mixed pickle, moong dal halwa (L)",
        "Kadhai paneer, dal urad fry, jeera rice, lemon pickle, peda (L)",
        "Bathua ki kadhi, mooli bhujia, dum biryani, lemon pickle, rasgulla (L)",
      ],
    },
  ],
  timings: {
    weekday: [
      {
        name: "Breakfast",
        start: "07:30",
        end: "09:00",
      },
      {
        name: "Lunch",
        start: "12:00",
        end: "14:00",
      },
      {
        name: "Snacks",
        start: "17:00",
        end: "18:00",
      },
      {
        name: "Dinner",
        start: "19:30",
        end: "21:30",
      },
    ],
    weekend: [
      {
        name: "Breakfast",
        start: "08:00",
        end: "10:00",
      },
      {
        name: "Lunch",
        start: "12:30",
        end: "14:30",
      },
      {
        name: "Snacks",
        start: "17:30",
        end: "18:30",
      },
      {
        name: "Dinner",
        start: "20:00",
        end: "22:00",
      },
    ],
  },
};

export const DEFAULT_MESS_TIMINGS = DEFAULT_MESS_MENU.timings;

export const BUS_DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const DEFAULT_BUS_SCHEDULE: BusSchedule = {
  weekday: [
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "06:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "07:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "07:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "08:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "07:00",
      days: [1],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "08:00",
      days: [1],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "10:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "11:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "14:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "16:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "16:30",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "18:05",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "18:45",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "17:30",
      days: [5],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "19:30",
      days: [5],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "20:15",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "21:00",
      days: [1, 2, 3, 4, 5],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "21:00",
      days: [1, 2, 3, 4, 5],
    },
  ],
  weekend: [
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "07:00",
      days: [0, 6],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "08:00",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "10:00",
      days: [0, 6],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "12:00",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "13:00",
      days: [0, 6],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "15:00",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "16:00",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "16:30",
      days: [0, 6],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "17:15",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Raja Park",
      time: "17:00",
      days: [0, 6],
    },
    {
      from: "LNMIIT",
      to: "Ajmeri Gate",
      time: "18:00",
      days: [0, 6],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "20:15",
      days: [0, 6],
    },
    {
      from: "Raja Park",
      to: "LNMIIT",
      time: "21:00",
      days: [0, 6],
    },
    {
      from: "Ajmeri Gate",
      to: "LNMIIT",
      time: "21:00",
      days: [0, 6],
    },
  ],
};
