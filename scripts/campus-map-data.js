// Centralised campus landmark data (schematic, not to scale).
window.CAMPUS_MAP = {
  viewBox: [0,0,1000,700],
  categories: [
    {id:"all",label:"All"},{id:"academic",label:"Academic"},{id:"hostel",label:"Hostels"},
    {id:"food",label:"Food"},{id:"sports",label:"Sports"},{id:"admin",label:"Admin & Gates"}
  ],
  roads: [
    "M60,640 C300,600 420,520 500,430 C580,340 700,300 940,280",
    "M500,430 C480,320 500,200 560,70",
    "M180,620 C260,470 340,360 500,430 C660,500 800,470 930,430",
    "M250,180 C420,240 650,220 880,150"
  ],
  landmarks: [
    {id:"main-gate",name:"Main Gate",cat:"admin",x:70,y:610,w:90,h:44,icon:"⛩",desc:"Main entry, security check and bus pickup point."},
    {id:"admin",name:"Admin Block",cat:"admin",x:210,y:520,w:130,h:70,icon:"🏛",desc:"Administration, accounts and registrar offices."},
    {id:"academic",name:"Academic Block",cat:"academic",x:430,y:300,w:180,h:110,icon:"🎓",desc:"Lecture halls, labs and faculty cabins."},
    {id:"library",name:"Central Library",cat:"academic",x:650,y:300,w:140,h:90,icon:"📚",desc:"Reading rooms, issue counter and digital library."},
    {id:"lecture",name:"Lecture Halls",cat:"academic",x:430,y:150,w:170,h:90,icon:"✏️",desc:"Large lecture theatres and tutorial rooms."},
    {id:"mess",name:"Mess",cat:"food",x:700,y:460,w:150,h:80,icon:"🍽",desc:"Student mess — check Mess page for today's menu."},
    {id:"canteen",name:"Canteen",cat:"food",x:330,y:450,w:130,h:70,icon:"☕",desc:"Snacks, tea and late-evening food."},
    {id:"bh1",name:"Boys Hostel 1",cat:"hostel",x:120,y:330,w:130,h:80,icon:"🛏",desc:"Boys hostel block with laundry point nearby."},
    {id:"bh2",name:"Boys Hostel 2",cat:"hostel",x:120,y:190,w:130,h:80,icon:"🛏",desc:"Boys hostel block."},
    {id:"gh",name:"Girls Hostel",cat:"hostel",x:760,y:120,w:140,h:85,icon:"🛏",desc:"Girls hostel block."},
    {id:"sac",name:"Activity Centre",cat:"sports",x:650,y:560,w:170,h:75,icon:"🎭",desc:"Clubs, events and indoor activities."},
    {id:"ground",name:"Sports Ground",cat:"sports",x:300,y:60,w:220,h:90,icon:"🏏",desc:"Cricket, football and athletics ground."},
    {id:"parking",name:"Parking",cat:"admin",x:840,y:560,w:110,h:65,icon:"🅿",desc:"Visitor and student vehicle parking."},
    {id:"faculty",name:"Faculty Homes",cat:"hostel",x:840,y:330,w:120,h:80,icon:"🏠",desc:"Faculty residential area."}
  ]
};
