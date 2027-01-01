// Academics: curriculum + SGPA/CGPA + grade cutoffs, ported from
// legacy curriculum.html and scripts/{curriculum,curriculum-runtime,
// curriculum-compare,sgpa,cgpa,grade-tracker,academic-view}.js.
// Curriculum source: Admin-saved site_settings `curriculum_data`
// (JSON), built-in defaults until/unless it loads — legacy rule.
// Grade cutoffs: server proxy /api/firebase-data?app=grades
// (Firebase keys never reach the browser), cached on-device.

import { API_ROUTES } from "@/lib/config/routes";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "./central-keys";
import {
  CURRICULUM_ORDER,
  type Curriculum,
  type CurriculumCourse,
  DEFAULT_CURRICULUM,
} from "./curriculum-defaults";
import { parseStoredJson } from "./json";
import { fetchSiteSetting } from "./settings";

export type { Curriculum, CurriculumCourse };
export { CURRICULUM_ORDER, DEFAULT_CURRICULUM };

// Legacy scripts/config.js subsets (kept here so this group does not
// edit the shared settings module).
export const ACADEMICS_SETTING_KEYS = { curriculumData: SITE_SETTING_KEYS.curriculumData } as const;
export const ACADEMICS_STORAGE_KEYS = {
  branch: STORAGE_KEYS.curriculumBranch,
  semester: STORAGE_KEYS.curriculumSemester,
  view: STORAGE_KEYS.academicHelpView,
  cgpaGrades: STORAGE_KEYS.cgpaGrades,
  gradeCutoffsCache: STORAGE_KEYS.gradeCutoffsCache,
} as const;

/** Legacy: saved "ME" migrates to "MME"; unknown branch -> CSE. */
export function normalizeBranch(value: string | null | undefined): string {
  const branch = value === "ME" ? "MME" : value;
  return branch && CURRICULUM_ORDER.includes(branch as never) ? branch : "CSE";
}

/** Legacy curriculum-runtime normalizeCurriculum, verbatim rules. */
export function normalizeCurriculum(value: unknown): Curriculum {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Saved curriculum data must be an object.");
  }
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    CURRICULUM_ORDER.map((branch) => {
      const candidate = record[branch] as { semesters?: unknown } | undefined;
      if (
        !candidate ||
        !Array.isArray(candidate.semesters) ||
        candidate.semesters.length < 1 ||
        candidate.semesters.length > 10
      ) {
        return [branch, DEFAULT_CURRICULUM[branch]];
      }
      const semesters = candidate.semesters.map((rawSemester) => {
        const semester = rawSemester as {
          courses?: unknown;
          total?: unknown;
          note?: unknown;
        } | null;
        if (!semester || !Array.isArray(semester.courses)) {
          throw new Error(`Invalid semester in ${branch}.`);
        }
        const courses = semester.courses.map((rawCourse) => {
          const course = rawCourse as Partial<CurriculumCourse> | null;
          const credits = Number(course?.credits);
          if (
            !course ||
            typeof course.course !== "string" ||
            !course.course.trim() ||
            typeof course.code !== "string" ||
            !course.code.trim() ||
            !Number.isFinite(credits) ||
            credits <= 0
          ) {
            throw new Error(`A course in ${branch} has an invalid name, code, or credit value.`);
          }
          return { code: course.code.trim(), course: course.course.trim(), credits: String(credits) };
        });
        return {
          courses,
          total:
            typeof semester.total === "string" && semester.total.trim()
              ? semester.total.trim()
              : `${courses.reduce((sum, course) => sum + Number(course.credits), 0)} credits`,
          note: typeof semester.note === "string" ? semester.note : "",
        };
      });
      return [branch, { name: DEFAULT_CURRICULUM[branch].name, semesters }];
    }),
  );
}

/** Saved curriculum, or built-in defaults when unset/invalid (legacy). */
export async function fetchCurriculum(): Promise<Curriculum> {
  const value = await fetchSiteSetting(ACADEMICS_SETTING_KEYS.curriculumData);
  if (!value) return DEFAULT_CURRICULUM;
  const parsed: unknown = parseStoredJson(value);
  return parsed && typeof parsed === "object" && Object.keys(parsed).length
    ? normalizeCurriculum(parsed)
    : DEFAULT_CURRICULUM;
}

export const GRADE_POINTS = { A: 10, AB: 9, B: 8, BC: 7, C: 6, CD: 5, D: 4, F: 0 } as const;
export type Grade = keyof typeof GRADE_POINTS;
export const GRADES = Object.keys(GRADE_POINTS) as Grade[];
export const isGrade = (value: unknown): value is Grade =>
  typeof value === "string" && Object.hasOwn(GRADE_POINTS, value);

export interface GpaResult {
  value: string;
  gradedCredits: number;
  gradedCourses: number;
  directSemesters: number;
}

/** Legacy sgpa.js weighted average over the selected semester. */
export function calculateSgpa(courses: CurriculumCourse[], grades: Record<number, string>): GpaResult {
  let weighted = 0;
  let credits = 0;
  let count = 0;
  courses.forEach((course, index) => {
    const grade = grades[index];
    if (!isGrade(grade)) return;
    weighted += GRADE_POINTS[grade] * Number(course.credits);
    credits += Number(course.credits);
    count += 1;
  });
  return {
    value: credits ? (weighted / credits).toFixed(2) : "0.00",
    gradedCredits: credits,
    gradedCourses: count,
    directSemesters: 0,
  };
}

export interface SgpaTargetPlan {
  target: number;
  totalCredits: number;
  remainingCredits: number;
  /** Average grade points needed across ungraded courses; null when none remain. */
  requiredAverage: number | null;
  achievable: boolean;
}

/** Target SGPA simulator: what the ungraded courses must average. */
export function sgpaTargetPlan(
  courses: CurriculumCourse[],
  grades: Record<number, string>,
  target: number,
): SgpaTargetPlan {
  let weighted = 0;
  let gradedCredits = 0;
  let totalCredits = 0;
  courses.forEach((course, index) => {
    const credits = Number(course.credits) || 0;
    totalCredits += credits;
    const grade = grades[index];
    if (!isGrade(grade)) return;
    weighted += GRADE_POINTS[grade] * credits;
    gradedCredits += credits;
  });
  const remainingCredits = Math.max(0, totalCredits - gradedCredits);
  const requiredAverage = remainingCredits > 0 ? (target * totalCredits - weighted) / remainingCredits : null;
  return {
    target,
    totalCredits,
    remainingCredits,
    requiredAverage,
    achievable: requiredAverage === null ? weighted >= target * totalCredits : requiredAverage <= 10,
  };
}

/** Saved CGPA shape (legacy cgpa.js): per branch, "sem-course" -> grade. */
export type CgpaBranchGrades = Record<string, string> & {
  _semesterSgpa?: Record<string, string>;
};
export type CgpaSaved = Record<string, CgpaBranchGrades>;

/** Legacy cgpa.js: direct semester SGPA wins over its course grades. */
export function calculateCgpa(curriculum: Curriculum, branch: string, grades: CgpaBranchGrades): GpaResult {
  let weighted = 0;
  let credits = 0;
  let count = 0;
  let direct = 0;
  (curriculum[branch]?.semesters ?? []).forEach((semester, semesterIndex) => {
    const directRaw = grades._semesterSgpa?.[semesterIndex];
    const directSgpa = Number(directRaw);
    if (directRaw !== undefined && Number.isFinite(directSgpa) && directSgpa >= 0 && directSgpa <= 10) {
      const semesterCredits = semester.courses.reduce((sum, course) => sum + Number(course.credits), 0);
      weighted += directSgpa * semesterCredits;
      credits += semesterCredits;
      direct += 1;
      return;
    }
    semester.courses.forEach((course, courseIndex) => {
      const grade = grades[`${semesterIndex}-${courseIndex}`];
      if (!isGrade(grade)) return;
      weighted += GRADE_POINTS[grade] * Number(course.credits);
      credits += Number(course.credits);
      count += 1;
    });
  });
  return {
    value: credits ? (weighted / credits).toFixed(2) : "0.00",
    gradedCredits: credits,
    gradedCourses: count,
    directSemesters: direct,
  };
}

/** Legacy curriculum-compare.js course identity (equivalent titles). */
export function courseIdentity(course: CurriculumCourse): string | null {
  const name = course.course
    .toLocaleLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (
    /^(program|open) elective\b|^four elective courses$|^project \+ two elective courses$|^internship \+ two elective courses$/.test(
      name,
    )
  ) {
    return null;
  }
  return name
    .replace(/\blaboratory\b/g, "lab")
    .split(/\s+/)
    .map((word) =>
      word.endsWith("ies") && word.length > 4
        ? `${word.slice(0, -3)}y`
        : word.endsWith("s") && word.length > 3 && !/(ss|us|is|ics)$/.test(word)
          ? word.slice(0, -1)
          : word,
    )
    .join(" ");
}

export function sharedCourseNames(a: CurriculumCourse[], b: CurriculumCourse[]): Set<string> {
  const namesB = new Set(b.map(courseIdentity).filter(Boolean));
  return new Set(a.map(courseIdentity).filter((name): name is string => Boolean(name) && namesB.has(name)));
}

// --- Reported grade cutoffs (legacy grade-tracker.js) ---
export const GRADE_SUBJECTS = [
  { id: "tce", label: "TCE" },
  { id: "code", label: "CODE" },
  { id: "clp", label: "CLP" },
  { id: "pps", label: "PPS" },
  { id: "be", label: "BE" },
  { id: "be-lab", label: "BE-LAB" },
] as const;

export type GradeSummaries = Record<string, Partial<Record<Grade, number>>>;
export interface GradeCutoffs {
  summaries: GradeSummaries;
  /** Epoch ms of the newest aggregate report, or null. */
  timestamp: number | null;
}

export function parseGradeCutoffs(raw: unknown): GradeCutoffs {
  const data = raw as { summaries?: unknown; updatedAt?: unknown } | null;
  const summaries: GradeSummaries = {};
  if (data?.summaries && typeof data.summaries === "object") {
    for (const [id, summary] of Object.entries(data.summaries as Record<string, unknown>)) {
      if (!GRADE_SUBJECTS.some((subject) => subject.id === id)) continue;
      const record = (summary ?? {}) as Record<string, unknown>;
      summaries[id] = Object.fromEntries(
        GRADES.flatMap((grade) =>
          typeof record[grade] === "number" && Number.isFinite(record[grade]) ? [[grade, record[grade]]] : [],
        ),
      );
    }
  }
  const timestamp = typeof data?.updatedAt === "string" ? Date.parse(data.updatedAt) : Number.NaN;
  return { summaries, timestamp: Number.isFinite(timestamp) ? timestamp : null };
}

export async function fetchGradeCutoffs(): Promise<GradeCutoffs> {
  const response = await fetch(`${API_ROUTES.firebaseData}?app=grades`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Live grade summaries are unavailable.");
  return parseGradeCutoffs(await response.json());
}

// --- Target CGPA planner + attendance tracker (device-local) ---
export const ATTENDANCE_KEY = "thedayboard-attendance-v1";
export interface CgpaTargetPlan {
  target: number;
  doneCredits: number;
  remainingCredits: number;
  totalCredits: number;
  requiredAverage: number | null;
  achievable: boolean;
  alreadySecured: boolean;
}
/** What remaining semesters must average to finish at target CGPA. */
export function cgpaTargetPlan(
  curriculum: Curriculum,
  branch: string,
  grades: CgpaBranchGrades,
  target: number,
): CgpaTargetPlan {
  const semesters = curriculum[branch]?.semesters ?? [];
  const totalCredits = semesters.reduce(
    (s, sem) => s + sem.courses.reduce((a, c) => a + (Number(c.credits) || 0), 0),
    0,
  );
  const done = calculateCgpa(curriculum, branch, grades);
  const doneCredits = done.gradedCredits;
  const weighted = Number(done.value) * doneCredits;
  const remainingCredits = Math.max(0, totalCredits - doneCredits);
  const requiredAverage = remainingCredits > 0 ? (target * totalCredits - weighted) / remainingCredits : null;
  return {
    target,
    doneCredits,
    remainingCredits,
    totalCredits,
    requiredAverage,
    achievable: requiredAverage === null ? weighted >= target * totalCredits : requiredAverage <= 10,
    alreadySecured: requiredAverage !== null && requiredAverage <= 0,
  };
}
export interface AttendanceEntry {
  attended: number;
  held: number;
}
export type AttendanceMap = Record<string, AttendanceEntry>; // course code -> counts
export function parseAttendance(raw: unknown): AttendanceMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: AttendanceMap = {};
  for (const [code, v] of Object.entries(raw as Record<string, unknown>)) {
    const e = v as AttendanceEntry | null;
    if (
      e &&
      Number.isInteger(e.attended) &&
      Number.isInteger(e.held) &&
      e.attended >= 0 &&
      e.held >= e.attended
    )
      out[code] = { attended: e.attended, held: e.held };
  }
  return out;
}
export interface AttendanceStatus {
  percent: number | null;
  canSkip: number;
  mustAttend: number;
}
/** Against a threshold (default 75%): classes skippable / needed in a row. */
export function attendanceStatus(entry: AttendanceEntry, threshold = 75): AttendanceStatus {
  const { attended, held } = entry;
  if (held === 0) return { percent: null, canSkip: 0, mustAttend: 0 };
  const percent = (attended / held) * 100;
  const t = threshold / 100;
  const canSkip = percent >= threshold ? Math.floor(attended / t - held) : 0;
  const mustAttend = percent >= threshold ? 0 : Math.ceil((t * held - attended) / (1 - t));
  return { percent, canSkip, mustAttend };
}
export function readAttendance(): AttendanceMap {
  try {
    return parseAttendance(JSON.parse(localStorage.getItem(ATTENDANCE_KEY) || "{}"));
  } catch {
    return {};
  }
}
export function writeAttendance(map: AttendanceMap): void {
  try {
    localStorage.setItem(ATTENDANCE_KEY, JSON.stringify(map));
  } catch {}
}
