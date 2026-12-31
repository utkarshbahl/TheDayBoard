"use client";

// Academics (legacy curriculum.html): Course curriculum / SGPA /
// CGPA / Grade tracker tabs, persisted view + branch/semester.
// Branch/semester pills on desktop, dropdowns on mobile (v1024) —
// both bound to the same state, so they stay in sync.
import { ArrowLeftRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CgpaCalculator, SgpaCalculator } from "@/components/academics/calculators";
import { GradeTracker } from "@/components/academics/grade-tracker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { type DataColumn, dataColumnHelper, useDataTable } from "@/components/ui/data-table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ACADEMICS_STORAGE_KEYS,
  CURRICULUM_ORDER,
  type Curriculum,
  type CurriculumCourse,
  courseIdentity,
  DEFAULT_CURRICULUM,
  normalizeBranch,
  sharedCourseNames,
} from "@/lib/data/academics";
import { useCurriculum, useGradeCutoffs } from "@/lib/data/use-academics-dates";
import { cn } from "@/lib/utils";

const VIEWS = [
  { id: "curriculum", label: "Course curriculum" },
  { id: "sgpa", label: "SGPA calculator" },
  { id: "cgpa", label: "CGPA calculator" },
  { id: "gradeTracker", label: "Grade tracker" },
] as const;
type View = (typeof VIEWS)[number]["id"];

function PillRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="m-0 flex w-full min-w-0 flex-wrap gap-2 border-0 p-0 max700:hidden">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-[var(--pill-height)] min-w-max flex-1 rounded-full border px-4 text-sm font-bold whitespace-nowrap shadow-depth-control glass-blur transition-colors duration-[var(--motion-fast)] outline-none focus-visible:outline-2 focus-visible:outline-cobalt-cta",
            option.value === value
              ? "pill-active border-transparent"
              : "border-border bg-[var(--glass-fill)] glass-blur text-cobalt-text hover:border-cobalt-cta",
          )}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

function MobileSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1.5 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase min701:hidden">
      {label}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className="normal-case">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ComparePanel({ curriculum }: { curriculum: Curriculum }) {
  const [open, setOpen] = useState(false);
  const [branchA, setBranchA] = useState("CSE");
  const [branchB, setBranchB] = useState("CCE");
  const [semesterA, setSemesterA] = useState(1);
  const [semesterB, setSemesterB] = useState(1);

  // Initial selection only, from the saved curriculum choice (legacy).
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial selection only
  useEffect(() => {
    const saved = normalizeBranch(localStorage.getItem(ACADEMICS_STORAGE_KEYS.branch));
    setBranchA(saved);
    setBranchB(CURRICULUM_ORDER[(CURRICULUM_ORDER.indexOf(saved as never) + 1) % CURRICULUM_ORDER.length]);
    const semester =
      Math.min(
        Math.max(Number(localStorage.getItem(ACADEMICS_STORAGE_KEYS.semester) || 0) + 1, 1),
        curriculum[saved].semesters.length,
      ) || 1;
    setSemesterA(semester);
    setSemesterB(semester);
  }, []);

  const clamp = (branch: string, semester: number) =>
    Math.min(Math.max(semester, 1), curriculum[branch].semesters.length);
  const semA = curriculum[branchA].semesters[clamp(branchA, semesterA) - 1];
  const semB = curriculum[branchB].semesters[clamp(branchB, semesterB) - 1];
  const shared = sharedCourseNames(semA.courses, semB.courses);

  const side = (branch: string, semester: number, data: typeof semA) => (
    <article className="min-w-0 overflow-hidden rounded-[var(--radius-inner)] border border-border bg-[var(--glass-fill)] glass-blur">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-cobalt-inner px-4 py-3">
        <h3 className="text-sm font-extrabold tracking-tight">
          {branch} · Semester {semester}
        </h3>
        <span className="font-mono text-[length:var(--type-caption)] font-bold whitespace-nowrap text-cobalt-cta">
          {data.total}
        </span>
      </header>
      <ul className="flex flex-col divide-y divide-border">
        {data.courses.map((course) => {
          const isShared = shared.has(courseIdentity(course) ?? "");
          return (
            <li
              key={`${course.code}-${course.course}-${course.credits}`}
              className={cn("flex items-center gap-3 px-3 py-2.5", isShared && "bg-cobalt-inner")}
            >
              <span className="min-w-0 flex-1">
                <strong className="block text-sm font-bold break-words">{course.course}</strong>
                <small className="mt-0.5 block font-mono text-[length:var(--type-caption)] font-semibold text-cobalt-muted">
                  {course.code} · {course.credits} credits
                </small>
              </span>
              <em
                className={cn(
                  "shrink-0 text-[length:var(--type-micro)] font-extrabold not-italic",
                  isShared ? "text-cobalt-success" : "text-cobalt-error",
                )}
              >
                {isShared ? "Shared" : "Different"}
              </em>
            </li>
          );
        })}
      </ul>
    </article>
  );

  const picker = (
    label: string,
    branch: string,
    setBranch: (branch: string) => void,
    semester: number,
    setSemester: (semester: number) => void,
  ) => (
    <>
      <div className="grid gap-1.5 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
        {label} branch
        <Select
          value={branch}
          onValueChange={(next) => {
            setBranch(next);
            setSemester(clamp(next, semester));
          }}
        >
          <SelectTrigger aria-label={`${label} branch`} className="normal-case">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CURRICULUM_ORDER.map((key) => (
              <SelectItem key={key} value={key}>
                {key}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
        Semester
        <Select value={String(clamp(branch, semester))} onValueChange={(next) => setSemester(Number(next))}>
          <SelectTrigger aria-label={`${label} semester`} className="normal-case">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {curriculum[branch].semesters
              .map((_, index) => index + 1)
              .map((semesterNumber) => (
                <SelectItem key={semesterNumber} value={String(semesterNumber)}>
                  Semester {semesterNumber}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-3">
      <Button
        type="button"
        variant="secondary"
        className="min-h-14 w-full justify-between bg-[var(--glass-fill)] glass-blur px-5 hover:border-cobalt-cta"
        aria-expanded={open}
        aria-controls="curriculumComparePanel"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "Close comparison" : "Compare branches and semesters"}
        <ArrowLeftRight aria-hidden />
      </Button>
      {open ? (
        <Card className="glass" id="curriculumComparePanel">
          <CardContent className="flex flex-col gap-4 p-5 compact:p-6">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="kicker">Side-by-side</p>
                <h2 className="mt-1 text-xl font-extrabold tracking-tight">Compare curricula</h2>
              </div>
              <p className="text-sm font-medium text-cobalt-muted">
                Choose a branch and semester for each side.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">
              {picker("First", branchA, setBranchA, semesterA, setSemesterA)}
              {picker("Second", branchB, setBranchB, semesterB, setSemesterB)}
            </div>
            <p aria-live="polite" className="text-sm font-medium text-cobalt-muted">
              {shared.size} shared course{shared.size === 1 ? "" : "s"} by equivalent title. Generic elective
              placeholders are listed separately.
            </p>
            <div className="grid gap-3 medium:grid-cols-2">
              {side(branchA, clamp(branchA, semesterA), semA)}
              {side(branchB, clamp(branchB, semesterB), semB)}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export function AcademicsPage() {
  const curriculumQuery = useCurriculum();
  // Legacy grade-tracker.js connects on page load, before its tab is
  // opened; warm the same query here so the tab paints live data.
  useGradeCutoffs();
  const curriculum = curriculumQuery.data ?? DEFAULT_CURRICULUM;
  const [view, setView] = useState<View>("curriculum");
  const [branch, setBranchState] = useState("CSE");
  const [semesterIndex, setSemesterIndexState] = useState(0);

  useEffect(() => {
    const savedView = localStorage.getItem(ACADEMICS_STORAGE_KEYS.view);
    if (VIEWS.some((item) => item.id === savedView)) setView(savedView as View);
    setBranchState(normalizeBranch(localStorage.getItem(ACADEMICS_STORAGE_KEYS.branch)));
    const savedSemester = Number(localStorage.getItem(ACADEMICS_STORAGE_KEYS.semester) || 0);
    if (Number.isFinite(savedSemester)) setSemesterIndexState(Math.max(savedSemester, 0));
  }, []);

  const selected = curriculum[branch] ?? curriculum.CSE;
  const clampedSemester = Math.min(Math.max(semesterIndex, 0), selected.semesters.length - 1);
  const semester = selected.semesters[clampedSemester];
  const courseColumns = useMemo<DataColumn<CurriculumCourse>[]>(() => {
    const helper = dataColumnHelper<CurriculumCourse>();
    return helper.columns([
      helper.accessor((course) => course.code, { id: "code", header: "Code" }),
      helper.accessor((course) => course.course, { id: "course", header: "Course" }),
      helper.accessor((course) => course.credits, { id: "credits", header: "Credits" }),
    ]);
  }, []);
  const courseTable = useDataTable({ data: semester.courses, columns: courseColumns });

  const setViewPersisted = (next: string) => {
    setView(next as View);
    try {
      localStorage.setItem(ACADEMICS_STORAGE_KEYS.view, next);
    } catch {}
  };
  const setBranch = (next: string) => {
    setBranchState(next);
    setSemesterIndexState((current) => Math.min(current, curriculum[next].semesters.length - 1));
    try {
      localStorage.setItem(ACADEMICS_STORAGE_KEYS.branch, next);
    } catch {}
  };
  const setSemesterIndex = (next: number) => {
    setSemesterIndexState(next);
    try {
      localStorage.setItem(ACADEMICS_STORAGE_KEYS.semester, String(next));
    } catch {}
  };

  return (
    <section className="wrap flex flex-col gap-5 page-shell">
      <header>
        <p className="kicker">B.Tech &amp; integrated programs</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Academic help
        </h1>
        <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
          Semester-wise curricula, SGPA and CGPA.
        </p>
      </header>

      <Tabs value={view} onValueChange={setViewPersisted}>
        <TabsList
          aria-label="Academic help view"
          className="mt-3.5 grid w-full grid-cols-2 gap-2 rounded-[var(--radius)] bg-[var(--glass-fill)] glass-blur p-2 compact:flex"
        >
          {VIEWS.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className="h-[var(--pill-height)] flex-1 border border-border px-[var(--pad-card-sm)] text-xs font-extrabold max700:h-11 max700:text-sm"
            >
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="curriculum" className="mt-5 flex flex-col gap-4">
          <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-3 border-0 p-0">
            <legend className="sr-only">Curriculum filters</legend>
            <div className="col-span-2 flex flex-col gap-3 max700:hidden">
              <PillRow
                label="Degree program"
                value={branch}
                onChange={setBranch}
                options={CURRICULUM_ORDER.map((key) => ({ value: key, label: key }))}
              />
              <PillRow
                label="Semester"
                value={clampedSemester}
                onChange={setSemesterIndex}
                options={selected.semesters.map((_, index) => ({
                  value: index,
                  label: `Semester ${index + 1}`,
                }))}
              />
            </div>
            <MobileSelect
              label="Branch"
              value={branch}
              onChange={setBranch}
              options={CURRICULUM_ORDER.map((key) => ({ value: key, label: key }))}
            />
            <MobileSelect
              label="Semester"
              value={String(clampedSemester)}
              onChange={(next) => setSemesterIndex(Number(next))}
              options={selected.semesters.map((_, index) => ({
                value: String(index),
                label: `Semester ${index + 1}`,
              }))}
            />
          </fieldset>

          <Card className="glass overflow-hidden" aria-live="polite">
            <CardContent className="p-5 compact:p-6">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="kicker">
                    {branch} · {branch.startsWith("DUAL") ? "B.Tech.-M.Tech." : "B.Tech"}
                  </p>
                  <h2 className="mt-1 text-2xl font-extrabold tracking-tight">
                    Semester {clampedSemester + 1}
                  </h2>
                </div>
                <p className="text-[length:var(--type-body)] font-extrabold text-cobalt-muted">
                  {semester.total}
                </p>
              </div>
              <div className="mt-4 overflow-hidden rounded-[var(--radius-inner)] border border-border">
                <table className="w-full border-collapse text-sm max700:text-[length:var(--type-small)]">
                  <thead>
                    {courseTable.getHeaderGroups().map((headerGroup) => (
                      <tr key={headerGroup.id} className="bg-cobalt-inner text-left">
                        {headerGroup.headers.map((header) => (
                          <th
                            key={header.id}
                            scope="col"
                            className={cn(
                              "px-3 py-3 font-mono text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase",
                              header.column.id === "credits" && "text-right",
                            )}
                          >
                            {String(header.column.columnDef.header ?? "")}
                          </th>
                        ))}
                      </tr>
                    ))}
                  </thead>
                  <tbody>
                    {courseTable.getRowModel().rows.map(({ original: course }) => (
                      <tr
                        key={`${course.code}-${course.course}-${course.credits}`}
                        className="border-b border-border last:border-0"
                      >
                        <td className="px-3 py-3 font-bold break-words text-cobalt-muted">{course.code}</td>
                        <td className="px-3 py-3 text-[length:var(--type-body)] font-semibold break-words max700:text-[length:var(--type-small)]">
                          {course.course}
                        </td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums">{course.credits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {semester.note ? (
                <p className="mt-3 text-sm font-medium text-cobalt-muted">{semester.note}</p>
              ) : null}
            </CardContent>
          </Card>

          <ComparePanel curriculum={curriculum} />
        </TabsContent>

        <TabsContent value="sgpa" className="mt-5">
          <SgpaCalculator curriculum={curriculum} branch={branch} semesterIndex={clampedSemester} />
        </TabsContent>
        <TabsContent value="cgpa" className="mt-5">
          <CgpaCalculator curriculum={curriculum} />
        </TabsContent>
        <TabsContent value="gradeTracker" className="mt-5">
          <GradeTracker />
        </TabsContent>
      </Tabs>
    </section>
  );
}
