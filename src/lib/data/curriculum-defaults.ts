// Built-in curriculum defaults, ported verbatim from legacy
// scripts/curriculum-data.js (same compact code|course|credits rows).
// Admin-saved site_settings curriculum_data replaces this at runtime
// (see academics.ts); missing/invalid saved data falls back here.
export interface CurriculumCourse {
  code: string;
  course: string;
  credits: string;
}
export interface CurriculumSemester {
  courses: CurriculumCourse[];
  total: string;
  note?: string;
}
export interface CurriculumBranch {
  name: string;
  semesters: CurriculumSemester[];
}
export type Curriculum = Record<string, CurriculumBranch>;

export const CURRICULUM_ORDER = ["CSE", "CCE", "ECE", "AI", "AI-DS", "MME", "DUAL CSE", "DUAL ECE"] as const;
export type BranchKey = (typeof CURRICULUM_ORDER)[number];

interface RawSemester {
  total: string;
  note?: string;
  courses: string[];
}
const RAW: Record<string, { name: string; semesters: RawSemester[] }> = {
  CSE: {
    name: "Computer Science & Engineering",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "CS123|Digital Systems|4",
          "CS124|Discrete Mathematics|3",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "EC211|Signals and Systems|3",
          "CS211|Computer Organization and Architecture|4",
          "CS213|Database Management Systems|4",
          "CS214|Object Oriented Programming|4",
          "CS215|Design and Analysis of Algorithms|4",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "HS221|Constitutional Studies|1",
          "HS222|Principles of Management|3",
          "CS221|Web Programming|1",
          "CS222|Theory of Computation|3",
          "CS223|Operating Systems|4",
          "CS224|Computer Networks|4",
          "CS225|Data Science|3",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "CS311|Software Engineering|3",
          "CS312|Artificial Intelligence|4",
          "CS313|Computer System Security|4",
          "CS314|Software Development Lab|1",
          "—|Program Elective 2|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "LN322|Seminar and Presentation Skills|1",
          "MT321|Numerical Analysis and Scientific Computing|4",
          "—|Program Elective 3|3",
          "—|Program Elective 4|3",
          "—|Open Elective 1|3",
        ],
      },
      {
        total: "16 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Program Elective 5|3",
          "—|Program Elective 6|3",
          "—|Open Elective 2|3",
          "—|Open Elective 3|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  CCE: {
    name: "Communication & Computer Engineering",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "CS123|Digital Systems|4",
          "CS124|Discrete Mathematics|3",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "CS215|Design and Analysis of Algorithms|4",
          "EC212|Signals and Systems|4",
          "CS212|Computer Organization and Architecture|3",
          "CS213|Database Management Systems|4",
          "CS214|Object Oriented Programming|4",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "HS221|Constitutional Studies|1",
          "CS221|Web Programming|1",
          "CS223|Operating Systems|4",
          "CC221|Computer Communication Networks|4",
          "EC221|Analog and Digital Communication|3",
          "EC221L|Analog and Digital Communication Lab|1.5",
          "CC222|Embedded Systems and IoT|4.5",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "EC311|Wireless Communication|3",
          "EC311L|Wireless Communication Lab|1.5",
          "CS311|Software Engineering|3",
          "EC313|Digital Signal Processing|3",
          "EC313L|Digital Signal Processing Lab|1.5",
          "CS314|Software Development Lab|1",
          "—|Program Elective 2|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "LN322|Seminar and Presentation Skills|1",
          "EC|Information Theory and Coding|3",
          "EC|Control System Engineering|3",
          "CC321|Introduction to AI and ML|4",
          "—|Program Elective 3|3",
        ],
      },
      {
        total: "16 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Program Elective 4|3",
          "—|Program Elective 5|3",
          "—|Open Elective 1|3",
          "—|Open Elective 2|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  ECE: {
    name: "Electronics & Communication Engineering",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22.5 credits",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "EC121|Semiconductor Devices and Circuits|3",
          "EC122|Analog Electronics|3",
          "EC122L|Analog Electronics Lab|1.5",
        ],
      },
      {
        total: "23.5 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "EC211|Signals and Systems|3",
          "EC211L|Signals and Systems Lab|1.5",
          "EC213|Digital Circuit and Systems|3",
          "EC213L|Digital Circuit and Systems Lab|1.5",
          "EC214|Engineering Electromagnetics|3",
          "EC215|Microprocessor and Microcontroller|3",
          "EC215L|Microprocessor and Microcontroller Lab|1.5",
          "EC216|Network Analysis and Synthesis|3",
        ],
      },
      {
        total: "20 credits",
        courses: [
          "HS221|Constitutional Studies|1",
          "EC221|Analog and Digital Communication|3",
          "EC221L|Analog and Digital Communication Lab|1.5",
          "EC222|Fundamentals of VLSI|3",
          "EC222L|VLSI Lab|1.5",
          "EC223|Microwave Engineering|3",
          "EC223L|Microwave Engineering Lab|1.5",
          "EC224L|Design and Project Lab|1.5",
          "CC321|Introduction to AI and ML|4",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "EC311|Wireless Communication|3",
          "EC311L|Wireless Communication Lab|1.5",
          "EC312|Control System Engineering|4",
          "EC313|Digital Signal Processing|3",
          "EC313L|Digital Signal Processing Lab|1.5",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "24 credits",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "LN322|Seminar and Presentation Skills|1",
          "EC321|5G Wireless Systems and Beyond|3",
          "CC221|Computer Communication Networks|4",
          "—|Program Elective 2|3",
          "—|Program Elective 3|3",
          "—|Open Elective 1|3",
        ],
      },
      {
        total: "16 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Program Elective 4|3",
          "—|Program Elective 5|3",
          "—|Open Elective 2|3",
          "—|Open Elective 3|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  AI: {
    name: "Artificial Intelligence",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "AI|Computer System Design|3",
          "AI|Discrete Mathematics|3",
          "AI|Introduction to Scripting Language|1",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "AI|Introduction to AI and Data Science|3",
          "AI|Optimization and Numerical Methods|4",
          "AI|Database Management Systems|4",
          "AI|Object Oriented Programming|4",
          "AI|Design and Analysis of Algorithms|4",
        ],
      },
      {
        total: "19 credits",
        courses: [
          "LN221|Constitutional Studies|1",
          "AI|Introduction to Statistical Machine Learning|4",
          "AI|Computational Thinking and Neuroscience|3",
          "AI|Big Data Systems|4",
          "AI|Data Wrangling and Visualization|1",
          "AI|Data Mining|3",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "AI|Deep Learning|4",
          "AI|Artificial Intelligence|4",
          "AI|Time Series Analysis and Forecasting|4",
          "—|Program Elective 2|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "HS|Disaster Management|2",
          "AI|Natural Language Processing|3",
          "AI|Computer Vision|3",
          "AI|Soft Computing|3",
          "—|Program Elective 3|4",
        ],
      },
      {
        total: "19 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Program Elective 4|3",
          "—|Program Elective 5|3",
          "—|Program Elective 6|3",
          "—|Open Elective 1|3",
          "—|Open Elective 2|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  "AI-DS": {
    name: "Artificial Intelligence & Data Science",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "21 credits",
        note: "The source curriculum also lists an exit option: UG Certificate after 40 credits and a summer internship.",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "AI|Introduction to AI and Data Science|4",
          "AI|Discrete Mathematics|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "AI|Database Management Systems|3",
          "AI|Object Oriented Programming|3",
          "AI|Design and Analysis of Algorithms|4",
          "AI|Computer System Design|4",
          "AI|Optimization and Numerical Methods|3",
          "AI|Project Lab|1",
        ],
      },
      {
        total: "21 credits",
        note: "The source curriculum also lists an exit option: UG Diploma after 80 credits and a summer internship.",
        courses: [
          "LN221|Constitutional Studies|1",
          "AI|Introduction to Statistical Machine Learning|4",
          "AI|Computer Networks|4",
          "AI|Information Coding and Theory|3",
          "AI|Computational Theory and Language Processing|3",
          "AI|Game Theory|3",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "AI|Deep Learning|4",
          "AI|Artificial Intelligence|4",
          "AI|Internet of Things|4",
          "—|Program Elective 2|3",
        ],
      },
      {
        total: "22 credits",
        note: "The source curriculum also lists an exit option: B.Sc. degree after 120 credits.",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "HS|Disaster Management|2",
          "AI|Ethics and Responsible AI|3",
          "AI|Large Language Models|4",
          "AI|Reinforcement Learning|3",
          "—|Program Elective 3|3",
        ],
      },
      {
        total: "19 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Program Elective 4|3",
          "—|Program Elective 5|3",
          "—|Program Elective 6|3",
          "—|Open Elective 1|3",
          "—|Open Elective 2|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  MME: {
    name: "Mechanical Engineering",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Lab|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "ME122|Introduction to Mechanical Engineering|1",
          "ME123|Engineering Drawing and Graphics|1.5",
          "ME124|Workshop Practices|1.5",
          "ME125|Engineering Physical Metallurgy|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "ME211|Mechanics of Solids|4",
          "ME212|Rigid Body Dynamics|2",
          "ME213|Engineering Thermodynamics|4",
          "ME214|Welding and Casting|4",
          "ME215|Electrical Technology|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "HS221|Constitutional Studies|1",
          "ME221|Design of Machine Elements|3",
          "ME222|Fluid Mechanics and Machinery|5",
          "ME223|Machining and Metal Forming|4",
          "ME224|Mechanisms and Machines|3",
          "ME225|Introduction to Computational Methods|1",
          "ME226|Industrial Measurements|4",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "ME311|Heat Transfer|4",
          "ME312|Design of Transmission Elements|4",
          "ME313|Digital Manufacturing|4",
          "ME314|Robotics and Control|3",
          "ME315|Mechatronics & IoT|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "LN321|B.Tech. Project (BTP)|4",
          "HS321|Introduction to Economics|3",
          "LN322|Seminar and Presentation Skills|1",
          "ME321|IC Engines|4",
          "ME322|Finite Element Methods|3",
          "ME323|Industrial Engineering and Management|3",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "19 credits",
        courses: [
          "LN411|B.Tech. Project (BTP)|4",
          "—|Open Elective 1|3",
          "—|Program Elective 2|3",
          "—|Program Elective 3|3",
          "—|Program Elective 4|3",
          "—|Open Elective 2|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one of the listed completion options.",
        courses: [
          "LN421|Industrial SLI Project|12",
          "LN422|Thesis Project|12",
          "—|Four elective courses|12",
          "LN423|Project + two elective courses|12",
          "LN424|Internship + two elective courses|12",
        ],
      },
    ],
  },
  "DUAL CSE": {
    name: "Dual CSE",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22 credits",
        note: "The source curriculum lists an exit option: UG Certificate after 40 credits from the first two semesters, plus 6 summer credits.",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "CS123|Digital Systems|4",
          "CS124|Discrete Mathematics|3",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "EC211|Signals and Systems|3",
          "CS211|Computer Organization and Architecture|4",
          "CS213|Database Management Systems|4",
          "CS214|Object Oriented Programming|4",
          "CS215|Design and Analysis of Algorithms|4",
        ],
      },
      {
        total: "22 credits",
        note: "The source curriculum lists an exit option: UG Diploma after 80 credits from the first four semesters, plus 6 summer credits.",
        courses: [
          "HS221|Constitutional Studies|1",
          "HS222|Principles of Management|3",
          "CS221|Web Programming|1",
          "CS222|Theory of Computation|3",
          "CS223|Operating Systems|4",
          "CS224|Computer Networks|4",
          "CS225|Data Science|3",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "22 credits",
        courses: [
          "LN311/LN312|Summer Internship/Project|4",
          "HS311|Psychology, Technology & Society|3",
          "CS311|Software Engineering|3",
          "CS312|Artificial Intelligence|4",
          "CS313|Computer System Security|4",
          "CS314|Software Development Lab|1",
          "—|Program Elective 2|3",
        ],
      },
      {
        total: "16 credits",
        note: "The source curriculum lists an exit option: B.Sc. after 120 credits from the first six semesters, plus 6 summer credits.",
        courses: [
          "HS321|Introduction to Economics|3",
          "MT321|Numerical Analysis and Scientific Computing|4",
          "—|Program Elective 3|3",
          "—|Program Elective 4|3",
          "—|Open Elective 1|3",
        ],
      },
      {
        total: "20 credits",
        courses: [
          "LN412|Thesis Project|4",
          "CS511|Advanced Data Structures|4",
          "—|Program Elective 5|3",
          "—|Program Elective 6|3",
          "—|Open Elective 2|3",
          "—|Open Elective 3|3",
        ],
      },
      {
        total: "18 credits",
        courses: [
          "LN425|Thesis Project|4",
          "LN322|Seminar and Presentation Skills|1",
          "CS521|Advanced Algorithms|4",
          "—|Program Elective 7|3",
          "—|Program Elective 8|3",
          "—|Open Elective 4|3",
        ],
      },
      {
        total: "21 credits",
        courses: [
          "LN511|Thesis Project|12",
          "—|Program Elective 9|3",
          "—|Program Elective 10|3",
          "—|Open Elective 5|3",
        ],
      },
      {
        total: "12 credits",
        note: "Choose one option: Thesis (LN521) or Internship (LN522).",
        courses: ["LN521|Thesis|12", "LN522|Internship|12"],
      },
    ],
  },
  "DUAL ECE": {
    name: "Dual ECE",
    semesters: [
      {
        total: "22 credits",
        note: "Includes a three-week mandatory induction program.",
        courses: [
          "PH111|Classical Physics|4",
          "MT111|Calculus and Ordinary Differential Equations|4",
          "EC111|Basic Electronics|4",
          "EC111L|Basic Electronics Lab|1.5",
          "CS111|Programming for Problem Solving|4.5",
          "HS111|Technical Communication in English|3",
          "HS112|Indian Knowledge System|1",
        ],
      },
      {
        total: "22.5 credits",
        note: "The source curriculum lists an exit option: UG Certificate after 40 credits from the first two semesters, plus 6 summer credits.",
        courses: [
          "HS121|Human Values and Ethics|3",
          "ME121|Environmental Science|1",
          "MT121|Linear Algebra and Complex Analysis|4",
          "CS121|Data Structures and Algorithms|4.5",
          "PH121L|UG Physics Laboratory|1.5",
          "CS122|Introduction to Scripting Languages|1",
          "EC121|Semiconductor Devices and Circuits|3",
          "EC122|Analog Electronics|3",
          "EC122L|Analog Electronics Lab|1.5",
        ],
      },
      {
        total: "23.5 credits",
        courses: [
          "MT211|Probability and Statistics|4",
          "EC211|Signals and Systems|3",
          "EC211L|Signals and Systems Lab|1.5",
          "EC213|Digital Circuit and Systems|3",
          "EC213L|Digital Circuit and Systems Lab|1.5",
          "EC214|Engineering Electromagnetics|3",
          "EC215|Microprocessor and Microcontroller|3",
          "EC215L|Microprocessor and Microcontroller Lab|1.5",
          "EC216|Network Analysis and Synthesis|3",
        ],
      },
      {
        total: "20 credits",
        note: "The source curriculum lists an exit option: UG Diploma after 80 credits from the first four semesters, plus 6 summer credits.",
        courses: [
          "HS221|Constitutional Studies|1",
          "EC221|Analog and Digital Communication|3",
          "EC221L|Analog and Digital Communication Lab|1.5",
          "EC222|Fundamentals of VLSI|3",
          "EC222L|VLSI Lab|1.5",
          "EC223|Microwave Engineering|3",
          "EC223L|Microwave Engineering Lab|1.5",
          "EC224L|Design and Project Lab|1.5",
          "CC321|Introduction to AI and ML|4",
        ],
      },
      {
        total: "23 credits",
        courses: [
          "LN311/LN312|Summer Internship/Mini Project|4",
          "HS311|Psychology, Technology & Society|3",
          "EC311|Wireless Communication|3",
          "EC311L|Wireless Communication Lab|1.5",
          "EC312|Control System Engineering|4",
          "EC313|Digital Signal Processing|3",
          "EC313L|Digital Signal Processing Lab|1.5",
          "—|Program Elective 1|3",
        ],
      },
      {
        total: "19 credits",
        note: "The source curriculum lists an exit option: B.Sc. after 120 credits from the first six semesters, plus 6 summer credits.",
        courses: [
          "HS321|Introduction to Economics|3",
          "EC321|5G Wireless Systems and Beyond|3",
          "CC221|Computer Communication Networks|4",
          "—|Program Elective 2|3",
          "—|Program Elective 3|3",
          "—|Open Elective 1|3",
        ],
      },
      {
        total: "19 credits",
        courses: [
          "LN412|Thesis Project|4",
          "—|Program Elective 4|3",
          "—|Program Elective 5|3",
          "—|Program Elective 6|3",
          "—|Open Elective 2|3",
          "—|Open Elective 3|3",
        ],
      },
      {
        total: "17 credits",
        courses: [
          "LN425|Thesis Project|4",
          "LN322|Seminar and Presentation Skills|1",
          "—|Program Elective 7|3",
          "—|Program Elective 8|3",
          "—|Open Elective 4|3",
          "—|Open Elective 5|3",
        ],
      },
      {
        total: "18 credits",
        courses: ["LN511|Thesis|12", "—|Program Elective 9|3", "—|Program Elective 10|3"],
      },
      {
        total: "12 credits",
        note: "Choose one option: Thesis (LN521) or Internship (LN522).",
        courses: ["LN521|Thesis|12", "LN522|Internship|12"],
      },
    ],
  },
};

export const DEFAULT_CURRICULUM: Curriculum = Object.fromEntries(
  Object.entries(RAW).map(([branch, value]) => [
    branch,
    {
      name: value.name,
      semesters: value.semesters.map((semester) => ({
        total: semester.total,
        ...(semester.note ? { note: semester.note } : {}),
        courses: semester.courses.map((row) => {
          const [code, course, credits] = row.split("|");
          return { code, course, credits };
        }),
      })),
    },
  ]),
);
