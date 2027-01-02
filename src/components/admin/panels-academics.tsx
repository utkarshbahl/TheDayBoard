"use client";

// Academics group: Curriculum editor (legacy curriculum-admin.js) and
// Holidays & Dates. The curriculum editor refuses to save when the
// published data could not be read, so an edit can never replace
// published changes with defaults by accident.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { DatePickerField } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import {
  type AcademicDateRow,
  ADMIN_LIMITS,
  type CurriculumData,
  deleteAcademicDate,
  fetchAcademicDatesAdmin,
  fetchCurriculumSetting,
  saveAcademicDate,
  saveCurriculumSetting,
} from "@/lib/data/admin";
import { type CsvDatePreview, validateCsvDateRows } from "@/lib/data/csv-dates";
import { CURRICULUM_ORDER, DEFAULT_CURRICULUM } from "@/lib/data/curriculum-defaults";
import { formatIstIsoDayMonthYear } from "@/lib/data/date-format";
import {
  Collapsible,
  Field,
  keyed,
  Panel,
  QueryState,
  RefreshButton,
  StatusMessage,
  selectClassName,
  textareaClassName,
  useAdminQuery,
} from "./ui";

function defaultsAsCurriculumData(): CurriculumData {
  const result: CurriculumData = {};
  for (const [branch, value] of Object.entries(DEFAULT_CURRICULUM)) {
    result[branch] = {
      semesters: value.semesters.map((semester) => ({
        total: semester.total ?? "",
        note: semester.note ?? "",
        courses: semester.courses.map((course) => ({
          code: course.code,
          course: course.course,
          credits: String(course.credits),
        })),
      })),
    };
  }
  return result;
}

export function CurriculumPanel() {
  const [curriculum, setCurriculum] = useState<CurriculumData | null>(null);
  const [branch, setBranch] = useState<string>(CURRICULUM_ORDER[0]);
  const [semesterIndex, setSemesterIndex] = useState(0);
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setMessage("Loading the saved curriculum…");
    fetchCurriculumSetting()
      .then((saved) => {
        if (cancelled) return;
        setCurriculum(saved ?? defaultsAsCurriculumData());
        setLoaded(true);
        setMessage("Curriculum loaded. Changes are saved for all visitors when you save.");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoaded(false);
        setMessage(
          `Saved curriculum could not be read: ${error instanceof Error ? error.message : "unknown error"}. Resolve the database issue before editing to avoid replacing published changes.`,
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const semester = curriculum?.[branch]?.semesters[semesterIndex];
  const semesterCount = curriculum?.[branch]?.semesters.length ?? 0;

  const mutate = (change: (draft: CurriculumData) => void) => {
    setCurriculum((previous) => {
      if (!previous) return previous;
      const draft = structuredClone(previous);
      change(draft);
      return draft;
    });
  };

  const save = async () => {
    if (!curriculum || !loaded) {
      setMessage("The published curriculum did not load, so changes cannot be saved safely.");
      return;
    }
    setSaving(true);
    setMessage("Saving curriculum…");
    try {
      await saveCurriculumSetting(curriculum);
      setMessage(
        "Curriculum saved. The updated courses now feed the public curriculum and grade calculators.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Curriculum could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      kicker="Academic content"
      title="Edit course curricula"
      blurb="Correct course names, course codes, credits, semester totals, and notes for every degree program. You can also add, remove, and reorder courses."
    >
      {curriculum && semester ? (
        <div className="grid gap-4">
          <div className="grid gap-3 compact:grid-cols-2">
            <Field label="Branch">
              <select
                className={selectClassName}
                value={branch}
                onChange={(event) => {
                  setBranch(event.target.value);
                  setSemesterIndex(0);
                }}
              >
                {CURRICULUM_ORDER.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Semester">
              <select
                className={selectClassName}
                value={semesterIndex}
                onChange={(event) => setSemesterIndex(Number(event.target.value))}
              >
                {Array.from({ length: semesterCount }, (_, index) => index + 1).map((semesterNumber) => (
                  <option key={semesterNumber} value={semesterNumber - 1}>
                    Semester {semesterNumber}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid gap-3 compact:grid-cols-2">
            <Field label="Displayed semester credits">
              <Input
                value={semester.total}
                maxLength={ADMIN_LIMITS.fieldMax.credits}
                placeholder="22 credits"
                onChange={(event) =>
                  mutate((draft) => {
                    draft[branch].semesters[semesterIndex].total = event.target.value;
                  })
                }
              />
            </Field>
            <Field label="Semester note">
              <textarea
                className={textareaClassName}
                rows={2}
                maxLength={ADMIN_LIMITS.fieldMax.details}
                placeholder="Optional curriculum note"
                value={semester.note}
                onChange={(event) =>
                  mutate((draft) => {
                    draft[branch].semesters[semesterIndex].note = event.target.value;
                  })
                }
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-extrabold tracking-tight text-cobalt-text">
              Courses in this semester
            </h3>
            <Button
              type="button"
              variant="secondary"
              size="compact"
              onClick={() =>
                mutate((draft) => {
                  draft[branch].semesters[semesterIndex].courses.push({
                    code: "NEW",
                    course: "New course",
                    credits: "3",
                  });
                })
              }
            >
              Add course
            </Button>
          </div>
          <div className="grid gap-2">
            {keyed(semester.courses, (course) => `${course.code}-${course.course}`).map(
              ({ key, row: course }, index) => (
                <div
                  key={key}
                  className="grid gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner compact:grid-cols-[var(--grid-admin-quad)]"
                >
                  <Field label="Course code">
                    <Input
                      value={course.code}
                      maxLength={ADMIN_LIMITS.fieldMax.short}
                      required
                      onChange={(event) =>
                        mutate((draft) => {
                          draft[branch].semesters[semesterIndex].courses[index].code = event.target.value;
                        })
                      }
                    />
                  </Field>
                  <Field label="Course name">
                    <Input
                      value={course.course}
                      maxLength={ADMIN_LIMITS.fieldMax.courseName}
                      required
                      onChange={(event) =>
                        mutate((draft) => {
                          draft[branch].semesters[semesterIndex].courses[index].course = event.target.value;
                        })
                      }
                    />
                  </Field>
                  <Field label="Credits">
                    <Input
                      type="number"
                      min={0.01}
                      step="any"
                      required
                      value={course.credits}
                      onChange={(event) =>
                        mutate((draft) => {
                          draft[branch].semesters[semesterIndex].courses[index].credits = event.target.value;
                        })
                      }
                    />
                  </Field>
                  <div className="flex items-end gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      className="h-10 px-3"
                      aria-label="Move course up"
                      disabled={index === 0}
                      onClick={() =>
                        mutate((draft) => {
                          const courses = draft[branch].semesters[semesterIndex].courses;
                          [courses[index], courses[index - 1]] = [courses[index - 1], courses[index]];
                        })
                      }
                    >
                      ↑
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      className="h-10 px-3"
                      aria-label="Move course down"
                      disabled={index === semester.courses.length - 1}
                      onClick={() =>
                        mutate((draft) => {
                          const courses = draft[branch].semesters[semesterIndex].courses;
                          [courses[index], courses[index + 1]] = [courses[index + 1], courses[index]];
                        })
                      }
                    >
                      ↓
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="compact"
                      className="h-10 px-3.5 text-xs"
                      onClick={() =>
                        mutate((draft) => {
                          draft[branch].semesters[semesterIndex].courses.splice(index, 1);
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ),
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={!loaded || saving}
              aria-busy={saving || undefined}
              className="w-full compact:w-auto"
              onClick={() => void save()}
            >
              Save curriculum changes
            </Button>
            <StatusMessage text={message} />
          </div>
        </div>
      ) : (
        <StatusMessage text={message} tone={loaded ? "neutral" : "error"} />
      )}
    </Panel>
  );
}

const DATE_TYPES = [
  ["holiday", "Holiday"],
  ["break", "Break / vacation"],
  ["exam", "Exam"],
  ["registration", "Registration"],
  ["academic", "Academic date"],
  ["other", "Other"],
] as const;

interface DateForm {
  id: string;
  title: string;
  dateType: string;
  startsOn: string;
  endsOn: string;
  details: string;
  sourceUrl: string;
}
const EMPTY_DATE_FORM: DateForm = {
  id: "",
  title: "",
  dateType: "holiday",
  startsOn: "",
  endsOn: "",
  details: "",
  sourceUrl: "",
};

const dateLabel = formatIstIsoDayMonthYear;

export function DatesPanel() {
  const [confirm, confirmDialog] = useConfirm();
  const dates = useAdminQuery(["academic-dates"], fetchAcademicDatesAdmin);
  const [form, setForm] = useState<DateForm>(EMPTY_DATE_FORM);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvDatePreview | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);

  // PapaParse loads only on export/import use. Import previews first
  // and only ever inserts new dates — never overwrites or deletes.
  const exportCsv = async () => {
    const Papa = (await import("papaparse")).default;
    const csv = Papa.unparse(
      (dates.data ?? []).map((row) => ({
        title: row.title,
        date_type: row.date_type,
        starts_on: row.starts_on,
        ends_on: row.ends_on,
        details: row.details,
        source_url: row.source_url,
      })),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "thedayboard-academic-dates.csv";
    link.click();
    URL.revokeObjectURL(url);
  };
  const importCsv = async (file: File) => {
    const Papa = (await import("papaparse")).default;
    Papa.parse<Record<string, unknown>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (result) => setCsvPreview(validateCsvDateRows(result.data)),
      error: (error) => setMessage(`Could not read that CSV: ${error.message}`),
    });
  };
  const applyCsv = async () => {
    if (!csvPreview?.valid.length) return;
    if (
      !(await confirm(
        `Add ${csvPreview.valid.length} new date${csvPreview.valid.length === 1 ? "" : "s"}? Existing dates are not changed or deleted.`,
      ))
    )
      return;
    setCsvBusy(true);
    try {
      for (const row of csvPreview.valid) {
        await saveAcademicDate({
          title: row.title,
          dateType: row.dateType,
          startsOn: row.startsOn,
          endsOn: row.endsOn || null,
          details: row.details || null,
          sourceUrl: row.sourceUrl || null,
        });
      }
      setCsvPreview(null);
      setMessage(`Imported ${csvPreview.valid.length} dates.`);
      await dates.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Import failed partway — check the list.");
      await dates.refetch();
    } finally {
      setCsvBusy(false);
    }
  };

  const reset = () => {
    setForm(EMPTY_DATE_FORM);
    setMessage("");
  };

  const save = async () => {
    if (form.endsOn && form.endsOn < form.startsOn) {
      setMessage("The end date must be on or after the start date.");
      return;
    }
    if (form.sourceUrl.trim() && !/^https?:\/\//i.test(form.sourceUrl.trim())) {
      setMessage("Source links must start with https:// or http://.");
      return;
    }
    setSaving(true);
    setMessage("Saving…");
    try {
      await saveAcademicDate({
        id: form.id || undefined,
        title: form.title.trim(),
        dateType: form.dateType,
        startsOn: form.startsOn,
        endsOn: form.endsOn || null,
        details: form.details.trim() || null,
        sourceUrl: form.sourceUrl.trim() || null,
      });
      reset();
      setMessage("Date saved. Academics and the Dates planner now use the updated list.");
      await dates.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save date.");
    } finally {
      setSaving(false);
    }
  };

  const edit = (row: AcademicDateRow) => {
    setForm({
      id: row.id,
      title: row.title,
      dateType: row.date_type,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      details: row.details,
      sourceUrl: row.source_url,
    });
    setMessage("");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const remove = async (row: AcademicDateRow) => {
    if (!(await confirm("Delete this academic date?"))) return;
    setBusyId(row.id);
    try {
      await deleteAcademicDate(row.id);
      await dates.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not delete date.");
    } finally {
      setBusyId(null);
    }
  };

  const rows = useMemo(() => dates.data ?? [], [dates.data]);

  return (
    <Panel
      kicker="Academic calendar"
      title="Holidays & dates"
      blurb="Manage the shared dates shown in Academics and the Dates planner. Add the next year's holiday list here; both pages update from this data."
      actions={
        <RefreshButton
          fetching={dates.isFetching}
          label="Refresh list"
          onRefresh={() => void dates.refetch()}
        />
      }
    >
      <div className="grid gap-5">
        <form
          className="grid gap-4 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-4 shadow-depth-inner"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div>
            <h3 className="text-base font-extrabold tracking-tight text-cobalt-text">
              {form.id ? "Edit date" : "Add a date"}
            </h3>
            <p className="text-sm text-cobalt-muted">
              Use a single date or a date range for breaks, exams, and other events.
            </p>
          </div>
          <div className="grid gap-3 compact:grid-cols-2 wide:grid-cols-3">
            <Field label="Title">
              <Input
                value={form.title}
                maxLength={ADMIN_LIMITS.fieldMax.title}
                required
                placeholder="e.g. Republic Day"
                onChange={(event) => setForm({ ...form, title: event.target.value })}
              />
            </Field>
            <Field label="Type">
              <select
                className={selectClassName}
                value={form.dateType}
                onChange={(event) => setForm({ ...form, dateType: event.target.value })}
              >
                {DATE_TYPES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start date">
              <DatePickerField
                label="Start date"
                required
                value={form.startsOn}
                onChange={(startsOn) => setForm({ ...form, startsOn })}
              />
            </Field>
            <Field label="End date (optional)">
              <DatePickerField
                label="End date (optional)"
                value={form.endsOn}
                onChange={(endsOn) => setForm({ ...form, endsOn })}
              />
            </Field>
            <Field label="Details">
              <Input
                value={form.details}
                maxLength={ADMIN_LIMITS.fieldMax.details}
                placeholder="e.g. Subject to appearance of moon"
                onChange={(event) => setForm({ ...form, details: event.target.value })}
              />
            </Field>
            <Field label="Source link">
              <Input
                type="url"
                value={form.sourceUrl}
                maxLength={ADMIN_LIMITS.fieldMax.details}
                placeholder="https://... (optional)"
                onChange={(event) => setForm({ ...form, sourceUrl: event.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              disabled={saving}
              aria-busy={saving || undefined}
              className="w-full compact:w-auto"
            >
              {form.id ? "Update date" : "Save date"}
            </Button>
            {form.id ? (
              <Button type="button" variant="secondary" className="w-full compact:w-auto" onClick={reset}>
                Cancel edit
              </Button>
            ) : null}
            <StatusMessage text={message} />
          </div>
        </form>

        <div className="grid gap-3 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-4 shadow-depth-inner">
          <div>
            <h3 className="text-base font-extrabold tracking-tight text-cobalt-text">CSV import / export</h3>
            <p className="text-sm text-cobalt-muted">
              Columns: title, date_type, starts_on, ends_on, details, source_url. Import shows a preview first
              and only adds new dates — it never overwrites or deletes existing ones.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => void exportCsv()}>
              Export dates CSV
            </Button>
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-[image:var(--glass-fill)] px-5 text-sm font-extrabold shadow-depth-control hover:border-cobalt-cta">
              Choose CSV to import
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                aria-label="Choose CSV to import"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importCsv(file);
                  event.target.value = "";
                }}
              />
            </label>
          </div>
          {csvPreview ? (
            <div className="grid gap-2" aria-live="polite">
              <p className="text-sm font-bold">
                Preview: {csvPreview.valid.length} valid, {csvPreview.errors.length} with errors. Nothing is
                saved yet.
              </p>
              {csvPreview.valid.slice(0, 8).map((row) => (
                <p key={`${row.title}-${row.startsOn}`} className="text-sm text-cobalt-muted">
                  {row.startsOn} · {row.title} ({row.dateType})
                </p>
              ))}
              {csvPreview.valid.length > 8 ? (
                <p className="text-sm text-cobalt-muted">…and {csvPreview.valid.length - 8} more.</p>
              ) : null}
              {csvPreview.errors.map((error) => (
                <p key={`${error.row}-${error.message}`} className="text-sm font-semibold text-cobalt-error">
                  Row {error.row}: {error.message}
                </p>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={!csvPreview.valid.length || csvBusy}
                  onClick={() => void applyCsv()}
                >
                  {csvBusy ? "Importing…" : `Add ${csvPreview.valid.length} new dates`}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setCsvPreview(null)}>
                  Discard preview
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <Collapsible summary="Published dates" defaultOpen>
          <QueryState query={dates} loadingLabel="Loading dates…">
            {() =>
              rows.length === 0 ? (
                <p className="text-sm text-cobalt-muted">No academic dates yet.</p>
              ) : (
                <div className="grid gap-2">
                  {rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-border bg-cobalt-card px-4 py-3 shadow-depth-inner"
                    >
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-sm font-extrabold text-cobalt-text">
                          {row.title}
                          {row.source_url ? (
                            <>
                              {" "}
                              <a
                                href={row.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-bold text-cobalt-cta underline"
                              >
                                Source
                              </a>
                            </>
                          ) : null}
                        </strong>
                        <small className="block text-xs text-cobalt-muted">
                          {dateLabel(row.starts_on)}
                          {row.ends_on && row.ends_on !== row.starts_on ? ` – ${dateLabel(row.ends_on)}` : ""}
                          {" · "}
                          {row.date_type}
                          {row.details ? ` · ${row.details}` : ""}
                        </small>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          className="h-10 px-3.5 text-xs"
                          onClick={() => edit(row)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="compact"
                          className="h-10 px-3.5 text-xs"
                          disabled={busyId === row.id}
                          onClick={() => void remove(row)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            }
          </QueryState>
        </Collapsible>
      </div>
      {confirmDialog}
    </Panel>
  );
}
