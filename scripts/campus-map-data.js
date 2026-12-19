// Centralised campus landmark data (schematic, not to scale).
window.CAMPUS_MAP = {
  viewBox: [0,0,1000,700],
  categories: [
    {id:"all",label:"All"},{id:"academic",label:"Academic"},{id:"hostel",label:"Hostels"},
    {id:"food",label:"Food"},{id:"sports",label:"Sports"},{id:"admin",label:"Admin & Gates"}
  ],
  greens: [
    {x:500,y:350,rx:470,ry:320,label:""},
    {x:180,y:120,rx:150,ry:70,label:"North lawn"},
    {x:820,y:620,rx:150,ry:60,label:"South lawn"},
    {x:520,y:640,rx:180,ry:45,label:"Central green"}
  ],
  roads: [
    "M40,660 C280,620 420,540 500,440 C580,340 720,300 960,270",
    "M500,440 C485,330 505,200 565,40",
    "M150,650 C240,500 340,390 500,440 C650,490 810,470 950,430",
    "M220,170 C420,235 660,215 900,140",
    "M70,610 L300,560 L500,440 L760,470 L940,560"
  ],
  landmarks: [
    {id:"main-gate",name:"Main Gate",cat:"admin",x:55,y:600,w:100,h:50,icon:"⛩",desc:"Main entry, security check and bus pickup point.",shape:"55,625 90,600 125,600 155,625 125,650 90,650"},
    {id:"admin",name:"Admin Block",cat:"admin",x:205,y:510,w:150,h:80,icon:"🏛",desc:"Administration, accounts and registrar offices.",shape:"205,590 205,530 245,510 315,510 355,530 355,590 315,590 315,555 245,555 245,590"},
    {id:"academic",name:"Academic Block",cat:"academic",x:420,y:285,w:200,h:125,icon:"🎓",desc:"Lecture halls, labs and faculty cabins.",shape:"420,410 420,285 490,285 490,330 550,330 550,285 620,285 620,410 550,410 550,365 490,365 490,410"},
    {id:"library",name:"Central Library",cat:"academic",x:645,y:290,w:150,h:100,icon:"📚",desc:"Reading rooms, issue counter and digital library.",shape:"645,390 645,310 700,290 795,310 795,390 720,390 720,350 645,390"},
    {id:"lecture",name:"Lecture Halls",cat:"academic",x:420,y:140,w:185,h:95,icon:"✏️",desc:"Large lecture theatres and tutorial rooms.",shape:"420,235 445,140 580,140 605,235 545,235 530,185 495,185 480,235"},
    {id:"labs",name:"Labs Block",cat:"academic",x:625,y:150,w:150,h:85,icon:"🔬",desc:"Computer, electronics and physics laboratories.",shape:"625,235 625,150 775,150 775,235 730,235 730,190 670,190 670,235"},
    {id:"mess",name:"Mess",cat:"food",x:695,y:450,w:165,h:90,icon:"🍽",desc:"Student mess — check Mess page for today's menu.",shape:"695,540 695,470 750,450 860,470 860,540 800,540 800,505 750,505 750,540"},
    {id:"canteen",name:"Canteen",cat:"food",x:320,y:445,w:140,h:75,icon:"☕",desc:"Snacks, tea and late-evening food.",shape:"320,520 335,445 445,445 460,520 405,520 390,485 375,520"},
    {id:"bh1",name:"Boys Hostel 1",cat:"hostel",x:105,y:325,w:145,h:90,icon:"🛏",desc:"Boys hostel block with laundry point nearby.",shape:"105,415 105,325 250,325 250,415 210,415 210,360 145,360 145,415"},
    {id:"bh2",name:"Boys Hostel 2",cat:"hostel",x:105,y:185,w:145,h:90,icon:"🛏",desc:"Boys hostel block.",shape:"105,275 105,185 250,185 250,275 210,275 210,220 145,220 145,275"},
    {id:"bh3",name:"Boys Hostel 3",cat:"hostel",x:270,y:185,w:130,h:85,icon:"🛏",desc:"Boys hostel block.",shape:"270,270 285,185 385,185 400,270 350,270 335,225 320,270"},
    {id:"gh",name:"Girls Hostel",cat:"hostel",x:795,y:105,w:150,h:95,icon:"🛏",desc:"Girls hostel block.",shape:"795,200 795,105 945,105 945,200 900,200 900,145 840,145 840,200"},
    {id:"sac",name:"Activity Centre",cat:"sports",x:640,y:555,w:185,h:85,icon:"🎭",desc:"Clubs, events and indoor activities.",shape:"640,640 670,555 795,555 825,640 760,640 745,600 720,640"},
    {id:"ground",name:"Sports Ground",cat:"sports",x:285,y:45,w:240,h:100,icon:"🏏",desc:"Cricket, football and athletics ground.",shape:"285,95 330,45 475,45 525,95 475,145 330,145",pitch:true},
    {id:"courts",name:"Courts",cat:"sports",x:95,y:445,w:150,h:80,icon:"🏀",desc:"Basketball, volleyball and tennis courts.",shape:"95,525 95,445 245,445 245,525"},
    {id:"parking",name:"Parking",cat:"admin",x:845,y:545,w:120,h:75,icon:"🅿",desc:"Visitor and student vehicle parking.",shape:"845,620 845,545 965,545 965,620"},
    {id:"faculty",name:"Faculty Homes",cat:"hostel",x:830,y:320,w:135,h:90,icon:"🏠",desc:"Faculty residential area.",shape:"830,410 850,320 945,320 965,410 915,410 900,365 885,410"},
    {id:"medical",name:"Medical Centre",cat:"admin",x:375,y:535,w:130,h:70,icon:"🏥",desc:"Campus medical centre and pharmacy.",shape:"375,605 375,535 505,535 505,605 460,605 460,570 420,570 420,605"}
  ]
};
