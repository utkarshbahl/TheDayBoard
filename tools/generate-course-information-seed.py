"""Generate SQL updates for the course details extracted from the official CIF PDFs.

Run from the repository root with pypdf installed:
    python tools/generate-course-information-seed.py
"""

import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PDF_DIR = ROOT / "assets" / "course-information"
COURSE_IDS = {
    "BE Lab CIF.pdf": "basic-electronics-lab",
    "CIF_CODE.pdf": "calculus-ode",
    "CIF_DSA_NBA_2026.pdf": "data-structures-algorithms",
    "CLP_CIF.pdf": "classical-physics",
    "CSE111 Programming for Problem Solving CIF.pdf": "programming-problem-solving",
    "DISMAT CIF 2025-26.pdf": "discrete-mathematics",
    "DSY_CIF.pdf": "digital-systems",
    "EC111 Basic Electronics CIF.pdf": "basic-electronics",
    "HSS121_HVE (2025-26 II)_CIF.pdf": "value-education-ethics",
    "Linear algebra and Complex Analysis - CIF.pdf": "linear-algebra-complex-analysis",
    "TCE_CIF 2026.pdf": "technical-communication-english",
}


def clean(text):
    text = text.replace("â€“", "–").replace("â€”", "—").replace("â€™", "’")
    text = re.sub(r"\b\d+\s+LNMIIT Jaipur\b", " ", text, flags=re.I)
    text = re.sub(r"\d+\s*\|\s*P\s*a\s*g\s*e", " ", text, flags=re.I)
    text = re.sub(r"P\s*a\s*g\s*e\s*\|\s*\d+", " ", text, flags=re.I)
    text = re.sub(r"LNMIIT, Jaipur", " ", text, flags=re.I)
    text = re.sub(r"Department of (?:Electronics and Communication Engineering|Computer Science and Engineering|Computer Science & Engineering|Mathematics|Physics|Humanities and Social Sciences)", " ", text, flags=re.I)
    text = re.sub(r"The (?:Technical Communication in English \(HS111\)|Department of Humanities and Social Sciences|Department of Electronics and Communication Engineering|Department of Computer Science & Engineering)", " ", text, flags=re.I)
    text = re.sub(r"CSE Department,?|HSS Department,?|Physics Department,?|Mathematics Department,?|The LNMIIT Jaipur", " ", text, flags=re.I)
    text = re.sub(r"\b\d+\s+(?:The\s+)?(?:Technical Communication in English \(HS111\)|Department of Humanities and Social Sciences|Department of Electronics and Communication Engineering|Department of Computer Science & Engineering)\b", " ", text, flags=re.I)
    text = re.sub(r"\b\d+\s+of\s+\d+\b", " ", text, flags=re.I)
    text = re.sub(r"\b\d+\s+LNMIIT Jaipur\b", " ", text, flags=re.I)
    text = re.sub(r"\b\d+\s+The\s+(?:Technical Communication in English \(HS111\)|Department of Humanities and Social Sciences|Department of Electronics and Communication Engineering|Department of Computer Science & Engineering)", " ", text, flags=re.I)
    text = re.sub(r"\s+-\s*\d+\s*$", " ", text)
    text = re.sub(r"\s+-\s*\d+(?=\s+(?:Course|The|UNIT|Unit|Topics|Textbook|Reference|Evaluation|CO|NOTE|Last|Total|Other))", " ", text, flags=re.I)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+\d+\s+The$", "", text, flags=re.I)
    return text.lstrip(" .:-")


def first_match(text, patterns):
    matches = [re.search(pattern, text, re.I | re.S) for pattern in patterns]
    matches = [match for match in matches if match]
    return min(matches, key=lambda match: match.start()) if matches else None


def section(text, starts, ends, after=0, longest=False):
    start_matches = [match for pattern in starts if (match := re.search(pattern, text[after:], re.I))]
    if not start_matches:
        return ""
    heading = min(start_matches, key=lambda match: match.start())
    start = after + heading.end()
    end_matches = [match for pattern in ends if (match := re.search(pattern, text[start:], re.I))]
    end = start + min((match.start() for match in end_matches), default=len(text) - start)
    return clean(text[start:end])


def extract_outcomes(text):
    heading = first_match(text, [r"Course outcomes?\s*\(COs?\)\s*:", r"CO\s+Course outcome description"])
    if not heading:
        return [], 0
    topic_heading = first_match(text[heading.end():], [r"Course\s+(?:Chapters\s+)?Topics?", r"Contents", r"Textbook References?"])
    end = heading.end() + topic_heading.start() if topic_heading else len(text)
    body = text[heading.end():end]
    body = re.sub(r"^.*?Bloom.?s Level", "", body, flags=re.I | re.S)
    matches = list(re.finditer(r"CO\s*-?\s*(\d+)\s*", body, re.I))
    outcomes = []
    for index, match in enumerate(matches):
        stop = matches[index + 1].start() if index + 1 < len(matches) else len(body)
        outcome = clean(body[match.end():stop])
        outcome = re.sub(r"\s+[0-6]$", "", outcome)
        if outcome:
            outcomes.append(outcome)
    return outcomes, end


def sql_literal(value):
    return "'" + value.replace("'", "''") + "'"


def main():
    from pypdf import PdfReader

    updates = []
    for filename, course_id in COURSE_IDS.items():
        pdf_path = PDF_DIR / filename
        if not pdf_path.exists():
            raise SystemExit(f"Missing CIF PDF: {pdf_path}")
        raw = " ".join(page.extract_text() or "" for page in PdfReader(str(pdf_path)).pages)
        raw = clean(raw)
        objective_heading = re.search(r"Learning Objectives?\s*:", raw, re.I)
        objective_end = first_match(raw[objective_heading.end():], [r"Course outcomes?\s*\(COs?\)\s*:", r"CO\s+Course outcome description"]) if objective_heading else None
        objective = clean(raw[objective_heading.end():objective_heading.end() + objective_end.start()]) if objective_heading and objective_end else ""
        outcomes, outcomes_end = extract_outcomes(raw)
        topics = section(
            raw,
            [r"Course\s+Chapters\s+Topics", r"Course Topics?\s*:??", r"Contents\s*:??", r"Topics\s*:??"],
            [r"Textbook References?", r"Textbook references", r"Text\s*Books?\s*:", r"Reference Books?\s*:", r"Evaluation Methods", r"List of experiments", r"CO and PO Correlation", r"\*Please note", r"Total Study Hours"],
            outcomes_end,
        )
        if len(topics) < 100:
            topics = section(
                raw,
                [r"Topics\s+Lectu\s*re\s+Hour"],
                [r"Other Resources", r"Evaluation Methods", r"CO and PO Correlation", r"Textbook References?"],
            )
        topics = re.sub(r"\s+(UNIT\s*[-–]?\s*[IVX0-9]+\b)", r"\n\n\1", topics, flags=re.I)
        topics = re.sub(r"\s+((?:Unit|UNIT)[-\s]+[IVX0-9]+\b)", r"\n\n\1", topics, flags=re.I)
        topics = re.sub(r"\s+(\d+\.\d+(?:\.\d+)?)\s+", r"\n\1 ", topics)
        topics = re.sub(r"\s+(CO\s*-?\s*\d+)\b", r"\n\1", topics, flags=re.I)
        topics = re.sub(r"^(?:(?:Lab\s+sessions|Lecture|Lectu\s*re|L\+T|Topics)\s+(?:Hours?|re\s+Hour\s+s?)(?:\s+(?:CO|Associated|Mapping|Hours?))*|Topics\s+Lecture\s+Hours\s+CO\s+Mapping)\s*", "", topics, flags=re.I)
        references = section(
            raw,
            [r"Textbook References?\s*:??", r"Textbook references", r"Text\s*Books?\s*:", r"Reference Books?\s*:??"],
            [r"Evaluation Methods", r"Additional Resources", r"CO and PO Correlation", r"\*Please note", r"Topics\s+Lecture\s+Hours", r"Course Topics?"],
            longest=False,
        )
        values = [sql_literal(objective), sql_literal(json.dumps(outcomes, ensure_ascii=False)), sql_literal(topics), sql_literal(references), sql_literal(course_id)]
        updates.append(
            "update public.course_information set "
            f"learning_objective = {values[0]}, course_outcomes = {values[1]}::jsonb, "
            f"course_topics = {values[2]}, references_text = {values[3]}, updated_at = now() "
            f"where id = {values[4]};"
        )

    migration = ROOT / "database" / "migrations" / "supabase-migration-course-information.sql"
    sql = migration.read_text(encoding="utf-8")
    sql = sql.replace(
        "  term_label text not null default '',\n  cif_path text not null,",
        "  term_label text not null default '',\n  learning_objective text not null default '',\n  course_outcomes jsonb not null default '[]'::jsonb,\n  course_topics text not null default '',\n  references_text text not null default '',\n  cif_path text not null,",
    )
    if "add column if not exists learning_objective" not in sql:
        sql = sql.replace(
            "create index if not exists course_information_offerings_program_semester_idx",
            "alter table public.course_information\n"
            "  add column if not exists learning_objective text not null default '',\n"
            "  add column if not exists course_outcomes jsonb not null default '[]'::jsonb,\n"
            "  add column if not exists course_topics text not null default '',\n"
            "  add column if not exists references_text text not null default '';\n\n"
            "create index if not exists course_information_offerings_program_semester_idx",
        )
    begin_marker = "-- BEGIN GENERATED CIF DETAILS --"
    end_marker = "-- END GENERATED CIF DETAILS --"
    if begin_marker in sql and end_marker in sql:
        start = sql.index(begin_marker)
        end = sql.index(end_marker, start) + len(end_marker)
        sql = sql[:start] + sql[end:]
    generated = f"{begin_marker}\n" + "\n".join(updates) + f"\n{end_marker}\n\nnotify pgrst, 'reload schema';"
    sql = sql.replace("notify pgrst, 'reload schema';", generated)
    migration.write_text(sql, encoding="utf-8")
    print(f"Updated {migration.relative_to(ROOT)} with extracted CIF content.")


if __name__ == "__main__":
    main()
