import { curriculum as defaults, curriculumOrder } from "./curriculum-data.js?v=20261226-grouptripsearchgroupplanstatus725";
import { TABLES, SITE_SETTING_KEYS } from "./config.js";

let curriculumPromise;
let curriculumLoadError = null;
let currentCurriculum = defaults;

function normalizeCurriculum(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Saved curriculum data must be an object.");
  }
  return Object.fromEntries(curriculumOrder.map((branch) => {
    const candidate = value[branch];
    if (!candidate || !Array.isArray(candidate.semesters) || candidate.semesters.length < 1 || candidate.semesters.length > 10) {
      return [branch, defaults[branch]];
    }
    const semesters = candidate.semesters.map((semester) => {
      if (!semester || !Array.isArray(semester.courses)) throw new Error(`Invalid semester in ${branch}.`);
      const courses = semester.courses.map((course) => {
        const credits = Number(course?.credits);
        if (!course || typeof course.course !== "string" || !course.course.trim() ||
          typeof course.code !== "string" || !course.code.trim() || !Number.isFinite(credits) || credits <= 0) {
          throw new Error(`A course in ${branch} has an invalid name, code, or credit value.`);
        }
        return { code: course.code.trim(), course: course.course.trim(), credits: String(credits) };
      });
      return {
        courses,
        total: typeof semester.total === "string" && semester.total.trim() ? semester.total.trim() : `${courses.reduce((sum, course) => sum + Number(course.credits), 0)} credits`,
        note: typeof semester.note === "string" ? semester.note : "",
      };
    });
    return [branch, { name: defaults[branch].name, semesters }];
  }));
}

export async function loadCurriculum() {
  if (!curriculumPromise) {
    curriculumPromise = (async () => {
      const { supabase } = await import("./supabase.js");
      const { data, error } = await supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.curriculumData).maybeSingle();
      if (error) throw error;
      if (!data?.value) {
        currentCurriculum = defaults;
        return currentCurriculum;
      }
      const parsed = JSON.parse(data.value);
      currentCurriculum = Object.keys(parsed).length ? normalizeCurriculum(parsed) : defaults;
      return currentCurriculum;
    })().catch((error) => {
      curriculumLoadError = error;
      currentCurriculum = defaults;
      console.warn("Saved curriculum could not be loaded; using built-in courses.", error);
      return currentCurriculum;
    });
  }
  return curriculumPromise;
}

export function getCurriculumLoadError() {
  return curriculumLoadError;
}

export function setCurriculumData(value) {
  currentCurriculum = normalizeCurriculum(value);
  curriculumLoadError = null;
  curriculumPromise = Promise.resolve(currentCurriculum);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("dayboard:curriculum-updated", { detail: currentCurriculum }));
  }
  return currentCurriculum;
}

export function validateCurriculumData(value) {
  return normalizeCurriculum(value);
}

export { curriculumOrder };
