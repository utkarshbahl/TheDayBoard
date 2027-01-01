"use client";

// SGPA + CGPA calculators (legacy sgpa.js / cgpa.js). SGPA follows the
// curriculum branch/semester selection and resets when it changes
// (legacy re-rendered the rows); CGPA has its own branch picker and
// saves grades on this device per branch, direct semester SGPA wins.
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CHART } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import {
  ACADEMICS_STORAGE_KEYS,
  type AttendanceMap,
  attendanceStatus,
  type CgpaSaved,
  CURRICULUM_ORDER,
  type Curriculum,
  calculateCgpa,
  calculateSgpa,
  cgpaTargetPlan,
  GRADE_POINTS,
  GRADES,
  normalizeBranch,
  readAttendance,
  sgpaTargetPlan,
  writeAttendance,
} from "@/lib/data/academics";
import { cn } from "@/lib/utils";

const NONE = "__none";

export function GradeScale() {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
      <legend className="sr-only">Grade point scale</legend>
      {GRADES.map((grade) => (
        <span
          key={grade}
          className="rounded-full border border-border bg-cobalt-inner px-2.5 py-2 font-mono text-[length:var(--type-small)] font-bold text-cobalt-muted"
        >
          {grade} <b className="text-cobalt-text">{GRADE_POINTS[grade]}</b>
        </span>
      ))}
    </fieldset>
  );
}

function GradeSelect({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (grade: string) => void;
}) {
  return (
    <NativeSelect
      value={value || NONE}
      onValueChange={(next) => onChange(next === NONE ? "" : next)}
      className="w-27 shrink-0 min701:w-33"
      aria-label={label}
    >
      <option value={NONE}>Grade</option>
      {GRADES.map((grade) => (
        <option key={grade} value={grade}>
          {grade} · {GRADE_POINTS[grade]}
        </option>
      ))}
    </NativeSelect>
  );
}

function ResultCard({ label, value, summary }: { label: string; value: string; summary: string }) {
  return (
    <Card className="glass" aria-live="polite">
      <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2">
        <div>
          <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">{label}</p>
          <p className="text-4xl font-extrabold tracking-tight tabular-nums">{value}</p>
        </div>
        <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">{summary}</p>
      </CardContent>
    </Card>
  );
}

export function SgpaCalculator({
  curriculum,
  branch,
  semesterIndex,
}: {
  curriculum: Curriculum;
  branch: string;
  semesterIndex: number;
}) {
  const semester = curriculum[branch].semesters[semesterIndex];
  const [grades, setGrades] = useState<Record<number, string>>({});
  const [target, setTarget] = useState(8);
  const [attendance, setAttendance] = useState<AttendanceMap>({});
  useEffect(() => {
    setAttendance(readAttendance());
  }, []);
  const bumpAttendance = (code: string, field: "attended" | "held" | "both", delta: number) => {
    const current = attendance[code] ?? { attended: 0, held: 0 };
    const nextEntry =
      field === "both"
        ? { attended: Math.max(0, current.attended + delta), held: Math.max(0, current.held + delta) }
        : { ...current, [field]: Math.max(0, current[field] + delta) };
    if (nextEntry.attended > nextEntry.held) nextEntry.held = nextEntry.attended;
    const next = { ...attendance, [code]: nextEntry };
    setAttendance(next);
    writeAttendance(next);
  };
  // Legacy rebuilt the rows (clearing grades) on selection change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset key
  useEffect(() => setGrades({}), [branch, semesterIndex]);
  const result = calculateSgpa(semester.courses, grades);
  const plan = sgpaTargetPlan(semester.courses, grades, target);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="kicker">Academic help</p>
        <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Calculate your SGPA</h2>
        <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
          Pick a grade for each course. Credits are filled from the selected curriculum.
        </p>
      </div>
      <GradeScale />
      <Card className="glass">
        <CardContent className="flex flex-col divide-y divide-border p-2 compact:p-3">
          {semester.courses.map((course, index) => (
            <div
              key={`${course.code}-${course.course}-${course.credits}`}
              className="flex items-center gap-3 px-3 py-3"
            >
              <span className="min-w-0 flex-1">
                <strong className="block text-[length:var(--type-body)] font-bold break-words">
                  {course.course}
                </strong>
                <span className="font-mono text-[length:var(--type-caption)] font-semibold text-cobalt-muted">
                  {course.code}
                </span>
              </span>
              <span className="w-16 shrink-0 font-mono text-[length:var(--type-caption)] font-semibold text-cobalt-muted min701:w-20.5">
                {course.credits} credits
              </span>
              <GradeSelect
                value={grades[index] ?? ""}
                label={`Grade for ${course.course}`}
                onChange={(grade) => setGrades((prev) => ({ ...prev, [index]: grade }))}
              />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card className="glass">
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor="sgpa-target" className="font-extrabold tracking-tight">
              Target SGPA simulator
            </label>
            <strong className="text-2xl font-extrabold tabular-nums">{target.toFixed(1)}</strong>
          </div>
          <Slider
            id="sgpa-target"
            min={0}
            max={10}
            step={0.1}
            value={[target]}
            onValueChange={([value]) => setTarget(value)}
            aria-describedby="sgpa-target-plan"
          />
          <p
            id="sgpa-target-plan"
            className="text-[length:var(--type-body)] font-medium text-cobalt-muted"
            aria-live="polite"
          >
            {plan.requiredAverage === null
              ? plan.achievable
                ? `All courses graded — target ${target.toFixed(1)} reached.`
                : `All courses graded — below target ${target.toFixed(1)}.`
              : plan.requiredAverage <= 0
                ? `Target already secured, even before the remaining ${plan.remainingCredits} credits.`
                : plan.achievable
                  ? `Average ${plan.requiredAverage.toFixed(2)} grade points across the remaining ${plan.remainingCredits} credits to reach ${target.toFixed(1)}.`
                  : `Not reachable now: the remaining courses would need to average ${plan.requiredAverage.toFixed(2)}, above the 10-point maximum.`}
          </p>
        </CardContent>
      </Card>
      <Card className="glass" aria-label="Attendance tracker">
        <CardContent className="grid gap-3">
          <div>
            <h3 className="font-extrabold tracking-tight">Attendance</h3>
            <p className="text-[length:var(--type-small)] text-cobalt-muted">
              Counted by you, saved on this device. 75% guide.
            </p>
          </div>
          {semester.courses.map((course) => {
            const entry = attendance[course.code] ?? { attended: 0, held: 0 };
            const status = attendanceStatus(entry);
            return (
              <div
                key={course.code}
                className="flex flex-wrap items-center gap-2 rounded-[var(--radius-inner)] border border-border px-3 py-2.5"
              >
                <span className="min-w-0 flex-1">
                  <strong className="block text-[length:var(--type-body)] font-bold break-words">
                    {course.course}
                  </strong>
                  <span className="text-[length:var(--type-small)] text-cobalt-muted" aria-live="polite">
                    {status.percent === null
                      ? "No classes counted yet"
                      : `${status.percent.toFixed(0)}% · ${entry.attended}/${entry.held}` +
                        (status.canSkip ? ` · can skip ${status.canSkip}` : "") +
                        (status.mustAttend ? ` · attend next ${status.mustAttend} to reach 75%` : "")}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[var(--control-height)] px-3"
                  aria-label={`Mark attended ${course.course}`}
                  onClick={() => bumpAttendance(course.code, "both", 1)}
                >
                  Attended
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[var(--control-height)] px-3"
                  aria-label={`Mark missed ${course.course}`}
                  onClick={() => bumpAttendance(course.code, "held", 1)}
                >
                  Missed
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-[var(--control-height)] px-3"
                  aria-label={`Undo last count for ${course.course}`}
                  onClick={() => bumpAttendance(course.code, "held", -1)}
                >
                  Undo
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>
      <ResultCard
        label="SGPA"
        value={result.value}
        summary={
          result.gradedCredits
            ? `${result.gradedCourses} course${result.gradedCourses === 1 ? "" : "s"} · ${result.gradedCredits} graded credits`
            : "Select grades to see your weighted average."
        }
      />
    </div>
  );
}

function readSavedCgpa(): CgpaSaved {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(ACADEMICS_STORAGE_KEYS.cgpaGrades) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as CgpaSaved) : {};
  } catch {
    return {};
  }
}

export function CgpaCalculator({ curriculum }: { curriculum: Curriculum }) {
  const [branch, setBranch] = useState("CSE");
  const [saved, setSaved] = useState<CgpaSaved>({});
  const [hydrated, setHydrated] = useState(false);
  const [cgpaTarget, setCgpaTarget] = useState(8.5);

  useEffect(() => {
    setBranch(normalizeBranch(localStorage.getItem(ACADEMICS_STORAGE_KEYS.branch)));
    setSaved(readSavedCgpa());
    setHydrated(true);
  }, []);

  const persist = (next: CgpaSaved) => {
    setSaved(next);
    try {
      localStorage.setItem(ACADEMICS_STORAGE_KEYS.cgpaGrades, JSON.stringify(next));
    } catch {
      // Best-effort on-device save, as in legacy.
    }
  };

  const grades = saved[branch] ?? {};
  const trend = curriculum[branch].semesters
    .map((_, semesterIndex) => {
      const direct = Number(grades._semesterSgpa?.[semesterIndex]);
      return Number.isFinite(direct) && grades._semesterSgpa?.[semesterIndex] !== undefined
        ? { semester: `Sem ${semesterIndex + 1}`, sgpa: direct }
        : null;
    })
    .filter((entry): entry is { semester: string; sgpa: number } => entry !== null);
  const result = useMemo(() => calculateCgpa(curriculum, branch, grades), [curriculum, branch, grades]);
  const summary = result.gradedCredits
    ? [
        result.directSemesters
          ? `${result.directSemesters} semester SGPA${result.directSemesters === 1 ? "" : "s"}`
          : "",
        result.gradedCourses ? `${result.gradedCourses} course${result.gradedCourses === 1 ? "" : "s"}` : "",
        `${result.gradedCredits} credits`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Select grades to calculate your cumulative GPA.";

  const setCourseGrade = (
    semesterIndex: number,
    courseIndex: number,
    grade: string,
    optionGroup: boolean,
  ) => {
    const next: CgpaSaved = structuredClone(saved);
    next[branch] ??= {};
    if (optionGroup && grade) {
      // "Choose one" semester: picking an option clears the others.
      curriculum[branch].semesters[semesterIndex].courses.forEach((_, index) => {
        if (index !== courseIndex) delete next[branch][`${semesterIndex}-${index}`];
      });
    }
    const key = `${semesterIndex}-${courseIndex}`;
    if (grade) next[branch][key] = grade;
    else delete next[branch][key];
    persist(next);
  };

  const setDirectSgpa = (semesterIndex: number, input: HTMLInputElement) => {
    const raw = input.value;
    const next: CgpaSaved = structuredClone(saved);
    next[branch] ??= {};
    if (raw === "") {
      if (next[branch]._semesterSgpa) delete next[branch]._semesterSgpa[semesterIndex];
    } else {
      const sgpa = Number(raw);
      if (!Number.isFinite(sgpa) || sgpa < 0 || sgpa > 10) {
        // Legacy: an invalid SGPA resets the field to the saved value.
        input.value = saved[branch]?._semesterSgpa?.[semesterIndex] ?? "";
        return;
      }
      next[branch]._semesterSgpa ??= {};
      next[branch]._semesterSgpa[semesterIndex] = sgpa.toFixed(2);
      input.value = sgpa.toFixed(2);
    }
    persist(next);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">Cumulative GPA</p>
          <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Calculate your CGPA</h2>
        </div>
        <div className="grid gap-1.5 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          Branch
          <NativeSelect
            value={branch}
            onValueChange={setBranch}
            className="w-64 max-w-full normal-case"
            aria-label="Branch"
          >
            {CURRICULUM_ORDER.map((key) => (
              <option key={key} value={key}>
                {key} · {curriculum[key].name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
        Enter grades course by course, or enter a semester SGPA directly. Your choices are saved on this
        device for each branch.
      </p>
      <GradeScale />
      {hydrated
        ? curriculum[branch].semesters
            .map((semester, index) => ({ semester, semesterIndex: index }))
            .map(({ semester, semesterIndex }) => (
              <Card key={`${branch}-semester-${semesterIndex + 1}`} className="glass">
                <details open={semesterIndex === 0} className="group">
                  <summary className="flex min-h-[var(--row-min-height)] cursor-pointer list-none items-center justify-between gap-3 p-5 [&::-webkit-details-marker]:hidden">
                    <strong className="text-base font-extrabold tracking-tight">
                      Semester {semesterIndex + 1}
                    </strong>
                    <span className="flex items-center gap-2 text-[length:var(--type-small)] font-bold text-cobalt-muted">
                      {semester.total}
                      <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                    </span>
                  </summary>
                  <div className="flex flex-col gap-3 px-5 pb-5">
                    {semester.note ? (
                      <p className="text-sm font-medium text-cobalt-muted">{semester.note}</p>
                    ) : null}
                    <label
                      htmlFor={`cgpa-sgpa-${branch}-${semesterIndex}`}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[var(--radius-inner)] border border-border bg-[var(--glass-fill)] p-3 text-sm font-bold"
                    >
                      Or enter this semester&apos;s SGPA
                      <span className="min-w-0 flex-1 text-[length:var(--type-small)] font-medium text-cobalt-muted">
                        Uses all semester credits and takes priority over course grades.
                      </span>
                      <Input
                        id={`cgpa-sgpa-${branch}-${semesterIndex}`}
                        type="number"
                        min={0}
                        max={10}
                        step={0.01}
                        inputMode="decimal"
                        placeholder="0.00"
                        aria-label={`SGPA for semester ${semesterIndex + 1}`}
                        className="w-24 shrink-0"
                        defaultValue={grades._semesterSgpa?.[semesterIndex] ?? ""}
                        key={`${branch}-${semesterIndex}-${grades._semesterSgpa?.[semesterIndex] ?? ""}`}
                        onBlur={(event) => setDirectSgpa(semesterIndex, event.currentTarget)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.currentTarget.blur();
                        }}
                      />
                    </label>
                    <div className="grid gap-2 medium:grid-cols-2">
                      {semester.courses.map((course, courseIndex) => (
                        <div
                          key={`${course.code}-${course.course}-${course.credits}`}
                          className="flex min-h-14 items-center gap-3 rounded-[var(--radius-inner)] border border-border bg-[var(--glass-fill)] px-3 py-2.5"
                        >
                          <span className="min-w-0 flex-1">
                            <strong className="block text-[length:var(--type-body)] font-bold break-words">
                              {course.course}
                            </strong>
                            <span className="text-[length:var(--type-small)] font-semibold text-cobalt-muted">
                              {course.code} · {course.credits} credits
                            </span>
                          </span>
                          <GradeSelect
                            value={grades[`${semesterIndex}-${courseIndex}`] ?? ""}
                            label={`Grade for ${course.course}, semester ${semesterIndex + 1}`}
                            onChange={(grade) =>
                              setCourseGrade(
                                semesterIndex,
                                courseIndex,
                                grade,
                                Boolean(semester.note?.includes("Choose one")),
                              )
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              </Card>
            ))
        : null}
      {trend.length >= 2 ? (
        <Card className="glass">
          <CardContent className="grid gap-2">
            <h3 className="font-extrabold tracking-tight">Semester SGPA trend</h3>
            <div
              role="img"
              aria-label={`Semester SGPA trend: ${trend.map((entry) => `${entry.semester} ${entry.sgpa.toFixed(2)}`).join(", ")}`}
            >
              <ResponsiveContainer width="100%" height={176}>
                <BarChart data={trend} margin={CHART.margin} barCategoryGap="30%">
                  <XAxis dataKey="semester" axisLine={false} tickLine={false} tick={CHART.tick} />
                  <YAxis domain={[0, 10]} hide />
                  <Bar
                    dataKey="sgpa"
                    fill={CHART.barFill}
                    background={CHART.barBackground}
                    radius={CHART.barRadiusTop}
                    isAnimationActive={false}
                  >
                    <LabelList
                      dataKey="sgpa"
                      position="top"
                      formatter={(value) => Number(value ?? 0).toFixed(2)}
                      style={CHART.labelStyle}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      ) : null}
      <Card className="glass" aria-label="Target CGPA planner">
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor="cgpa-target" className="font-extrabold tracking-tight">
              Target CGPA planner
            </label>
            <strong className="text-2xl font-extrabold tabular-nums">{cgpaTarget.toFixed(1)}</strong>
          </div>
          <Slider
            id="cgpa-target"
            min={0}
            max={10}
            step={0.1}
            value={[cgpaTarget]}
            onValueChange={([value]) => setCgpaTarget(value)}
            aria-describedby="cgpa-target-plan"
          />
          <p
            id="cgpa-target-plan"
            aria-live="polite"
            className="text-[length:var(--type-body)] font-medium text-cobalt-muted"
          >
            {(() => {
              const plan = cgpaTargetPlan(curriculum, branch, grades, cgpaTarget);
              if (plan.requiredAverage === null)
                return plan.achievable
                  ? `All credits graded — target ${cgpaTarget.toFixed(1)} reached.`
                  : `All credits graded — below target ${cgpaTarget.toFixed(1)}.`;
              if (plan.alreadySecured)
                return `Target already secured with ${plan.remainingCredits} credits still to go.`;
              return plan.achievable
                ? `Average ${plan.requiredAverage.toFixed(2)} across the remaining ${plan.remainingCredits} of ${plan.totalCredits} credits to finish at ${cgpaTarget.toFixed(1)}.`
                : `Not reachable now: remaining credits would need to average ${plan.requiredAverage.toFixed(2)}, above the 10-point maximum.`;
            })()}
          </p>
        </CardContent>
      </Card>
      <ResultCard label="CGPA" value={result.value} summary={summary} />
      <div>
        <Button
          type="button"
          variant="secondary"
          className={cn("w-full compact:w-auto")}
          onClick={() => {
            const next = { ...saved };
            delete next[branch];
            persist(next);
          }}
        >
          Clear saved grades for this branch
        </Button>
      </div>
    </div>
  );
}
