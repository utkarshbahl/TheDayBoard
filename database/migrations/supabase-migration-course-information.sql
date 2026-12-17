-- Course Information catalog sourced from the supplied LNMIIT CIF documents.
-- Run once in Supabase SQL Editor. Course facts and program/semester placements
-- live in these tables so they can be maintained without editing frontend code.

create table if not exists public.course_information (
  id text primary key,
  course_code text not null,
  course_title text not null,
  credits numeric(5,2),
  course_type text not null default '',
  prerequisites text not null default '',
  total_contact_hours text not null default '',
  term_label text not null default '',
  learning_objective text not null default '',
  course_outcomes jsonb not null default '[]'::jsonb,
  course_topics text not null default '',
  references_text text not null default '',
  cif_path text not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.course_information_offerings (
  course_id text not null references public.course_information(id) on delete cascade,
  program_key text not null,
  semester smallint not null check (semester between 1 and 10),
  primary key (course_id, program_key, semester)
);

alter table public.course_information
  add column if not exists learning_objective text not null default '',
  add column if not exists course_outcomes jsonb not null default '[]'::jsonb,
  add column if not exists course_topics text not null default '',
  add column if not exists references_text text not null default '';

alter table public.course_information
  add column if not exists assessment_items jsonb not null default '[]'::jsonb,
  add column if not exists co_po_matrices text not null default '',
  add column if not exists complete_content text not null default '';

create index if not exists course_information_offerings_program_semester_idx
  on public.course_information_offerings(program_key, semester);

alter table public.course_information enable row level security;
alter table public.course_information_offerings enable row level security;
revoke all on public.course_information from anon, authenticated;
revoke all on public.course_information_offerings from anon, authenticated;
grant select on public.course_information, public.course_information_offerings to anon, authenticated;
grant insert, update, delete on public.course_information, public.course_information_offerings to authenticated;

drop policy if exists "Anyone can view active course information" on public.course_information;
create policy "Anyone can view active course information"
  on public.course_information for select to anon, authenticated using (is_active);
drop policy if exists "Admins manage course information" on public.course_information;
create policy "Admins manage course information"
  on public.course_information for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Anyone can view course information offerings" on public.course_information_offerings;
create policy "Anyone can view course information offerings"
  on public.course_information_offerings for select to anon, authenticated using (true);
drop policy if exists "Admins manage course information offerings" on public.course_information_offerings;
create policy "Admins manage course information offerings"
  on public.course_information_offerings for all to authenticated
  using ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((select auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

insert into public.course_information
  (id, course_code, course_title, credits, course_type, prerequisites, total_contact_hours, term_label, cif_path)
values
  ('basic-electronics-lab', 'EC111L', 'Basic Electronics Lab', 1.5, 'Institute Core', 'None', '42', 'Year 1 · Odd semester', '/assets/course-information/BE%20Lab%20CIF.pdf'),
  ('calculus-ode', 'MTH', 'Calculus and Ordinary Differential Equations', 4, 'Institute Core', 'None', '40 lecture + 12 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/CIF_CODE.pdf'),
  ('data-structures-algorithms', 'CSE 121', 'Data Structures and Algorithms', 4.5, 'Program Core', 'Programming for Problem Solving (PPS)', '40 lecture + 30 practical hours', 'Year 1 · Even semester', '/assets/course-information/CIF_DSA_NBA_2026.pdf'),
  ('classical-physics', 'Phy 102', 'Classical Physics', 4, 'Core Course', 'Not specified', '40 lecture + 12 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/CLP_CIF.pdf'),
  ('programming-problem-solving', 'CSE 111', 'Programming for Problem Solving', 4.5, 'ESC', 'Nil', '40 theory + 30 lab hours', 'Year 1 · Odd semester', '/assets/course-information/CSE111%20Programming%20for%20Problem%20Solving%20CIF.pdf'),
  ('discrete-mathematics', 'CSE 219', 'Discrete Mathematics', 3, 'Institute Core', 'NA', '40 hours', 'Year 1 · Even semester', '/assets/course-information/DISMAT%20CIF%202025-26.pdf'),
  ('digital-systems', 'CSE-111', 'Digital Systems', 4, 'Program Core', 'Nil', '40 theory + 24 lab hours', 'Year 1 · Even semester', '/assets/course-information/DSY_CIF.pdf'),
  ('basic-electronics', 'EC111', 'Basic Electronics', 4, 'Program Core', 'Nil', '40 lecture + 16 tutorial hours', 'Year 1 · Odd semester', '/assets/course-information/EC111%20Basic%20Electronics%20CIF.pdf'),
  ('value-education-ethics', 'HSS121', 'Value Education and Ethics', 3, 'Core', 'NA', '40 hours', 'Year 1 · Even semester', '/assets/course-information/HSS121_HVE%20%282025-26%20II%29_CIF.pdf'),
  ('linear-algebra-complex-analysis', 'MTH', 'Linear Algebra and Complex Analysis', 4, 'Institute Core', 'Calculus and Ordinary Differential Equations', '40 lecture + 12 tutorial hours', 'Year 1 · Even semester', '/assets/course-information/Linear%20algebra%20and%20Complex%20Analysis%20-%20CIF.pdf'),
  ('technical-communication-english', 'HS111', 'Technical Communication in English', 3, 'Institute Core', 'None', '40 lecture hours', 'Year 1 · Odd semester', '/assets/course-information/TCE_CIF%202026.pdf')
on conflict (id) do update set
  course_code = excluded.course_code,
  course_title = excluded.course_title,
  credits = excluded.credits,
  course_type = excluded.course_type,
  prerequisites = excluded.prerequisites,
  total_contact_hours = excluded.total_contact_hours,
  term_label = excluded.term_label,
  cif_path = excluded.cif_path,
  updated_at = now();

with offerings(course_id, semester, program_keys) as (
  values
    ('basic-electronics-lab', 1, array['ECE']::text[]),
    ('calculus-ode', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('data-structures-algorithms', 2, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('classical-physics', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('programming-problem-solving', 1, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('discrete-mathematics', 2, array['CSE']::text[]),
    ('digital-systems', 2, array['CSE','CCE','DUAL CSE']::text[]),
    ('basic-electronics', 1, array['CSE','CCE','ECE','MME','DUAL CSE','DUAL ECE']::text[]),
    ('value-education-ethics', 2, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('linear-algebra-complex-analysis', 2, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[]),
    ('technical-communication-english', 1, array['CSE','CCE','ECE','MME','AI','AI-DS','DUAL CSE','DUAL ECE']::text[])
)
insert into public.course_information_offerings(course_id, program_key, semester)
select offering.course_id, program_key, offering.semester
from offerings offering
cross join lateral unnest(offering.program_keys) as program(program_key)
on conflict do nothing;

-- Correct previously published curriculum codes to the supplied CIF versions.
do $curriculum_code_update$
declare
  current_data jsonb;
  updated_data jsonb;
begin
  select value::jsonb into current_data
  from public.site_settings where key = 'curriculum_data';
  if current_data is null or jsonb_typeof(current_data) <> 'object' or current_data = '{}'::jsonb then return; end if;

  select jsonb_object_agg(branch.key, jsonb_set(branch.value, '{semesters}', coalesce(semesters.value, '[]'::jsonb)))
  into updated_data
  from jsonb_each(current_data) as branch(key, value)
  cross join lateral (
    select jsonb_agg(
      jsonb_set(semester.value, '{courses}', coalesce(courses.value, '[]'::jsonb))
      order by semester.ordinality
    ) as value
    from jsonb_array_elements(branch.value -> 'semesters') with ordinality as semester(value, ordinality)
    cross join lateral (
      select jsonb_agg(
        case
          when course.value ->> 'course' = 'Classical Physics' then jsonb_set(course.value, '{code}', to_jsonb('Phy 102'::text), true)
          when course.value ->> 'course' = 'Calculus and Ordinary Differential Equations' then jsonb_set(course.value, '{code}', to_jsonb('MTH'::text), true)
          when course.value ->> 'course' = 'Programming for Problem Solving' then jsonb_set(course.value, '{code}', to_jsonb('CSE 111'::text), true)
          when course.value ->> 'course' = 'Data Structures and Algorithms' then jsonb_set(course.value, '{code}', to_jsonb('CSE 121'::text), true)
          when course.value ->> 'course' = 'Discrete Mathematics' then jsonb_set(course.value, '{code}', to_jsonb('CSE 219'::text), true)
          when course.value ->> 'course' = 'Digital Systems' then jsonb_set(course.value, '{code}', to_jsonb('CSE-111'::text), true)
          when course.value ->> 'course' = 'Human Values and Ethics' then jsonb_set(course.value, '{code}', to_jsonb('HSS121'::text), true)
          when course.value ->> 'course' = 'Linear Algebra and Complex Analysis' then jsonb_set(course.value, '{code}', to_jsonb('MTH'::text), true)
          else course.value
        end order by course.ordinality
      ) as value
      from jsonb_array_elements(semester.value -> 'courses') with ordinality as course(value, ordinality)
    ) courses
  ) semesters;

  if updated_data is not null then
    update public.site_settings set value = updated_data::text where key = 'curriculum_data';
  end if;
end;
$curriculum_code_update$;













-- BEGIN GENERATED CIF DETAILS --
update public.course_information set learning_objective = 'The objective of the course is that the students would appreciate the significance of signal processing in different applications. Understand and apply different Network analysis theorems to analyse and design the circuits. They would be able to apply the theoretical knowledge in practical lab experiments and verify the hypotheses. They would be able to analyze the time and frequency domain characteristics of the system, compile the different building blocks in digital electronics using logic gates and implement simple logic functions using basic universal gates.', course_outcomes = '["Analyze the network theorems in an electrical circuit", "Understand the operation of RLC circuits.", "Analyze basic amplifier configurations using IC741.", "Design basic analog filter circuits using IC741.", "Recognize different logic and universal gates.", "Design basic combinational and sequential circuits."]'::jsonb, course_topics = 'UNIT – I (Networks) 3 9
1.1 To analyze and design a resistive network 1
1.2 To analyze and study the time response of RC and RL circuits 1
1.3 To analyze and study the frequency response of RC and RL circuit 1

UNIT – II (Operational Amplifiers) 3 9
2.1 To design and analyze inverting and non-inverting mode amplifier using Operational amplifier (IC741). 1
2.2 To analyze and design adder and scaling amplifier using IC741. 1
2.3 To analyze and design a band pass circuit. 1

UNIT – III (Digital Circuits) 3 9
3.1 To study and analyze the basic logic gate and universal gate 1
3.2 To analyze and design digital circuits used for performing basic arithmetic operation as addition and subtraction 1
3.3 To analyze and design Sequential Circuits (Flip Flops and latches). 1', references_text = 'Text Books: 1. Microelectronic Circuits, Sedra and Smith, Oxford University Press. 2. Linear Circuits Analysis and Synthesis, A. Ramkalyan, Oxford University Press, 2005. 3. Basic Circuit Analysis, D. R. Cunningham and J. A. Stuller, Jaico Publishing House, Mumbai, 1996. Reference books: 1. Digital Integrated Electronics, Herbert Taub and Donald Schilling, McGraw Hill, New York, 1977.', assessment_items = '[{"item": "In Lab Performance Spot Evaluation (10) Lab Report(5)", "weightage": "15", "course_outcomes": "CO 1 to CO 6"}, {"item": "Lab Quiz 1", "weightage": "15", "course_outcomes": "CO 1, CO 2"}, {"item": "Lab Quiz 2", "weightage": "15", "course_outcomes": "CO 3, CO 4"}, {"item": "Lab Quiz 3", "weightage": "15", "course_outcomes": "CO 5 , CO 6"}, {"item": "Final Viva On Moodle (All experiments)", "weightage": "20", "course_outcomes": "CO 1 to CO 6"}, {"item": "Final Exam In Lab Exam (One Experiment) 2 | P a g e PAGE 3", "weightage": "20", "course_outcomes": "CO 1 to CO 6"}]'::jsonb, co_po_matrices = 'CO and PO Correl              ation Matrix
     CO       PO1      PO2       PO3       PO4       PO5      PO6       PO7       PO8      PO9       PO10       PO11       PO12       PSO1        PSO2       PSO3

    CO1         3         3        1                   3                                     2          1                     3          3           1

    CO2         3         3        1                   3                                     2          1                     3          3           1

    CO3         3         2        1                   3                                     2          1                     3          3           1

    CO4         3         3        3         2         3                                     2          1                     3          3           2          2

    CO5         3         3        1                   3                                     2          1                     3          3           1

    CO6         3         3        3         2         3                                     2          1                     3          3           2          2















































                                                                                                                                                         3 | P a g e', complete_content = 'PAGE 1
                                  The LNMIIT, Jaipur
            Department of Electronics and                       Communication
              Engineering Basic Electronics Lab (EC                           -111L)

   Programme:            Course Title:                                                                    Course Code:
   B. Tech. (ECE)        Basic Electronics Lab                                                            EC111L

   Type of Course:       Prerequisites:                                                                   Total Contact Hours:
   Institute Core        None                                                                             42

   Year/Semester:        Lecture Hrs./Week:        Tutorial Hrs./Week:         Practical Hrs./Week:       Credits:
   1/Odd                 0                         0                           3                          1.5



Learning Objective:
The objective of the course is that the students would appreciate the significance of signal processing in different
applications. Understand and apply different Network analysis theorems to analyse and design the circuits. They
would be able to apply the theoretical knowledge in practical lab experiments and verify the hypotheses. They
would  be  able  to  analyze  the  time  and  frequency  domain  characteristics  of  the system,  compile                the  different
building blocks in digital electronics using logic gates and implement simple logic functions using basic universal
gates.
Course outcomes (COs):
   On completion of this course, the students will have the ability to:                                       Bloom’s Level

    CO-1       Analyze the network theorems in an electrical circuit                                                    4

    CO-2       Understand the operation of  RLC circuits.                                                               2

    CO-3       Analyze basic amplifier configurations using IC741.                                                      4

    CO-4       Design basic analog filter circuits using IC741.                                                         6

    CO-5       Recognize different logic and universal gates.                                                           2

    CO-6       Design basic combinational and sequential circuits.                                                      6


                                           Course Topics                                                         Lab        Hours
                                                                                                               sessions

   UNIT – I (Networks)                                                                                             3           9

   1.1 To analyze and design a resistive network                                                                   1

   1.2 To analyze and study the time response of RC and RL circuits                                                1

   1.3 To analyze and study the frequency response of RC and RL circuit                                            1



   UNIT – II (Operational Amplifiers)                                                                              3           9

                                                                                                                          1 | P a g e


PAGE 2
   2.1 To design and analyze inverting and non           -inverting mode amplifier using                            1
   Operational amplifier (IC741).

   2.2 To analyze and design adder and scaling amplifier using IC741.                                               1

   2.3 To analyze and design a band pass circuit.                                                                   1



   UNIT – III (Digital Circuits)                                                                                    3           9

   3.1 To study and analyze the basic logic gate and universal gate                                                 1

   3.2   To  analyze  and  design  digital  circuits  used  for  performing  basic  arithmetic                      1
   operation as addition and subtraction

   3.3 To analyze and design Sequential Circuits (Flip Flops and latches).                                          1

Textbook References:
Text Books:
1. Microelectronic Circuits,          Sedra and Smith, Oxford University Press                .
2. Linear Circuits Analysis and Synthesis,              A. Ramkalyan, Oxford University Press, 2005.                    3. Basic
Circuit Analysis     , D. R. Cunningham and J. A. Stuller, Jaico Publishing House, Mumbai, 1996.
Reference books:
1. Digital Integrated Electronics          , Herbert Taub and Donald Schilling, McGraw Hill, New York, 1977.
Additional Resources:
1. http://www.nptel.ac.in/courses/Webcourse             -contents/IIT-ROORKEE/BASIC
ELECTRONICS/home_page.htm
2. http://nptel.ac.in/video.php?subjectId=117103063

Evaluation Methods:
                                        Components                                         Weightage                     CO Mapping

        In Lab Performance                      Spot Evaluation (10)                            15           CO 1 to CO 6

                                               Lab Report(5)

        Lab Quiz 1                                                                              15                 CO 1, CO 2

        Lab Quiz 2                                                                              15                 CO 3, CO 4

        Lab Quiz 3                                                                              15                 CO 5 , CO 6

        Final Viva                             On Moodle (All experiments)                      20                CO 1 to CO 6

        Final Exam                              In Lab Exam (One Experiment)                    20                CO 1 to CO 6


*Please  note,  as  per  the  existing  institute’s  attendance  policy  the  student  should  have  a  minimum  of  75%
attendance.   Students   who   fail   to   attend   a   minimum   of   75%   lectures   will   be   debarred   from   the   End
Term/Final/Comprehensive examination.


                                                                                                                            2 | P a g e


PAGE 3
CO and PO Correl              ation Matrix
     CO       PO1      PO2       PO3       PO4       PO5      PO6       PO7       PO8      PO9       PO10       PO11       PO12       PSO1        PSO2       PSO3

    CO1         3         3        1                   3                                     2          1                     3          3           1

    CO2         3         3        1                   3                                     2          1                     3          3           1

    CO3         3         2        1                   3                                     2          1                     3          3           1

    CO4         3         3        3         2         3                                     2          1                     3          3           2          2

    CO5         3         3        1                   3                                     2          1                     3          3           1

    CO6         3         3        3         2         3                                     2          1                     3          3           2          2















































                                                                                                                                                         3 | P a g e', updated_at = now() where id = 'basic-electronics-lab';
update public.course_information set learning_objective = 'The main purpose of this course is to provide students with the fundamental concepts of calculus, ordinary differential equations, and their applications, which would enable them to devise engineering solutions for given real-world situations they may encounter in their profession. This course provides students with the necessary mathematical tools to solve analytical problems adequately. This course also focuses on understanding the behaviors of solutions of differential equations, which is essential to several topics in contemporary science and engineering. Different techniques like Laplace transform, Fourier series, and Integrals for solving ODEs and their applications will be covered in this course.', course_outcomes = '["Describe the convergence of a sequence and series.", "Investigate the fundamental concepts of multivariable calculus.", "Illustrate different techniques of multiple integrals and their applications.", "Analyze the qualitative behavior of solutions of differential equations and find the analytical solutions of linear differential equations.", "Applying the Laplace transform to solve ordinary differential equations and understand the concepts of Fourier series and Integrals."]'::jsonb, course_topics = 'UNIT – I (Sequence and Series) 6
CO1
1.1 Convergence of a sequence, Sandwich theorem, Monotone sequences, convergent sequence of bounded sequences, Ratio test for sequences. 3
1.2 Infinite Series, Integral Test, Comparison Test, Absolute convergence, Comparison test, Ratio test, Root Test, Alternating Series, and Conditional Convergence 3

UNIT – II (Multivariable Differential Calculus) 9
CO2
2.1 Functions of several variables, Limits and Continuity, Partial derivatives, differentiability, Chain rule, Directional Derivatives, and Gradient Vectors. 7
2.2 Extreme values and Saddle Points, Lagrange Multipliers. 2

UNIT-III (Multiple Integrals & Applications) 5
CO3
3.1 Double integral, Fubini’s theorem, Area by Double Integral, Double Integrals in Polar forms, Triple Integral, change of variable in a double integral, special case: Polar coordinates, Triple integral, Change of variables in a triple integral, Special cases: Cylindrical and Spherical coordinates. 3
3.2 Surfaces and Area, Surface integral 2

Unit IV (First and Second Order Ordinary Differential Equations) 12
CO4
4.1 First order ODE: Picard''s Existence and uniqueness Theorem for first order IVP, Picard’s iteration methods. 2
4.2 Second order ODE: General solution of 2nd order linear ODE, linearly dependent (LD) and independent (LI) solutions, Fundamental system, Wronskian, use of known solution to determine another LI solution, reduction of order, Second Order equations with Constant Coefficients, Euler-Cauchy Equations. Non-Homogeneous Equations: Variation of Parameters 7
4.3 Qualitative behavior of solutions of second order ODE, reduction to normal form, Oscillations, and Sturm separation Theorem, Sturm comparison Theorem.

Unit V (Laplace Transform (LT) and Fourier Series) 8
CO5
5.1 Laplace transform and its Existence, Inverse LT, Linearity, s-Shifting, Transforms of Derivatives and Integrals, Unit Step Function, t-Shifting, Impulses, Dirac''s Delta Function, Convolution, Integral Equations, Differentiation and Integration of Transforms. Applications to ODEs. 5
5.2 Fourier coefficients, Fourier Series and its Existence, Even and Odd Functions: Sine and Cosine series, Half-Range Expansions, Extension to arbitrary intervals, Fourier Integrals. 3 NOTE: 1. Send your queries to your respective course instructor, if any. 2. In case of missing the exam due to medical conditions, inform the instructor as soon as possible and submit the original Institute’s RMO certificate for the same to consider your request for makeup exam within three days of joining back.', references_text = 'Textbook: 1. Hass, Heil, Bogacki, and Weir, “Thomas’ Calculus, Early Transcendental” 15th Edition. 2. Erwin Kreyszig, Advanced Engineering Mathematics, 9th edition, Wiley Publishers. 3. George F. Simmons, Steven G. Krantz, Differential Equations: Theory, Technique and Practice, Tata McGraw-Hill Education. Reference Books: 1. Robert G. Bartle and Donald R. Sherbert, “Introduction to Real Analysis”, Wiley. 2. Sudhir R. Ghorpade and Balmohan V. Limaye, “A Course in Multivariable Calculus and Analysis”, Springer 3. Dennis-G-Zill, Advanced Engineering Mathematics, Jones and Bartlett learning.', assessment_items = '[{"item": "Quiz1", "weightage": "10", "course_outcomes": "CO1, CO2"}, {"item": "Quiz 2", "weightage": "10", "course_outcomes": "CO4"}, {"item": "Midterm", "weightage": "30", "course_outcomes": "CO1, CO2, CO3"}, {"item": "Final Examination PAGE 4", "weightage": "50", "course_outcomes": "CO1, CO2, CO3, CO4, CO5"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix

  CO          PO1          PO2         PO3          PO4          PO5          PO6         PO7          PO8          PO9          PO10           PO11          PO12
 CO1            2            2
 CO2            3            3
 CO3            3            3
 CO4            3            3
 CO5            3            3
      1-    Low; 2- Medium; 3- Strong', complete_content = 'PAGE 1
                                            LNMIIT, Jaipur
                                Department of Mathematics




Programme:                 Course Title:       Calculus and Ordinary Differential Equations                                   Course Code:
B. Tech. (All                                                                                                                 MTH
programme)
Type of Course:            Prerequisites: None                                                                                Total Contact Hours:
Program:                                                                                                                      40L + 12 T
Institute Core
Year/Semester:             Lecture Hrs/Week:               Tutorial Hrs/Week:               Practical Hrs/Week:               Credits:
1/Odd                      3                               1                                0                                 4

Learning Objective:
        The main purpose of this course is to provide students with the fundamental concepts of
        calculus, ordinary differential equations, and their applications, which would enable them
        to devise engineering solutions for given real-world situations they may encounter in their
        profession. This course provides students with the necessary mathematical tools to solve
        analytical problems adequately. This course also focuses on understanding the behaviors
        of solutions of differential equations, which is essential to several topics in contemporary
        science and engineering. Different techniques like Laplace transform, Fourier series, and
        Integrals for solving ODEs and their applications will be covered in this course.



Course outcomes (COs):
On completion of this course, the students will have the ability to:                                                                  Bloom’s Level
 CO1          Describe the convergence of                     a sequence and series.                                                             2

 CO2          Investigate         the fundamental concepts of multivariable calculus.                                                            4

 CO3          Illustrate   different   techniques   of   multiple   integrals   and   their                                                      4
              applications.
 CO4          Analyze        the qualitative behavior of solutions of differential equations                                                     4
              and find the analytical solutions of linear differential equations.
 CO5          Applying           the   Laplace   transform   to   solve   ordinary   differential                                                3
              equations and understand the concepts of Fourier series and Integrals.





                                          Mathematics Department, LNMIIT Jaipur                                                     Page    | 1-3


PAGE 2
                                                  LNMIIT, Jaipur
                                      Department of Mathematics






                                                           Course Topics                                                                        Lecture Hours
    UNIT – I (Sequence and Series)                                                                                                                  6
    1.1 Convergence of a sequence, Sandwich  theorem, Monotone sequences,                                                                           3            CO1
    convergent sequence of bounded                           sequences        , Ratio test for sequences.
     1.2 Infinite Series, Integral Test, Comparison Test, Absolute convergence,                                                                     3
    Comparison test, Ratio test, Root Test, Alternating Series, and Conditional
    Convergence

    UNIT – II (Multivariable Differential Calculus                               )                                                                  9

    2.1 Functions of several variables, Limits and Continuity, Partial derivatives,                                                                 7            CO2
    differentiability, Chain rule, Directional Derivatives, and Gradient Vectors.
    2.2 Extreme values and Saddle Points, Lagrange Multipliers.                                                                                     2

    UNIT-III (Multiple Integrals & Applications)                                                                                                    5
    3.1   Double integral, Fubini’s theorem, Area by Double Integral, Double
    Integrals  in  Polar  forms,  Triple  Integral,  change  of  variable  in  a  double                                                            3            CO3
    integral, special case: Polar coordinates, Triple integral, Change of variables
    in a triple integral, Special                 cases: Cylindrical and Spherical coordinates.
    3.2 Surfaces and Area, Surface integral                                                                                                         2

    Unit IV (First and Second Order Ordinary Differential Equations)                                                                               12
         4.1    First order ODE: Picard''s Existence and uniqueness Theorem for                                                                      2            CO4
    first order IVP, Picard’s iteration methods.
    4.2 Second order ODE: General solution of 2nd order linear ODE, linearly
    dependent   (LD)  and  independent   (LI)  solutions,  Fundamental  system,
    Wronskian,  use  of  known  solution  to  determine  another  LI  solution,                                                                     7
    reduction  of  order,  Second  Order  equations  with  Constant  Coefficients,
    Euler-Cauchy   Equations.   Non-Homogeneous   Equations:   Variation   of
    Parameters
    4.3  Qualitative  behavior  of  solutions  of  second  order  ODE,  reduction  to                                                               3
    normal form, Oscillations, and Sturm separation Theorem, Sturm comparison


                                                Mathematics Department, LNMIIT Jaipur                                                          Page     | 2-3


PAGE 3
                                            LNMIIT, Jaipur
                                Department of Mathematics



Theorem.

Unit V (Laplace Transform (LT) and Fourier Series)                                                                                        8
5.1 Laplace transform and its Existence, Inverse LT, Linearity, s-Shifting,
Transforms  of  Derivatives  and  Integrals,  Unit  Step  Function,  t-Shifting,                                                          5
Impulses,    Dirac''s    Delta    Function,    Convolution,    Integral    Equations,                                                                   CO5
Differentiation and Integration of Trans                        forms. Applications to ODEs.
5.2  Fourier  coefficients,  Fourier  Series  and  its  Existence,  Even  and  Odd                                                        3
Functions:  Sine  and  Cosine  series,  Half-Range  Expansions,  Extension  to
arbitrary intervals, Fourier Integrals.

NOTE: 1.        Send your queries to your respective course instructor, if any.
             2. In case of missing the exam due to medical conditions, inform the instructor as soon as
             possible and submit the original Institute’s RMO certificate for the same to consider your request
             for makeup exam within three days of joining back.

Textbook References:
Textbook:
      1.    Hass, Heil, Bogacki, and Weir,                 “Thomas’ Calculus, Early Transcendental”                               15th Edition.
      2.    Erwin Kreyszig,          Advanced Engineering Mathematics                          , 9 th edition, Wiley Publishers.
      3.    George F. Simmons,                Steven G. Krantz, Differential Equations: Theory, Technique and
            Practice     , Tata McGraw-Hill Education.

Reference Books:

      1.    Robert G. Bartle and Donald R. Sherbert,                            “Introduction to Real Analysis”                       , Wiley.
      2.    Sudhir R. Ghorpade and Balmohan V. Limaye, “                                    A Course in Multivariable Calculus
            and Analysis          ”, Springer
      3.    Dennis-G-Zill, Advanced Engineering Mathematics, Jones and Bartlett learning.

Additional Resources:

                                     Evaluation Method
Item                                                  Weightage (%)                                         Associated COs
Quiz1                                                 10                                                    CO1, CO2
Quiz 2                                                10                                                    CO4
Midterm                                               30                                                    CO1, CO2, CO3
Final Examination                                     50                                                    CO1, CO2, CO3, CO4, CO5





                                          Mathematics Department, LNMIIT Jaipur                                                      Page     | 3-3


PAGE 4
                                               LNMIIT, Jaipur
                                  Department of Mathematics



CO and PO Correlation Matrix

  CO          PO1          PO2         PO3          PO4          PO5          PO6         PO7          PO8          PO9          PO10           PO11          PO12
 CO1            2            2
 CO2            3            3
 CO3            3            3
 CO4            3            3
 CO5            3            3
      1-    Low; 2- Medium; 3- Strong

Prepared By:

Updated by:







































                                             Mathematics Department, LNMIIT Jaipur                                                          Page      | 4-3', updated_at = now() where id = 'calculus-ode';
update public.course_information set learning_objective = 'The choice of data structures and algorithms impact the design and performance of programs. This course aims at teaching the students to choose the appropriate data structures and algorithms to design and implement applications. It also discusses systematic ways for solving problems using efficient and effective data-structures of organizing in-memory data. Specifically, it discusses how to solve problems using data structures such as linear lists, stacks, queues, hash tables, binary trees, heaps, multi-way trees, and search trees. Also, it discusses basic algorithms for solving problems related to trees and graphs including spanning trees, node connectivity, graph traversals and shortest paths.', course_outcomes = '["Understand the basic idea of Data structures and Algorithms and the concept of time complexity.", "Explain the structures properties and operations of Stacks and Queues.", "Define and explain the structure, properties, and operations on basic Lists data structures.", "Define Graph data structure, its properties, and operations. Apply them on solving related problems.", "Define basic Tree data structure, its properties, and operations. Apply them on solving related problems."]'::jsonb, course_topics = 'UNIT – I (Introduction)
1.1 Introduction to data structures, Abstract data types, Arrays. 2
CO 1
1.2 Introduction to algorithms, Time and Space complexity of algorithms, asymptotic analysis, big O and other notations, importance of efficient algorithms, program performance measurement. 3

UNIT – II (Linear Lists)
2.1 Sequential and Linked representations, comparison of insertion, deletion and search operations for sequential and linked representation, singly linked lists, 7
CO -3 doubly linked lists, circular lists.

UNIT – III (Stacks and Queues)
3.1 Stacks and Queues disciplines: sequential and linked implementations. Applications of stack: Parenthesis/brackets matching, Expression conversion, Expression evaluation. Queues and Circular Queues: concepts and implementation. 4
CO 2

UNIT-IV (Hashing)
4.1 Search efficiency in lists; hashing as a search structure, hash table, collision avoidance, open addressing, probing. 2
CO 3

UNIT-V (Graphs and Graph algorithms)
5.1 Definition, terminology, directed and undirected graphs, properties, representation – adjacency matrix and linked adjacency chains. 3
CO
45.2 Graph traversal algorithms, Spanning trees (Prim’s algorithm), Shortest path algorithms (Dijkstra’s algorithm), Topological sorting (using DFS). 5

UNIT-VI (Trees and Tree algorithms)
6.1 Binary trees and their properties, terminology, sequential and linked implementations, and tree traversal. 2
CO 5
6.2 Binary search trees, search efficiency, insertion and deletion operations, traversal operations, importance of balancing. 2
6.3 AVL trees, searching insertion and deletions in AVL trees, comparison with AVL trees, search insert and delete operations. 4
6.4 Heaps as priority queues, heap implementation, insertion and deletion operations, heap sort. 4
6.5 2-3-way search trees, Search, Insert and Delete operations. 2 Lab Experiments Topic CO Mapping Hours 1. Review: Structures and Pointers
CO1 2 2. Implementation of Linked Lists, its types
CO2 4 (2 LAB SESSION) 3. Implementation of Stack, associated applications
CO1 4 (2 LAB SESSION) 4. Implementation of circular queue, associated applications
CO1 2 5. Implementation of tree, associated operations
CO5 2 6. Implementation of heaps, related applications
CO5 2 7. Implementation of graphs, associated operations and applications
CO4 4 (2 LAB SESSION) 10 LAB SESSIONS LNMIIT Jaipur', references_text = '(IEEE format): Text Books: 1. Aho A.V., J.E. Hopcroft, J.D. Ullman, Data Structures and algorithms, Pearson, 1983. Reference books: 1. Robert L. Kruse, Bruce P. Leung, Clovis L. Tondo, Data Structures and Program Design In C (2nd Edition), Prentice Hall, 1996. 2. Ellis Horowitz, Sartaj Sahni, Fundamentals of Data Structures, (9th edition), Computer Science Press, 1988. 3. Niklaus Wirth, Algorithms + Data Structures = Programs, Prentice-Hall Series in Automatic Computation, 1986. 4. Aaron M. Tenenbaum, Y. Langsam, Moshe J. Augenstein, Data Structures Using C., PHI Learning, 2009. Evaluation Method Item Weightage (%) Quizzes 10 Mid term 25 End term 40 Lab mid term 10 Lab End Term 15', assessment_items = '[{"item": "Quizzes", "weightage": "10", "course_outcomes": ""}, {"item": "Mid term", "weightage": "25", "course_outcomes": ""}, {"item": "End term", "weightage": "40", "course_outcomes": ""}, {"item": "Lab mid term", "weightage": "10", "course_outcomes": ""}, {"item": "Lab End Term *", "weightage": "15", "course_outcomes": ""}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix

CO      PO     PO     PO     PO     PO      PO     PO     PO     PO     PO1      PO1     PO1     PSO      PSO     PSO
         1      2      3      4      5       6      7      8      9       0       1        2       1        2       3
CO       3      2      1      3                                                                    3
 1
CO       3      2      1      3                                                                    3
 2
CO       3      2      1      3                                                                    3
 3
CO       3      2      1      3                                                                    3
 4
CO       3      2      1      3                                                                    3
 5


Last Updated On:



                                    CSE Department, LNMIIT Jaipur                                Page | 3-3

PAGE 4
                           LNMIIT, Jaipur
       Department of Computer Science & Engineering', complete_content = 'PAGE 1
                                   LNMIIT, Jaipur
         Department of Computer Science & Engineering




Programme:            Course Title:                                                                  Course Code:
B. Tech.: CSE,        Data Structures and Algorithms                                                 CSE 121
ECE, MME &
CCE.
Type of Course:       Prerequisites: Programming for Problem Solving (PPS)                           Total Contact Hours:
Program Core                                                                                         40+30=70
Year/Semester:        Lecture Hrs/Week:         Tutorial Hrs/Week:        Practical Hrs/Week:        Credits:
1/Even                3                         0                         3                          4.5


Learning Objectives:
The choice of data structures and algorithms impact the design and performance of programs. This course
aims   at teaching   the  students    to choose    the  appropriate    data  structures   and   algorithms    to design   and
implement     applications.    It also  discusses    systematic    ways    for  solving   problems     using   efficient  and
effective data-structures of organizing in-memory data. Specifically, it discusses how to solve problems
using data structures such as linear lists, stacks, queues, hash tables, binary trees, heaps, multi-way trees,
and  search   trees.  Also,  it discusses    basic  algorithms    for  solving   problems    related   to trees  and   graphs
including spanning trees, node connectivity, graph traversals and shortest paths.

Course outcomes (COs):
On completion of this course, the students will have the ability to:                                        Bloom’s Level
CO-1       Understand the basic idea of Data structures and Algorithms and the                                       2
           concept of time complexity.
 CO2       Explain the structures properties and operations of Stacks and Queues.                                    2
CO-3       Define and explain the structure, properties, and operations on basic Lists                               2
           data structures.
CO-4       Define Graph data structure, its properties, and operations. Apply them on                                3
           solving related problems.
CO-5       Define basic Tree data structure, its properties, and operations. Apply them                              3
           on solving related problems.


                                           Course Topics                                                    Lecture      CO
                                                                                                             Hours
UNIT – I (Introduction)
    1.1  Introduction to data structures, Abstract data types, Arrays.                                          2
    1.2  Introduction     to   algorithms,    Time     and   Space    complexity      of   algorithms,                   CO
         asymptotic     analysis,    big  O   and    other   notations,   importance      of  efficient         3        1
         algorithms, program performance measurement.
UNIT – II (Linear Lists)
    2.1  Sequential and Linked representations, comparison of insertion, deletion and                           7        CO
         search operations for sequential and linked representation, singly linked lists,                                3



                                      CSE Department, LNMIIT Jaipur                                    Page | 1-3

PAGE 2
                                   LNMIIT, Jaipur
         Department of Computer Science & Engineering



         doubly linked lists, circular lists.
UNIT – III (Stacks and Queues)
    3.1  Stacks    and    Queues     disciplines:   sequential    and    linked   implementations.                     CO
         Applications    of stack: Parenthesis/brackets matching,          Expression conversion,             4
         Expression      evaluation.     Queues      and    Circular     Queues:     concepts      and                 2
         implementation.
UNIT-IV (Hashing)
    4.1  Search efficiency in lists; hashing        as a search   structure, hash    table, collision         2        CO
         avoidance, open addressing, probing.                                                                          3
UNIT-V (Graphs and Graph algorithms)
    5.1  Definition,     terminology,      directed     and    undirected      graphs,    properties,         3        CO
         representation – adjacency matrix and linked adjacency chains.
    5.2  Graph    traversal algorithms, Spanning trees         (Prim’s   algorithm),   Shortest   path        5        4
         algorithms (Dijkstra’s algorithm), Topological sorting (using DFS).
UNIT-VI (Trees and Tree algorithms)
    6.1  Binary    trees   and    their   properties,    terminology,     sequential     and   linked         2
         implementations, and tree traversal.
    6.2  Binary    search   trees,  search    efficiency,   insertion   and   deletion    operations,         2
         traversal operations, importance of balancing.                                                                CO
    6.3  AVL    trees,  searching   insertion   and  deletions   in AVL trees,     comparison with            4        5
         AVL trees, search insert and delete operations.
    6.4  Heaps     as  priority   queues,    heap    implementation,      insertion    and   deletion         4
         operations, heap sort.
    6.5  2-3-way search trees, Search, Insert and Delete operations.                                          2


                                                   Lab Experiments
                           Topic                                    CO Mapping                          Hours
  1.   Review: Structures and Pointers                                   CO1                               2
  2.   Implementation of Linked Lists, its types                         CO2                   4 (2 LAB SESSION)
  3.   Implementation of Stack, associated                               CO1                   4 (2 LAB SESSION)
       applications
  4.   Implementation of circular queue, associated                      CO1                               2
       applications
  5.   Implementation of tree, associated operations                     CO5                               2
  6.   Implementation of heaps, related applications                     CO5                               2
  7.   Implementation of graphs, associated                              CO4                   4 (2 LAB SESSION)
       operations and applications
                                                                                               10 LAB SESSIONS






                                      CSE Department, LNMIIT Jaipur                                   Page | 2-3

PAGE 3
                                 LNMIIT, Jaipur
        Department of Computer Science & Engineering



Textbook references (IEEE format):

Text Books:

    1.   Aho A.V., J.E. Hopcroft, J.D. Ullman, Data Structures and algorithms, Pearson, 1983.

Reference books:
    1.   Robert L. Kruse, Bruce P. Leung, Clovis L.          Tondo, Data Structures and Program Design In C
         (2nd Edition), Prentice Hall, 1996.
    2.   Ellis Horowitz, Sartaj    Sahni,  Fundamentals of Data Structures, (9th edition), Computer Science
         Press, 1988.
    3.   Niklaus Wirth,    Algorithms    +  Data   Structures   =  Programs,    Prentice-Hall Series    in  Automatic
         Computation, 1986.
    4.   Aaron   M.   Tenenbaum,     Y.   Langsam,    Moshe    J.  Augenstein,    Data   Structures   Using   C.,  PHI
         Learning, 2009.
                                                Evaluation Method
Item                                                         Weightage (%)
Quizzes                                                      10
Mid term                                                     25
End term                                                     40
Lab mid term                                                 10
Lab End Term                                                 15

*Please note, as per the existing institute’s attendance policy the student should have a minimum of 75%
attendance.   Students   who   fail to attend   a minimum     of  75%    lectures  will be  debarred   from   the  End
Term/Final/Comprehensive examination.
CO and PO Correlation Matrix

CO      PO     PO     PO     PO     PO      PO     PO     PO     PO     PO1      PO1     PO1     PSO      PSO     PSO
         1      2      3      4      5       6      7      8      9       0       1        2       1        2       3
CO       3      2      1      3                                                                    3
 1
CO       3      2      1      3                                                                    3
 2
CO       3      2      1      3                                                                    3
 3
CO       3      2      1      3                                                                    3
 4
CO       3      2      1      3                                                                    3
 5


Last Updated On:



                                    CSE Department, LNMIIT Jaipur                                Page | 3-3

PAGE 4
                           LNMIIT, Jaipur
       Department of Computer Science & Engineering





Updated By:

Approved By:

















































                             CSE Department, LNMIIT Jaipur                     Page | 4-3', updated_at = now() where id = 'data-structures-algorithms';
update public.course_information set learning_objective = 'Classical mechanics: Classical mechanics can be considered as the most essential branch of Physics upon which all other branches are built. Its scope spans around understanding the motion of macroscopic objects like projectiles, parts in any machinery, spacecraft, etc., to the motion of terrestrial objects. Moreover, it''s the first subject that teaches us to understand the causes and effects of natural phenomena in a logical and mathematical set-up. Thus knowledge of classical mechanics for an engineering student is highly essential. Waves, Oscillations: Oscillations and waves are universal phenomena that appear in various areas of physical sciences, such as mechanics, electromagnetism, fluid mechanics, optics, and quantum mechanics. In everyday life, we find many examples of oscillations and waves, such as a moving pendulum, swing, vibrations in machinery, water waves, etc. Light is also a wave which again has many engineering applications. So, oscillations and waves form an essential part of the study for engineers.', course_outcomes = '["Comprehend the concepts and uses of Polar coordinates, non-Inertial frames, and advanced topics of Newtonian Mechanics such as Rotation, Rigid body dynamics, Angular momentum, Variable mass, and other related topics.", "Apply the concepts of Newtonian mechanics mainly related to solving real- life problems of complex nature and of technological applications.", "Comprehend the concepts of waves, their superposition, and oscillations in physical systems", "Apply the concepts of oscillations and waves to solve various real-life problems."]'::jsonb, course_topics = 'UNIT – I Classical Mechanics (20 Lectures)
1.1 Vectors: 1. Vectors in Cartesian Coordinates, 2. Plane Polar coordinates, velocity, and acceleration in plane polar coordinates: mathematical and physical interpretations, solving real-life problems 2 + 1
CO1
1.2 Momentum and Newton’s Laws 1. Point particle dynamics- Newton’s law in Cartesian and plane polar coordinates, Solving problems in curvilinear motion using plane polar coordinates in Newton’s laws 2. Many particle dynamics-Center of mass using single and multiple Integration 3. Variable Mass Problem -Solving problems using the constant mass approach and Variable mass approach (Rocket motion, etc.) 4 + 1
CO1,
CO2
1.3 Work and Energy Work done by the constant and variable force in rectilinear and curvilinear motion using line-integral formalism. Conservative and Non-Conservative Forces, Elastic and inelastic collisions 3 + 1
CO1
1.4 Angular Momentum and Fixed Axis Rotation Rotational Dynamics, Moment of Inertia, fixed axis rotation, angular momentum, and torque. 2 + 1
CO1
1.5 Rigid Body Dynamics Moment of Inertia of solid objects (using Integration), Dynamics of Pure Rotation about an axis - Angular momentum of a rigid body rotating about a symmetric axis as well as non-symmetric axis, Tensor of Inertia, Principal axis, Gyroscope, and its Precession 5 + 1
CO1,
CO2
1.6 Non-Inertial frames Galilean Transformation, Accelerating Frames, Principle of Equivalence, Rotating Coordinate System, Centrifugal 4 + 1
CO1,
CO2 LNMIIT Jaipur

UNIT – II Waves and Oscillations (20 lectures)
2.1 Oscillations in Physical Systems 1. Harmonic Oscillators, Examples 2. Rotating vector and complex number representation, phasor diagrams 3. Superposition of two vibrations of the same frequency 4. Superposition of two vibrations of slightly different frequencies: beats 5. Combination of two perpendicular vibrations with the same and different frequencies, Lissajous figures 3 + 1
CO3
2.2 Damped Oscillations 1. Damped Harmonic Oscillator: Equation of motion, Decay of amplitude and energy of a lightly damped oscillator 2. Quality factor of a lightly damped oscillator 3. Over and critically damped oscillators and their applications 3 + 1
CO3,
CO4
2.3 Forced Oscillations 1. Forced oscillations without and with damping 2. Resonance 3. Power absorbed by a driven oscillator 4. Power resonance graph and FWHM 3 + 1
CO3,
CO4
2.4 Coupled Oscillators and Normal Modes 1. Two coupled pendulums, normal modes 2. The superposition of normal modes 3. General (Matrix) method of solving coupled motions 3. Forced vibration and resonance in two coupled oscillators 4. N-coupled Oscillators 3 + 1
CO3,
CO4
2.5 Introduction to Waves 1. Particles and Waves, kinds of waves 2. Progressive sinusoidal waves 3. One-Dimensional wave equation and wave pulses 4. Velocities in wave motion 5. Plane and Spherical Waves 4 + 1
CO3 LNMIIT Jaipur -3
2.6 Superposition of Waves 1. Principle of Superposition of waves, Superposition of wave pulses 2. Superposition of sinusoidal waves of the same and different frequencies, Phase and Group velocity 3. Standing waves on a stretched string, Forced vibrations of a stretched string, and resonance 4. Energy transport by a wave 5. Reflections and transmission of waves at a boundary 6. Interference of waves: Double and multiple slits interference 7. Coherent and incoherent sources 4 + 1
CO3,
CO4 Total (Lectures + Tutorials) 20+20= 40(L) + 12(T)= 52', references_text = '1. An Introduction to Mechanics (second edition), Daniel Kleppner, and Robert J. Kolenkow, Cambridge University Press. 2. Vibrations and Waves, The M.I.T. Introductory Physics Series, A P French, CBS. Reference books: 1. Engineering Mechanics: Dynamics, SI Version (Paperback), 1 January 2018, J.L. Meriam, L.G. Kraige, J.N. Bolton, Wiley. 2. Mechanics (In SI Units): Berkeley Physics Course Vol 1 (Paperback), 1 July 2017, Charles Kittel, Walter Knight, Malvin Ruderman, Carl Helmholz, Burton Moyer. 3. Waves (In SI Units): Berkeley Physics Course Vol 3 (Paperback), 1 July 2017, Frank S Crawford Jr., McGraw Hill Education. Evaluation Method Item Weightage (%) Associated Cos Quiz-1 5 CO1 Quiz-2 5 CO3 Quiz-3 5 CO2 Quiz-4 5 CO4 Midterm 30 CO1, CO3 Final Examination 50 CO1, CO2, CO3, CO4', assessment_items = '[{"item": "Quiz-1", "weightage": "5", "course_outcomes": "CO1"}, {"item": "Quiz-2", "weightage": "5", "course_outcomes": "CO3"}, {"item": "Quiz-3", "weightage": "5", "course_outcomes": "CO2"}, {"item": "Quiz-4", "weightage": "5", "course_outcomes": "CO4"}, {"item": "Midterm", "weightage": "30", "course_outcomes": "CO1, CO3"}, {"item": "Final Examination", "weightage": "50", "course_outcomes": "CO1, CO2, CO3, CO4"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix for all the Engineering branches

CO     PO1     PO2    PO3     PO4    PO5    PO6     PO7    PO8     PO9    PO10     PO11    PSO1     PSO2     PSO3
CO1      3      3       2      -       -      -      -       -      -       -        2        -       -        -
CO2      3      3       1      -       -      -      -       -      -       -        2        -       -        -
CO3      3      3       2      -       -      -      -       -      -       -        2        -       -        -
CO4      3      3       2      -       -      -      -       -      -       -        1        -       -        -

                                      Physics Department, LNMIIT Jaipur                                 Page | 4-3

PAGE 5
                                   LNMIIT, Jaipur
                              Department of Physics', complete_content = 'PAGE 1
                                   LNMIIT, Jaipur
                              Department of Physics





Programme:            Course Title:                                                                 Course Code:
B. Tech. (Core)       Classical Physics                                                             Phy 102
Type of Course:       Prerequisites:                                                                Total Contact Hours:
Core Course                                                                                         40 (L) +12 (T)=52
Year/Semester:        Lecture Hrs/Week:        Tutorial Hrs/Week:         Practical Hrs/Week:       Credits:
1st / Odd             3                        1                          0                         4


Learning Objective:
  Classical mechanics: Classical mechanics can be considered as the most essential branch of
  Physics upon which all other branches are built. Its scope spans around understanding the motion
  of macroscopic objects like projectiles, parts in any machinery, spacecraft, etc., to the motion of
  terrestrial objects. Moreover, it''s the first subject that teaches us to understand the causes and
  effects of natural phenomena in a logical and mathematical set-up. Thus knowledge of classical
  mechanics for an engineering student is highly essential.

  Waves, Oscillations: Oscillations and waves are universal phenomena that appear in various
  areas of physical sciences, such as mechanics, electromagnetism, fluid mechanics, optics, and
  quantum mechanics. In everyday life, we find many examples of oscillations and waves, such as a
  moving pendulum, swing, vibrations in machinery, water waves, etc. Light is also a wave which
  again has many engineering applications. So, oscillations and waves form an essential part of the
  study for engineers.

Course outcomes (COs):

 On completion of this course, the students will have the ability to:                                       Bloom’s Level
  CO-1       Comprehend the concepts and uses of Polar coordinates, non-Inertial frames,                             2
             and advanced topics of Newtonian Mechanics such as Rotation, Rigid body
             dynamics, Angular momentum, Variable mass, and other related topics.
  CO-2       Apply the concepts of Newtonian mechanics mainly related to solving real-                               3
             life problems of complex nature and of technological applications.
  CO-3       Comprehend         the    concepts      of    waves,      their   superposition,        and             2
             oscillations in physical systems
  CO-4       Apply    the  concepts   of  oscillations   and  waves    to solve   various   real-life                3
             problems.








                                      Physics Department, LNMIIT Jaipur                                   Page | 1-3

PAGE 2
                                 LNMIIT, Jaipur
                            Department of Physics





          Course Chapters                                                                            L+T        Associated
UNIT – I Classical Mechanics (20                                  Topics                            Hours           CO
Lectures)
                                                  1.  Vectors in Cartesian Coordinates,
                                                  2.  Plane Polar coordinates,
 1.1 Vectors:                                         velocity, and acceleration in                  2 + 1      CO1
                                                      plane polar coordinates:
                                                      mathematical and
                                                      physical interpretations,
                                                      solving real-life problems
                                                  1.  Point particle dynamics- Newton’s
                                                      law in Cartesian and plane polar
                                                      coordinates, Solving problems in
                                                      curvilinear motion using plane
                                                      polar coordinates in Newton’s laws
 1.2 Momentum          and    Newton’s            2.  Many particle dynamics-Center                             CO1,
      Laws                                            of mass using single and                       4 + 1      CO2
                                                      multiple Integration
                                                  3.  Variable Mass Problem -Solving
                                                      problems using the constant mass
                                                      approach and Variable mass
                                                      approach (Rocket motion, etc.)

                                               Work done by the constant and variable
                                               force in rectilinear and curvilinear                  3 + 1      CO1
 1.3 Work and Energy                           motion     using   line-integral  formalism.
                                               Conservative   and   Non-Conservative
                                               Forces, Elastic and inelastic collisions
                                               Rotational Dynamics, Moment of Inertia,
 1.4   Angular     Momentum         and        fixed axis rotation, angular momentum,                2 + 1      CO1
      Fixed Axis Rotation                      and torque.

                                               Moment of Inertia of solid objects (using
                                               Integration), Dynamics of Pure Rotation
                                               about an axis - Angular momentum of a                 5 + 1      CO1,
 1.5 Rigid Body Dynamics                       rigid body rotating about a symmetric                            CO2
                                               axis as well as non-symmetric axis,
                                               Tensor      of   Inertia,    Principal     axis,
                                               Gyroscope, and its Precession
 1.6 Non-Inertial frames                       Galilean    Transformation,       Accelerating        4 + 1      CO1,
                                               Frames,      Principle     of    Equivalence,                    CO2
                                               Rotating Coordinate System, Centrifugal





                                    Physics Department, LNMIIT Jaipur                                   Page | 2-3

PAGE 3
                                  LNMIIT, Jaipur
                             Department of Physics





 UNIT – II Waves
 and Oscillations
 (20 lectures)
                              1. Harmonic Oscillators, Examples
                              2. Rotating vector and complex number representation,
                              phasor diagrams                                                      3 + 1
 2.1 Oscillations in          3. Superposition of two vibrations of the same frequency
 Physical Systems             4. Superposition of two vibrations of slightly different                       CO3
                              frequencies: beats
                              5. Combination of two perpendicular vibrations with the
                              same and different frequencies, Lissajous figures

2.2 Damped                    1. Damped Harmonic Oscillator: Equation of motion,                   3 + 1      CO3, CO4
Oscillations                  Decay of amplitude and energy of a lightly damped
                              oscillator
                              2. Quality factor of a lightly damped oscillator
                              3. Over and critically damped oscillators and their
                              applications
2.3 Forced Oscillations       1. Forced oscillations without and with damping                      3 + 1      CO3, CO4
                              2. Resonance
                              3. Power absorbed by a driven oscillator
                              4. Power resonance graph and FWHM
                              1. Two coupled pendulums, normal modes
 2.4 Coupled                  2. The superposition of normal modes
 Oscillators and              3. General (Matrix) method of solving coupled motions                3 + 1     CO3, CO4
 Normal Modes                 3. Forced vibration and resonance in two coupled
                              oscillators
                              4. N-coupled Oscillators
                              1. Particles and Waves, kinds of waves
                              2. Progressive sinusoidal waves
                              3. One-Dimensional wave equation and wave pulses
 2.5 Introduction to          4. Velocities in wave motion
 Waves                        5. Plane and Spherical Waves                                         4 + 1     CO3











                                      Physics Department, LNMIIT Jaipur                                 Page | 3-3

PAGE 4
                                  LNMIIT, Jaipur
                             Department of Physics

 2.6 Superposition of          1. Principle of Superposition of waves, Superposition of                      CO3,
 Waves                         wave pulses                                                         4 + 1     CO4
                               2. Superposition of sinusoidal waves of the same and
                               different frequencies, Phase and Group velocity
                               3. Standing waves on a stretched string, Forced
                               vibrations of a stretched string, and resonance
                               4. Energy transport by a wave
                               5. Reflections and transmission of waves at a boundary
                               6. Interference of waves: Double and multiple slits
                               interference
                               7. Coherent and incoherent sources

 Total (Lectures +                                                                                20+20=
 Tutorials)                                                                                       40(L) +
                                                                                                  12(T)=
                                                                                                     52


Textbook References:
    1.   An Introduction to Mechanics (second edition), Daniel Kleppner, and Robert J. Kolenkow, Cambridge
         University Press.
    2.   Vibrations and Waves, The M.I.T. Introductory Physics Series, A P French, CBS.
Reference books:
    1.   Engineering Mechanics: Dynamics, SI Version (Paperback), 1 January 2018, J.L. Meriam, L.G.
         Kraige, J.N. Bolton, Wiley.
    2.   Mechanics (In SI Units): Berkeley         Physics Course Vol 1       (Paperback), 1 July      2017, Charles
         Kittel, Walter Knight, Malvin Ruderman, Carl Helmholz, Burton Moyer.
    3.   Waves    (In SI  Units):   Berkeley   Physics   Course    Vol  3 ( Paperback),    1  July  2017,   Frank S
         Crawford Jr., McGraw Hill Education.

                                                  Evaluation Method
Item                                      Weightage (%)                                       Associated Cos
Quiz-1                                    5                                         CO1
Quiz-2                                    5                                         CO3
Quiz-3                                    5                                         CO2
Quiz-4                                    5                                         CO4
Midterm                                   30                                        CO1, CO3
Final Examination                         50                                        CO1, CO2, CO3, CO4

CO and PO Correlation Matrix for all the Engineering branches

CO     PO1     PO2    PO3     PO4    PO5    PO6     PO7    PO8     PO9    PO10     PO11    PSO1     PSO2     PSO3
CO1      3      3       2      -       -      -      -       -      -       -        2        -       -        -
CO2      3      3       1      -       -      -      -       -      -       -        2        -       -        -
CO3      3      3       2      -       -      -      -       -      -       -        2        -       -        -
CO4      3      3       2      -       -      -      -       -      -       -        1        -       -        -

                                      Physics Department, LNMIIT Jaipur                                 Page | 4-3

PAGE 5
                                   LNMIIT, Jaipur
                              Department of Physics



Justification for CO-PO-PSO Mapping:
CO1: Comprehend the concepts and uses of Polar coordinates…
           PO1: Applying the principles of Mathematics (calculus/vectors) and Physics to fundamental
engineering problems.
          PO2: It requires the ability to identify and formulate complex problems. For example, non-inertial
frames and variable mass systems represent ‘complex’ scenarios where simple intuition fails.
          PO3: CO1 constraints for any design. However, to design a safe and functional solution, the engineer
must respect the laws of mechanics. One cannot design a stable vehicle without understanding its center of
mass and rotational stability. Angular momentum is essential for the design of stabilization systems (e.g.,
gyroscopes in smartphones and satellites). Rigid-body dynamics is necessary for the design of linkages and
gears in machinery.
          PO11: This relates to resource optimization and life-cycle management. Understanding the physics of
mass depletion (variable mass) allows an engineer to manage the project’s ‘mass budget’- a critical part of
project management. Optimizing the path of a system to use the least amount of energy/mass directly relates
to the financial viability of a technical project.
CO2: Apply the concepts of Newtonian mechanics …
          PO1: Newtonian mechanics is a core scientific foundation in engineering. Students use laws of motion,
force, energy, and momentum to analyze problems. It helps in understanding systems such as vehicles,
robotics, and machinery. The CO directly supports PO1 as students apply basic physics concepts to solve
engineering problems.
          PO2: Real-life problems (e.g., vehicle motion, projectile systems, structural loads) require: Breaking
down into smaller components, identifying forces and constraints, applying correct equations. All these
encourage logical and analytical thinking. The CO involves analyzing complex physical systems, aligning
strongly with PO2.
          PO3: Newtonian mechanics is used in designing mechanical systems (machines, transportation
systems), optimizing performance (speed, stability, safety), and it also helps in creating models and predicting
system behavior. The CO supports design aspects in which the laws of motion guide engineering solutions
and system development.
          PO11: Real-life applications often involve resource optimization (e.g., energy and force efficiency);
time-motion analysis in projects; and Newtonian concepts that help in Planning and evaluating engineering
tasks (e.g., logistics, transportation efficiency). While indirect, the CO supports PO11 by enabling efficient
technical decision-making in project execution.
CO3: Comprehend the          concepts of waves …
          PO1: Waves and oscillations are core physics concepts used in many engineering fields: Mechanical
(vibrations), electrical (AC signals, circuits), and communication (wave propagation). The superposition
principle is essential in signal processing and interference analysis. The CO builds strong foundational
scientific knowledge, directly supporting PO1.
          PO2: Understanding wave behavior helps analyze interference, resonance, and standing waves, and
solve real problems such as noise control, signal distortion, and structural vibrations. It also requires
interpreting physical situations mathematically. The CO develops analytical ability to interpret wave
phenomena, aligning well with PO2.
          PO3: Concepts are used in designing acoustic, optical, and communication systems; controlling
vibrations in machines and structures; and in superposition-based signal design and interference management.
The CO supports PO3 by enabling students to apply wave principles in system design, though at a conceptual
level.


                                       Physics Department, LNMIIT Jaipur                                   Page | 5-3

PAGE 6
                                   LNMIIT, Jaipur
                              Department of Physics


          PO11: Indirect contribution: Understanding oscillations and waves helps in efficient system selection
and performance optimization. Useful in planning systems involving signal transmission, vibration control,
and energy efficiency. The CO has a moderate/indirect linkage, which supports better technical decisions
during project execution.
CO4: Apply      the  concepts    of  oscillations …
          PO1: Oscillations and waves are fundamental physics concepts used in: Mechanical systems (vibration
analysis), Electrical systems (AC circuits, signal transmission), Communication systems (wave propagation);
So, applying these concepts requires scientific and mathematical knowledge. The CO strongly supports PO1
as it involves the direct application of fundamental physics principles.
          PO2: Real-life problems such as: Noise control, Signal interference, Structural vibration. It requires
identifying relevant wave phenomena, performing mathematical modeling, and interpreting results. The CO
strongly aligns with PO2 because it requires analytical thinking and problem-solving using wave behavior.
          PO3: Wave and oscillation concepts are applied in the design of acoustic systems, Communication
networks, and vibrating machinery control systems. It helps with optimizing performance (resonance control,
signal clarity). The CO contributes to PO3 by enabling application-oriented design, though it is more
problem-solving-focused than full-system design.
          PO11: It has an indirect role: Helps in selecting efficient systems, supports performance evaluation and
optimization, and is useful in projects involving vibration control or communication systems. The CO makes
an indirect contribution by aiding technical decision-making in project contexts.

Self-study work
Week       Topic                      Self-study Problem/Task                                                   Estimated Time
1 & 2      Kinematics and             1. Do a quick brush-up on vectors and kinematical                         3 hours
           Dynamics in                concepts in Cartesian Coordinates
           Cartesian and Plain        2. Understand how the basis vectors are defined in any
           Polar Coordinates          curvilinear coordinate system
                                      3. Go through the derivation of kinematical concepts of
                                      plain polar coordinates and Newton’s equations of motion
                                      in plain polar coordinates.
                                      4. Attempt Assignment I and II before they are taken up
                                      for discussion in the tutorials.
2 & 3      Centre-of-Mass,            1. Learn how the position of the CoM of a continuous                      4 hours
           Variable mass              mass distribution in 1, 2, and 3 dimensions are computed
           system                     by single and multiple integrals.
                                      2. Critically examine the equations of motion of a variable
                                      mass system both from conservation of momentum of the
                                      constant-mass system as well as through thrust and drag
                                      forces acting on the variable-mass system.
                                      3. Attempt the two assignments on the topic.
4          Work done by a             1. Learn how work done by a force is defined through the                  3 hour
           force                      line integral of a vector along a given path
                                      2. Learn how the potential energy is calculated for a
                                      conservative force field and vice-versa. Learn how
                                      dynamical problems can be simplified by using
                                      conservation of energy.
                                      3. Attempt the assignment on the calculation of work done
                                      by a force
                                       Physics Department, LNMIIT Jaipur                                    Page | 6-3

PAGE 7
                                   LNMIIT, Jaipur
                              Department of Physics

5          Angular                   1. Study and critically examine the definition of angular               1 hour
           momentum                  momentum as being defined w.r.t. a point and
                                     conservation of angular
                                     momentum crucially depends on the reference point
                                     chosen
5 & 6      Rigid body motion         1. Understand why rotation cannot be treated as a vector                5 hours
                                     and rather as a matrix.
                                     2. See how rotational dynamics cannot be a vector
                                     equation analogous to translational dynamics, and why the
                                     rotational inertia cannot be a scalar represented by a single
                                     number (moment of inertia), but rather a tensor
                                     represented by a 3x3 matrix (inertia tensor).
                                     3. Attempt the assignment to learn how the inertia tensor
                                     can be calculated for asymmetrical bodies and how
                                     angular momentum and angular velocity can in general be
                                     non-parallel
                                     4. Go through the various examples on gyroscopic motion
                                     given in the book and attempt the problems thereon in the
                                     assignment.
7 & 8      Non-inertial              1. Study how particle dynamics so crucially depend on the               4 hours
           Frames                    frame of reference and how an inertial frame is defined.
                                     2. See how an additional fictitious force has to be included
                                     on the force side of Newton’s equation when motion is
                                     described in an accelerated frame. Understand how this
                                     fictitious force is similar to the uniform gravitational
                                     force.
                                     3. Study how the rate of change of a vector varies when
                                     seen in a rotating frame and hence, how velocity and
                                     accelerations transform when viewed in such a frame.
                                     4. Study how such a transformation of kinematics
                                     modifies Newton’s equations by adding extra fictitious
                                     forces, i.e., the Centrifugal and the Coriolis forces on the
                                     force
                                     side of the equation.
                                     5. Attempt the assignment problems to see how the two
                                     extra forces change the dynamics on the earth.
9          Simple Harmonic           1. Read the textbook to see how harmonic oscillations                   3 hours
           Oscillations              and damped oscillation naturally appear in everyday life.
                                     2. Learn how simple harmonic motions can be represented
                                     by harmonically varying complex numbers as well as
                                     rotating vectors.
                                     3. Study how the superposition of several simple harmonic
                                     motions of the same frequency and varying phases can be
                                     obtained through phasor diagrams.
                                     4. Study how the trajectory of an oscillator varies with the
                                     phase difference of two mutually perpendicular SHM of
                                     the same frequency that are superposed on it.
                                     5. Attempt the assignment on simple harmonic motion and
                                      Physics Department, LNMIIT Jaipur                                   Page | 7-3

PAGE 8
                                   LNMIIT, Jaipur
                              Department of Physics

                                      their superposition.

11         Damped Harmonic            1. Learn how to write the equation of motion of an                       3 hours
           Oscillations               oscillator in the presence of damping and how to obtain its
                                      general solution.
                                      2. Learn the classification of three different types of
                                      damped motion.
                                      3. Understand the various concepts associated with
                                      a lightly damped oscillator such as the exponential decay
                                      of both amplitude and energy, natural and modified
                                      frequency, the quality factor
                                      4. Study the motion of a heavily damped and a critically
                                      damped oscillator and their practical applications.
                                      5. Attempt the assignment on damped oscillations

12         Forced Oscillation         1. Go through various examples given in the book and                     3 hours
                                      come up with your own examples, where forced
                                      oscillations can occur in nature.
                                      2. Learn how the equation of motion of a forced oscillator
                                      can be solved easily through a complex method.
                                      3. Learn how oscillations can be enormously amplified
                                      through the phenomenon of resonance, go through the
                                      various natural examples of resonance, design your own
                                      damped and forced oscillation experiment.
                                      4. Attempt the assignment problems.
13         Coupled                    1. Learn how to write down the differential equations of                 3 hours
           oscillations               motion for two and more coupled oscillators.
                                      2. Learn how to decouple the coupled differential
                                      equations of motion by different combinations of the
                                      equations and hence, get the normal modes of motion.
                                      3. Learn how to solve more complicated coupled
                                      differential equations of motion by the matrix method and
                                      obtain the normal frequencies and the nature of the normal
                                      mode vibrations.
                                      4. Attempt the assignment to bolster your understanding
                                      and ability to solve coupled motions.
14 &       Wave motion                1. Go through the various examples of wave motions                       4 hours
15                                    given in the text and reference books to have a clear
                                      understanding of waves.
                                      2. Go through the derivation of the wave equation on a
                                      stretched string both as the continuum limit of discrete
                                      coupled oscillators and by the application of Newton’s
                                      equation of motion to a small segment of the deformed
                                      string.
                                      3. Study how the sinusoidal progressive waves come
                                      out as particular solutions of the wave equation.
                                      Understand the physical meanings of all the concepts
                                      associated with a progressive sinusoidal wave –
                                       Physics Department, LNMIIT Jaipur                                    Page | 8-3

PAGE 9
                                    LNMIIT, Jaipur
                               Department of Physics

                                      frequency, period, wavelength, amplitude, wave velocity
                                      etc.
                                      5. Study how the most general solution of the wave
                                      equation is a wave pulse moving either way with a fixed
                                      velocity – the wave velocity. Understand the distinction
                                      between the wave velocity and the particle velocity in a
                                      wave and their relationship.
                                      6. Attempt the assignment to consolidate your
                                      Understanding
15 &       Superposition of           1. Understand the superposition principle of waves as the                        4 hours
16         waves                      addition of wave displacements of each wave and how
                                      that naturally comes out from the solutions of the wave
                                      equation as the mathematical reason for the superposition
                                      principle.
                                      2. Study how the superposition of two sinusoidal
                                      waves of slightly different frequencies leads to the
                                      formation of wave groups/trains and how this gives rise to
                                      the phenomenon of beats.
                                      3. Study how the velocity of the wave group is different
                                      from the phase velocities of the two superposed waves.
                                      4. Understand the distinction between non-dispersive and
                                      dispersive waves and how to calculate the group velocity
                                      from the dispersion relation.
                                      5. Learn what happens when a wave pulse strikes the
                                      boundary between two media (strings of different
                                      density), i.e., how a part of the wave is reflected and a part
                                      is transmitted. Also, learn how the dimensions and the
                                      phase of the two pulses (transmitted and reflected) are
                                      determined from the relative nature of the two media.
                                      6. Study how a wave transmits energy from the agent
                                      generating the wave. Also, learn how energy is conserved
                                      in the process
                                      7. Attempt the assignment that is based on the above
                                      topics
                                      .
                                                    Total Study Hours : 40

Last Updated On: 28 July 2026












                                       Physics Department, LNMIIT Jaipur                                     Page | 9-3', updated_at = now() where id = 'classical-physics';
update public.course_information set learning_objective = 'Computer programming is a foundational and compulsory subject for all branches of engineering in the LNMIIT undergraduate curriculum focused on Information Technologies. This course is designed to cater for a wide variety of students including the students who have little or no prior experiences with the Programming language C and the related skills is the prime vehicle for this course.', course_outcomes = '["Understand the basic concepts of computers and algorithms.", "Apply knowledge of various programming constructs for problem-solving.", "Use basic data-structures for real world problems.", "Illustrate the applications of functions and structures based on common problem solving paradigm.", "Explain the use of file handling concepts to store, retrieve and modify persistent data."]'::jsonb, course_topics = 'Associate d CO

UNIT – 1 Introduction to Modern Computer 8
CO1
1.1 Stored program architecture of computers, storage device- primary memory, and secondary storage, concepts of high-level and low-level languages 1
1.2 Computational problem- mathematical formulation/solution of real world problem, algorithm and pseudo code representation of a solution 2
1.3 Program constructs: keywords, basic data types and sizes, identifiers, constants, variables. Input and output handling. Operators: arithmetic, relational and logical, conditional operators, assignment operators, bit-wise operators, comma, type conversions, conditional expressions, precedence, and associativity order of evaluation -3
1.4 Representation and conversion of numbers in decimal, binary, hexadecimal. Binary operations: addition, subtraction, and complement. ASCII representation of characters 2

UNIT –2 Control Structures and Memory Referencing 9
CO2
2.1 Introduction to decision making constructs 3
2.2 Loop Structure: conditional loop, counting loops 3
2.3 Pointers, memory referencing and dereferencing 2
2.4 Operations on pointers 1

UNIT-3 Homogenous Structures 10
CO3
3.1 Arrays (single and multi-dimensional) and associated operations 4
3.2 Character arrays, strings and associated operations 2
3.3 Accessing arrays, strings using pointers 2
3.4 Dynamic memory allocation 2

UNIT-4 Modular Programming 5
CO4
4.1 Introduction to functions, user defined type functions, functions for modular design 2
4.2 Variables: scope, lifetime, storage class for variables 1
4.3 Recursion: basic rules of recursion, recursive formulation, terminating cases. 2

UNIT-5 Structure and Files 8
CO5
5.1 Structure declaration, definition and accessing 2
5.2 Structures and pointers, passing structures to functions 2
5.3 Dynamic memory allocation of structures 1
5.4 File Structure and file handling functions 3', references_text = '(IEEE format): Text Book: 1. H. M. Deitel, P. J. Deitel, C: How to program, 8th edition, Pearson Education. Reference books: 1. Brian W. Kernighan, Dennis M. Ritchie, The C Programming Language, 2nd ed., Prentice Hall. 2. Forouzan, B.A & Gilberg R. F., “Computer Science”: A Structured Programming Approach Using C, 3rd ed, Cengage Learning 3. Steve McConnell, “Code Complete: Practical Handbook of Software Construction” Volume 1, Microsoft. Evaluation Components Item Weightage Associated CO Theory Quiz-1 5% CO1, CO2 Quiz-2 5% CO3, CO4 Mid-term 20% CO1, CO2, CO3 End-term 45% CO1, CO2, CO3, CO4, CO5 Lab Assessment -1 5% CO1, CO2 Assessment -2 5% CO1, CO2, CO3, CO4 End-term 15% CO1, CO2, CO3, CO4, CO5', assessment_items = '[{"item": "Assessment -1", "weightage": "5%", "course_outcomes": "CO1, CO2"}, {"item": "Assessment -2", "weightage": "5%", "course_outcomes": "CO1, CO2, CO3, CO4"}, {"item": "End-term *", "weightage": "15%", "course_outcomes": "CO1, CO2, CO3, CO4, CO5"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix

CO and PO Correlation Matrix (CSE)

 CO      PO     PO     PO     PO     PO     PO     PO     PO     PO      PO      PO     PO1      PSO     PSO     PSO
          1      2      3      4      5      6      7      8      9      10      11       2       1        2       3
CO1       3      2                    3                                                           3       1        2
CO2       3      3      2             3                                                           3       1        2
CO3       3      2      2             3                                                           3       1        2
CO4       3      3      2      2      3                                                           3       1        2
CO5       3      3      3      2      3                                                           3       1        2




                                      CSE Department, LNMIIT Jaipur                                 Page | 3-3


PAGE 4
                                   LNMIIT, Jaipur
         Department of Computer Science & Engineering




CO and PO Correlation Matrix (Others)

              CO       PO      PO     PO      PO     PO      PO     PO      PO     PO      PO       PO      PO1
                        1       2      3       4      5       6      7       8      9       10      11        2
             CO1        3       2                     3
             CO2        3       3      2              3
             CO3        3       2      2              3
             CO4        3       3      2       2      3
             CO5        3       3      3       2      3



Last Updated On: 07th August 2026






































                                        CSE Department, LNMIIT Jaipur                                      Page | 4-3', complete_content = 'PAGE 1
                                  LNMIIT, Jaipur
         Department of Computer Science & Engineering





Programme:           Course Title: Programming for Problem Solving                                 Course Code:
B. Tech. (CSE,                                                                                     CSE 111
CCE, MME,
ECE)
Type of Course:      Prerequisites:                                                                Total Contact Hours:
ESC                  Nil                                                                           40 (Theory)+ 30(Lab)
Year/Semester:       Lecture Hrs/Week:         Tutorial Hrs/Week:       Practical Hrs/Week:        Credits:
1/Odd                           3                        0                         3                         4.5

Learning Objectives:
Computer programming is a foundational and compulsory subject for all branches of engineering in the
LNMIIT undergraduate curriculum focused on Information Technologies. This course is designed to cater
for a wide variety of students including the students who have little or no prior experiences with the
Programming language C and the related skills is the prime vehicle for this course.

Course outcomes (COs):
 On completion of this course, the students will be able to:                                               Bloom’s Level
  CO-1       Understand the basic concepts of computers and algorithms.                                             2
  CO-2       Apply knowledge of various programming constructs for problem                -solving.                3
  CO-3       Use basic data-structures for real world problems.                                                    3
  CO-4       Illustrate the applications of functions and structures based on common                               3
             problem solving paradigm.
  CO-5       Explain the use of file handling concepts to store, retrieve and modify                               4
             persistent data.


                                                                                                    Lectu       Associate
                                       Course Topic                                                    re          d CO
                                                                                                    Hours
UNIT – 1 Introduction to Modern Computer                                                               8
 1.1 Stored program architecture of computers, storage device                 - primary
memory, and secondary storage, concepts of high                -level and low-level                    1
languages
1.2 Computational problem- mathematical formulation/solution of real                                   2
world problem, algorithm and pseudo code representation of a solution                                              CO1
1.3 Program constructs: keywords, basic data types and sizes, identifiers,
constants, variables. Input and output handling.
Operators: arithmetic, relational and logical, conditional operators,                                  3
assignment operators, bit-wise operators, comma, type conversions,
conditional expressions, precedence, and associativity order of evaluation


                                        CSE Department, LNMIIT Jaipur                                    Page | 1-3


PAGE 2
                                 LNMIIT, Jaipur
        Department of Computer Science & Engineering




1.4   Representation   and   conversion   of   numbers   in   decimal,   binary,
hexadecimal.                                                                                        2
Binary operations:  addition, subtraction, and complement.
ASCII representation of characters
UNIT –2 Control Structures and Memory Referencing                                                   9
2.1 Introduction to decision making constructs                                                      3
2.2 Loop Structure: conditional loop, counting loops                                                3          CO2
2.3 Pointers, memory referencing and dereferencing                                                  2
2.4 Operations on pointers                                                                          1
UNIT-3 Homogenous Structures                                                                       10
3.1   Arrays (single and multi-dimensional) and associated operations                               4
3.2   Character arrays, strings and associated operations                                           2          CO3
3.3 Accessing arrays, strings using pointers                                                        2
3.4 Dynamic memory allocation                                                                       2
UNIT-4 Modular Programming                                                                          5
4.1 Introduction to functions, user defined type functions, functions for                           2
modular design                                                                                                 CO4
4.2 Variables: scope, lifetime, storage class for variables                                         1
 4.3 Recursion: basic rules of recursion, recursive formulation, terminating                        2
cases.
UNIT-5 Structure and Files                                                                          8
5.1      Structure declaration, definition and accessing                                            2
5.2      Structures and pointers, passing structures to functions                                   2          CO5
5.3 Dynamic memory allocation of structures                                                         1
5.4 File Structure and file handling functions                                                      3

List of experiments:

  Experiment/La                                           Topic                                            CO
        b No.                                                                                           Mapping
           1             Introduction to UNIX computational platform and                              CO1
                         expression evaluation
        2 & 3            Implementation of control structures                                         CO2
        4 & 5            Modular programming using functions, Recursion                               CO4
        6 & 7            Implementation of array and associated operations                            CO3
           8             Efficient memory management using pointers                                   CO3
       9 & 10            Implementation of structure and file access operations                       CO5


                                      CSE Department, LNMIIT Jaipur                                  Page | 2-3


PAGE 3
                                LNMIIT, Jaipur
        Department of Computer Science & Engineering




Textbook references (IEEE format):
Text Book:
1.       H. M. Deitel, P. J. Deitel, C: How to program, 8th edition, Pearson Education.
Reference books:
1.       Brian W. Kernighan, Dennis M. Ritchie, The C Programming Language, 2nd ed.,
Prentice Hall.
2.       Forouzan, B.A & Gilberg R. F., “Computer Science”: A Structured Programming
Approach Using C, 3rd ed, Cengage Learning
3.        Steve McConnell, “Code Complete: Practical Handbook of Software Construction”
Volume 1, Microsoft.


Evaluation Components

 Item                                   Weightage                              Associated CO
 Theory
 Quiz-1                                 5%                                     CO1, CO2
 Quiz-2                                 5%                                     CO3, CO4
 Mid-term                               20%                                    CO1, CO2, CO3
 End-term                               45%                                    CO1, CO2, CO3, CO4, CO5

 Lab
 Assessment -1                          5%                                     CO1, CO2
 Assessment -2                          5%                                     CO1, CO2, CO3, CO4
 End-term                               15%                                    CO1, CO2, CO3, CO4, CO5

*Please note, as per the existing institute’s attendance policy the student should have a minimum of 75%
attendance.

CO and PO Correlation Matrix

CO and PO Correlation Matrix (CSE)

 CO      PO     PO     PO     PO     PO     PO     PO     PO     PO      PO      PO     PO1      PSO     PSO     PSO
          1      2      3      4      5      6      7      8      9      10      11       2       1        2       3
CO1       3      2                    3                                                           3       1        2
CO2       3      3      2             3                                                           3       1        2
CO3       3      2      2             3                                                           3       1        2
CO4       3      3      2      2      3                                                           3       1        2
CO5       3      3      3      2      3                                                           3       1        2




                                      CSE Department, LNMIIT Jaipur                                 Page | 3-3


PAGE 4
                                   LNMIIT, Jaipur
         Department of Computer Science & Engineering




CO and PO Correlation Matrix (Others)

              CO       PO      PO     PO      PO     PO      PO     PO      PO     PO      PO       PO      PO1
                        1       2      3       4      5       6      7       8      9       10      11        2
             CO1        3       2                     3
             CO2        3       3      2              3
             CO3        3       2      2              3
             CO4        3       3      2       2      3
             CO5        3       3      3       2      3



Last Updated On: 07th August 2026






































                                        CSE Department, LNMIIT Jaipur                                      Page | 4-3', updated_at = now() where id = 'programming-problem-solving';
update public.course_information set learning_objective = 'Discrete mathematics is the study of mathematical structures that are fundamentally discrete rather than continuous. In contrast to real numbers that have the property of varying smoothly, the objects studied in discrete mathematics (such as integers, graphs, and statements in logic) do not vary smoothly, but have distinct, separated values. Research in discrete mathematics substantially increased in the late twentieth century partly due to the development of digital computers, which operate in discrete steps and store data in discrete bits. The objective of this course is to introduce the students to the fundamentals of discrete mathematics as used in the field of computer science. It will be attempted to teach the subject in such a way that is interesting and fruitful for both the students having a natural affinity for the beauty of abstract reasoning as well as for the students who are primarily interested in its practical applications.', course_outcomes = '["Understand the concepts of Sets, Functions and Relation.", "Understand the concepts of formal statements and prove them using proof techniques.", "Apply concepts from combinatorics to relevant problems.", "Analyze graphs and its properties using mathematical proofs."]'::jsonb, course_topics = 'UNIT-I (SET THEORY, FUNCTIONS AND RELATIONS) . Set Theory: Definition of Sets, Venn Diagrams, Cartesian products, Power sets, Cardinality and Countability (Countable and Uncountable sets), Computer Representation of a Set. 3 CO1Function: Domain, Range, One-to-One, Onto Inverses and Composition One-to-One Correspondence 2 Relation: Definition, types of relation, composition of relations, domain and range of a relation, pictorial representation of relation, properties of relation, partial ordering relation. 2 Department of Computer Science & En

UNIT – II (MATHEMATICAL LOGIC) Propositional logic: Proposition logic, logical connectives, truth tables, tautologies, contradiction, normal forms (conjunctive and disjunctive), modus ponens, modus tollens, validity and satisfiability Predicate logic: Predicates, Quantifiers, Rules of Inference for Quantified Statements 6
CO2 Notion of proof: Proof by implication, converse, inverse, contrapositive, negation and contradiction, direct proof, proof by using truth table, proof by counterexample. Induction over natural numbers 3

UNIT – III (COMBINATORICS) Foundations of Counting: Basic rules of Counting, Pigeonhole principle, Permutations, Derangements, Combinations, Permutations and combinations with repetitions, The Binomial Theorem, Inclusion-Exclusion Principle, Binomial coefficients, and Pascal''s triangle. 5
CO3 Inductions & Algorithms: The division algorithm, Divisibility Properties, Mathematical Inductions (Weak & Strong), algorithms Correctness, The growth of functions. Number Theory: Modular Arithmetic, Prime Numbers and GCD, Linear Congruence Equations and Chinese Remainder Theorem, Fermat''s Little Theorem, Primality Testing. 5 Recursion: Recursively defined functions, Homogeneous and Heterogeneous recurrence relation, solving recurrence relation, Master method, Generating Functions, and its applications. 5

UNIT-IV (GRAPHS AND TREES) Graph Theory: Graph and subgraphs, paths, cycles, Euler and Hamiltonian graphs, bipartite graphs, graph isomorphism, planar graphs on graphs, undirected graphs, directed graphs, graph isomorphism. 9
CO4', references_text = '1. Discrete mathematics and its applications, Kenneth H. Rosen. Tata McGraw Hill Education Private Limited, 2012, Seventh editions. Reference books: 1. Discrete Mathematics with Applications, Thomas Koshy. Elsevier. 2. Discrete mathematical structures, Bernard Kolman, Robert C. Busby, and Sharon Cutler Ross: Prentice Hall PTR, 2005. 3. Foundations of Discrete Mathematics, Joshi K. D., New Age International (P) limited. 4. Number Theory, David M. Burton:. 6th Edition, Tata McGraw Hill Education Private Limited, 2007. 5. An Introduction to the Theory of Numbers, G.H. Hardy, and Edward M. Wright:. Oxford University Press. Department of Computer Science & En ISBN: 9780198533108. 6. Graph Theory with Applications to Engineering and Computer Science, Deo Narsingh:. Prentice Hall of India Private Limited, 2001.', assessment_items = '[{"item": "Assignment 1", "weightage": "2 (Dr. Sudheer)", "course_outcomes": ""}, {"item": "Assignment 2", "weightage": "2 (Prof. Jayaprakash)", "course_outcomes": ""}, {"item": "Assignment 3", "weightage": "2 (New Faculty)", "course_outcomes": ""}, {"item": "Quiz-1", "weightage": "10 (Dr. Sudheer)", "course_outcomes": ""}, {"item": "Quiz-2", "weightage": "10 (Prof. Jayaprakash)", "course_outcomes": ""}, {"item": "Quiz-3", "weightage": "10 (New Faculty)", "course_outcomes": ""}, {"item": "Mid Term", "weightage": "24", "course_outcomes": ""}, {"item": "End Term *", "weightage": "40", "course_outcomes": ""}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix B. Tech CSE

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1
     CO and PO Correlation Matrix B. Tech CSE dual degree

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1
     CO and PO Correlation Matrix B. Tech CCE

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1

  Last Updated On: 20/12/2024', complete_content = 'PAGE 1
     Programme:            Course Title:                                                                   Course Code:
     B. Tech. (CSE)        Discrete Mathematics                                                            CSE 219
     Type of Course:       Prerequisites:                                                                  Total Contact Hours:
     Institute Core        NA                                                                              40Hrs.
     Year/Semester:        Lecture Hrs/Week:         Tutorial Hrs/Week:         Practical Hrs/Week:        Credits:
     1/Even                3                         0                          0                          3

     Learning Objective:
     Discrete mathematics is the study of mathematical structures that are fundamentally discrete rather than
     continuous. In contrast to real numbers that have the property of varying smoothly, the objects studied in
     discrete mathematics (such as integers, graphs, and statements in logic) do not vary smoothly, but have
     distinct, separated values. Research in discrete mathematics substantially increased in the late twentieth
     century partly due to the development of digital computers, which operate in discrete steps and LNMIIT, Jaipurstore data
     in discrete bits. The objective of this course is to introduce the students Department of Computer Science & Ento the fundamentals of discrete
     mathematics as used in the field of computer science. It will be attempted to teach the subject in such a
     way that is interesting and fruitful for both the students having a natural affinity for the beauty of abstract
     reasoning as well as for the students who are primarily interested in its practical applications.

        Course outcomes (COs):
      On completion of this course, the students will have the ability to:                                             Bloom’s Level
          CO-1       Understand the concepts of Sets, Functions and Relation.                                                  2
          CO-2       Understand the concepts of formal statements and prove them using proof                                   2
                     techniques.
          CO-3       Apply concepts from combinatorics to relevant problems.                                                   3
          CO-4        Analyze graphs and its properties using mathematical proofs.                                               4



                                          Course Topics                                                      Lecture       CO
                                                                                                              Hours        Mapping
UNIT-I (SET THEORY, FUNCTIONS AND RELATIONS)
. Set Theory: Definition of Sets, Venn Diagrams, Cartesian products, Power sets,
Cardinality and Countability (Countable and Uncountable sets), Computer                                         3
Representation of a Set.                                                                                                       CO1
Function: Domain, Range, One-to-One, Onto Inverses and Composition One-to-One
Correspondence                                                                                                  2

Relation: Definition, types of relation, composition of relations, domain and range of
a relation, pictorial representation of relation, properties of relation, partial ordering
relation.                                                                                                       2

PAGE 2
 UNIT – II  (MATHEMATICAL LOGIC)
 Propositional logic: Proposition logic, logical connectives, truth tables, tautologies,                      6
 contradiction, normal forms (conjunctive and disjunctive), modus ponens, modus
 tollens, validity and satisfiability

 Predicate logic: Predicates, Quantifiers, Rules of Inference for Quantified                                                 CO2
 Statements
 Notion of proof: Proof by implication, converse, inverse, contrapositive, negation                           3

 and contradiction, direct proof, proof by using truth table, proof by counterexample.
 Induction over natural numbers
 UNIT – III (COMBINATORICS)
 Foundations of Counting: Basic rules of Counting, Pigeonhole principle,
 Permutations, Derangements, Combinations, Permutations and combinations with                                 5   LNMIIT, Jaipur
 repetitions, The Binomial Theorem, Inclusion-Exclusion Principle, Binomial
 coefficients, and Pascal''s triangle.                                                   Department of Computer Science & En
 Inductions & Algorithms: The division algorithm, Divisibility Properties,
 Mathematical Inductions (Weak & Strong), algorithms Correctness, The growth of
 functions.                                                                                                   5              CO3
 Number Theory: Modular Arithmetic, Prime Numbers and GCD, Linear Congruence
 Equations and Chinese Remainder Theorem, Fermat''s Little Theorem, Primality
 Testing.
 Recursion: Recursively defined functions, Homogeneous and Heterogeneous
 recurrence relation, solving recurrence relation, Master method, Generating Functions,                       5
 and its applications.
 UNIT-IV (GRAPHS AND TREES)
 Graph Theory: Graph and subgraphs, paths, cycles, Euler and Hamiltonian
 graphs, bipartite graphs, graph isomorphism, planar graphs on graphs, undirected                             9              CO4
 graphs, directed graphs, graph isomorphism.

Textbook:
   1.   Discrete    mathematics      and   its  applications,    Kenneth     H.  Rosen.    Tata   McGraw       Hill
        Education Private Limited, 2012, Seventh editions.

Reference books:
   1.   Discrete Mathematics with Applications, Thomas Koshy. Elsevier.
   2.   Discrete mathematical structures, Bernard Kolman, Robert C. Busby, and Sharon Cutler Ross: Prentice Hall
        PTR, 2005.
   3.   Foundations of Discrete Mathematics, Joshi K. D., New Age International (P) limited.
   4.   Number      Theory, David       M.   Burton:.    6th  Edition,    Tata   McGraw       Hill  Education     Private   Limited,
        2007.
   5.   An Introduction to the Theory of Numbers, G.H. Hardy, and Edward M. Wright:. Oxford University Press.

PAGE 3
    ISBN: 9780198533108.
6.  Graph Theory with Applications        to Engineering and Computer       Science,   Deo Narsingh:.    Prentice Hall of
    India Private Limited, 2001.
     Additional Resources: Follow NPTEL lecture series on Discrete Mathematics



                                                 Evaluation Method
  Item                                  Weightage (%)
  Assignment 1                          2 (Dr. Sudheer)
  Assignment 2                          2 (Prof. Jayaprakash)
  Assignment 3                          2 (New Faculty)
  Quiz-1                                10 (Dr. Sudheer)
  Quiz-2                                10 (Prof. Jayaprakash)
  Quiz-3                                10 (New Faculty)                                               LNMIIT, Jaipur
  Mid Term                              24
  End Term                              40                                     Department of Computer Science & En
  *Please note, as per the existing institute’s attendance policy, the student should have a minimum of 75%
  attendance.   Students   who   fail to attend  a minimum     of  75%   lectures  will be  debarred   from   the End
  Term/Final/Comprehensive examination.

     CO and PO Correlation Matrix B. Tech CSE

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1
     CO and PO Correlation Matrix B. Tech CSE dual degree

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1
     CO and PO Correlation Matrix B. Tech CCE

   CO     PO1    PO2    PO3    PO4    PO5    PO6    PO7    PO8    PO9    PO10    PO11    PO12    PSO1    PSO2    PSO3
  CO1      3      3      1                                         2       1               3       3       1       1
  CO2      3      3      2             1                           2       1               3       3       1       1
  CO3      3      3      1             1                           2       1               3       3       1       1
  CO4      3      2      1             1                           2       1               3       3       1       1

  Last Updated On: 20/12/2024
  Updated By: Dr. Sudheer K. Sharma.

PAGE 4
Mid Sem: 16 (Sudheer) + 8 (Prof. Jayaprakash)
End Sem: 5 (Sudheer) + 14 (Prof. Jayaprakash) + 21 (New Faculty                  )

Lectures are taken in Horizontal mode.

First Part: Units 1 and 2 (up to Predicate Logic) will be covered by Dr. Sudheer.

Second Part: Unit 2 (Notion of Proof) and Unit 3 (up to Number Theory) will be taken by
Prof. Jayaprakash Kar,

Third part: Units 3 (Recursion) and 4 will be taught by the New Faculty           .


                                                                                                  LNMIIT, Jaipur
                                                                          Department of Computer Science & En', updated_at = now() where id = 'discrete-mathematics';
update public.course_information set learning_objective = 'This course is designed especially for computer science students, to provide them an introduction of various components involved in specification and implementation of digitals systems. Students will learn to design code to validate their design for variou s digital modules. They will also learn the details about the design of basic components of a computer. On the completion of this course students will be able to design, analyse, and evaluate digital systems using a hardware-description language.', course_outcomes = '["Understand number representation, conversion between different representations, and arithmetic for digital systems.", "Design the combinational system using gates or combinational modules including ALU.", "Design the sequential system using state registers or sequential modules.", "Design digital system using RTL."]'::jsonb, course_topics = 'UNIT 1 Introduction 5
CO1
1.1 Introduction, importance, application, and type of digital Systems,
1.2 Digital Systems Specification, Implementation, Analysis, and Design
1.3 IEEE 754 Floating-Point representation
1.4 Integer and Floating-Point Arithmetic operations LNMIIT Jaipur

UNIT 2 Combinational Systems 11
2.1 High-level and Binary-level specification of combinational systems
2.2 Boolean functions and Boolean expressions
2.3 Gates, universal set
2.4 CMOS logic
2.5 Physical characteristics of gates (p ropagation delays, transition times, effect of load, voltage variations, noise margins, power dissipation & delay-power product)
2.6 Description, characteristics, and analysis of gate networks,
2.7 Minimal two-level gate networks
2.8 Karnaugh maps
2.9 Design of multiple-output two-level gate networks
2.10 Two-level NAND-NAND and NOR-NOR networks
2.11 Networks with XOR and XNOR gates
2.12 Programmable modules: PLAs and PALs
CO2

UNIT 3 Combinational Modules 8
CO2
3.1 Decoders
3.2 Encoders and Priority encoders
3.3 Multiplexers, Networks with 2-input multiplexers
3.4 De-multiplexers,
3.5 Shifters
3.6 Multi-Module Combinational Systems
3.7 ALU Modules
3.7.1 Adder
3.7.2 Subtractor
3.7.3 Multiplier
3.7.4 Divisor
3.7.5 Comparator

UNIT 4 Sequential System 12
CO3
4.1 High-level and Binary-level Specification of sequential systems
4.2 Gated-latch and D flip-flop
4.3 Timing characteristics of sequential networks
4.4 Design and Analysis of sequential networks using D, SR, JK, and T Flip-flops
4.5 Design Using State Assignments
4.5.1 One-flip-flop-per-state
4.5.2 Shifting state register.
4.6 Standard Sequential Modules
4.6.1 Registers
4.6.2 Shift registers
4.6.3 Counters
4.6.4 Multi-Module Sequential Systems
4.7 Programmable Sequential Arrays (PSAs), Read-Only Memories (ROMs) LNMIIT Jaipur

Unit 5 RTL System design 4
CO4
5.1 RTL notation
5.2 Organization of systems (functional and control unit)
5.3 ASM chart
5.4 Digital system design using ASM chart
5.5 Design of data subsystem and control subsystem', references_text = '1. Ercegovac M., Lang T. & Moreno J. H., “Introduction to Digital Systems”, John Wiley, 2009. 2. Mano M. M. and Ciletti M. D., “ Digital Design”, Edition 5th. Prentice-Hall, Inc., Upper Saddle River, NJ, USA, 2013. Reference Books: 1. Brown S. and Vranesic Z., “ Fundamentals of Digital Logic with Verilog Design”, Edition 2 nd, McGraw-Hill, Inc., New York, NY, USA, 2007. Tools Used: Xilinx Vivado Design Suite Evaluation Method Item Weightage (%) Quiz/Assignment 15% Mid-Term 20% End Term 40% Lab Evaluations 25% LNMIIT Jaipur', assessment_items = '[{"item": "Quiz/Assignment", "weightage": "15%", "course_outcomes": ""}, {"item": "Mid-Term", "weightage": "20%", "course_outcomes": ""}, {"item": "End Term", "weightage": "40%", "course_outcomes": ""}, {"item": "Lab Evaluations PAGE 4", "weightage": "25%", "course_outcomes": ""}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix for B.Tech. CSE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  3         1
CO3       2       3       3               2                               2                 2                  3         1
CO4               3       3                                                                                    3         2         2
CO5               3       3               2                                                                    3         2         2

           CO and PO Correlation Matrix for B.Tech. CCE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  1         1
CO3       2       3       3               2                               2                 2                  1         1
CO4               3       3                                                                                    1         2         2
CO5               3       3               2                                                                    2         2         2

           CO and PO Correlation Matrix for B.Tech. – M. Tech. Integrated CSE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  3         1
CO3       2       3       3               2                               2                 2                  3         1
CO4               3       3                                                                                    3         2         2
CO5               3       3               2                                                                    3         2         2


           Last Updated On: December 2023

















                                               CSE Department, LNMIIT Jaipur                             P a g e  | 4-3', complete_content = 'PAGE 1
                                  LNMIIT, Jaipur
         Department of Computer Science & Engineering



 Programme:                      Course Title:                                                           Course Code:
 B.  Tech.   CSE,  B.  Tech.     Digital Systems                                                         CSE-111
 CCE, B. Tech. - M. Tech.
 Integrated CSE
 Type of Course:                 Prerequisites:                                                          Total Contact
 Program Core                    Nil                                                                     Hours:
                                                                                                         40 (Theory) +
                                                                                                         24 (Labs)
 Year/Semester:                  Lecture            Tutorial Hrs/Week:          Practical                Credits:
 1/Even                          Hrs/Week:          0                           Hrs/Week:                4
                                 3                                              2


Learning Objective:
This course is designed especially for computer science students, to provide them an introduction of various
components involved in specification and implementation of digitals systems. Students will learn to design
code to validate their design for various digital modules. They will also learn the details about the design
of  basic  components  of  a  computer.  On  the  completion  of  this  course students         will  be  able  to  design,
analyse, and evaluate digital systems using a hardware-description language.

Course outcomes (COs):
 On completion of this course, the students will have the ability to:                                 Bloom’s Level
 CO-1       Understand  number  representation,  conversion  between  different                                2
            representations, and arithmetic for digital systems.
 CO-2       Design     the  combinational  system  using            gates  or    combinational                 6
            modules including ALU.
 CO-3       Design     the  sequential  system        using  state  registers  or      sequential              6
            modules.
 CO-4       Design digital system using RTL.                                                                   6



                                                Contents                                                      Lecture
                                                                                                               Hours
 UNIT 1 Introduction
 1.1 Introduction, importance, application, and type of digital Systems,
 1.2 Digital Systems Specification, Implementation, Analysis, and Design                                           5            CO1
 1.3 IEEE 754 Floating-Point representation
 1.4 Integer and Floating-Point Arithmetic operations


                                        CSE Department, LNMIIT Jaipur                                  P a g e   | 1-3


PAGE 2
                                 LNMIIT, Jaipur
        Department of Computer Science & Engineering



 UNIT 2 Combinational Systems
 2.1 High-level and Binary-level specification of combinational systems
 2.2 Boolean functions and Boolean expressions
 2.3 Gates, universal set
 2.4 CMOS logic
 2.5 Physical characteristics of gates (propagation delays, transition times, effect of                                    CO2
 load, voltage variations, noise margins, power dissipation & delay-power product)
 2.6 Description, characteristics, and analysis of gate networks,                                             11
 2.7 Minimal two-level gate networks
 2.8 Karnaugh maps
 2.9 Design of multiple-output two-level gate networks
 2.10 Two-level NAND-NAND and NOR-NOR networks
 2.11 Networks with XOR and XNOR gates
 2.12 Programmable modules: PLAs and PALs
 UNIT 3 Combinational Modules


 3.1 Decoders
 3.2 Encoders and Priority encoders                                                                                        CO2
 3.3 Multiplexers, Networks with 2-input multiplexers                                                          8
 3.4 De-multiplexers,
 3.5 Shifters
 3.6 Multi-Module Combinational Systems
 3.7 ALU Modules
       3.7.1 Adder
       3.7.2 Subtractor
       3.7.3 Multiplier
       3.7.4 Divisor
       3.7.5 Comparator
 UNIT 4 Sequential System
 4.1 High-level and Binary-level Specification of sequential systems
 4.2 Gated-latch and D flip-flop
 4.3 Timing characteristics of sequential networks
 4.4 Design and Analysis of sequential networks using D, SR, JK, and T Flip-flops                                          CO3
 4.5 Design Using State Assignments
       4.5.1 One-flip-flop-per-state
       4.5.2 Shifting state register.                                                                         12
 4.6 Standard Sequential Modules
       4.6.1 Registers
       4.6.2 Shift registers
       4.6.3 Counters
       4.6.4 Multi-Module Sequential Systems
 4.7 Programmable Sequential Arrays (PSAs), Read-Only Memories (ROMs)



                                      CSE Department, LNMIIT Jaipur                                P a g e   | 2-3


PAGE 3
                                 LNMIIT, Jaipur
        Department of Computer Science & Engineering



 Unit 5 RTL System design
 5.1 RTL notation
 5.2 Organization of systems (functional and control unit)                                                    4            CO4
 5.3 ASM chart
 5.4 Digital system design using ASM chart
 5.5 Design of data subsystem and control subsystem


                                                       List of Experiments
 1. Introduction to Digital Design Using Verilog
 2. Combinational System Design Using Gates
 3. Combinational System Design Using Combinational Modules
 4. ALU Design
 5. Sequential System Design Using State Registers
 6. Sequential System Design Using Sequential Modules
 7. Full System Design


Text Book:
    1.   Ercegovac M., Lang T. & Moreno J. H., “Introduction to Digital Systems”, John Wiley, 2009.
    2.   Mano M. M. and Ciletti M. D., “Digital Design”, Edition 5th. Prentice-Hall, Inc., Upper Saddle
         River, NJ, USA, 2013.

Reference Books:
    1.   Brown  S.  and Vranesic  Z.,  “Fundamentals  of  Digital  Logic  with  Verilog  Design”, Edition 2nd,
         McGraw-Hill, Inc., New York, NY, USA, 2007.

Tools Used: Xilinx Vivado Design Suite


                                               Evaluation Method
                                      Item                  Weightage (%)
                                      Quiz/Assignment               15%
                                      Mid-Term                      20%
                                      End Term                      40%
                                      Lab Evaluations               25%






                                      CSE Department, LNMIIT Jaipur                                P a g e   | 3-3


PAGE 4
                                           LNMIIT, Jaipur
                   Department of Computer Science & Engineering



           CO and PO Correlation Matrix for B.Tech. CSE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  3         1
CO3       2       3       3               2                               2                 2                  3         1
CO4               3       3                                                                                    3         2         2
CO5               3       3               2                                                                    3         2         2

           CO and PO Correlation Matrix for B.Tech. CCE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  1         1
CO3       2       3       3               2                               2                 2                  1         1
CO4               3       3                                                                                    1         2         2
CO5               3       3               2                                                                    2         2         2

           CO and PO Correlation Matrix for B.Tech. – M. Tech. Integrated CSE

CO      PO1     PO2     PO3     PO4     PO5     PO6     PO7     PO8     PO9     PO10      PO11     PO12      PSO1     PSO2      PSO3
CO1       3       1       1
CO2       2       3       3               2                               2                 2                  3         1
CO3       2       3       3               2                               2                 2                  3         1
CO4               3       3                                                                                    3         2         2
CO5               3       3               2                                                                    3         2         2


           Last Updated On: December 2023

















                                               CSE Department, LNMIIT Jaipur                             P a g e  | 4-3', updated_at = now() where id = 'digital-systems';
update public.course_information set learning_objective = 'This course is the foundation of most of the other courses in the electrical and electronics engineering domain. This course helps, while gaining in-depth knowledge, to understand other courses in a much easier way. The objective of the course is that the students would appreciate the significance of electronic circuits in different applications. Understand and apply different Network theorems to analyze and design the circuits. The student would be able to analyze the time and frequency domain characteristics of systems. Compile the different building blocks in digital electronics using logic gates and implement the simple logic function using basic universal gates.', course_outcomes = '["Apply network theorems in electrical circuits", "Examine time and frequency domain analysis of RLC circuits (AC and DC).", "Build basic circuits using BJT and Op-Amps", "Apply Boolean algebra and K-maps to simplify Boolean expressions.", "Analyze basic combinational and sequential circuits."]'::jsonb, course_topics = 'UNIT – I (Network Theorems) 9
1.1 Basic electrical components and circuits, Voltage, power and energy, circuit elements, DC and AC sources, basic definitions of nodes, branches and loops, Ohm’s and Kirchhoff’s laws, passive components (R, L, and C), voltage and current divisions, delta to star and star to delta conversions. 3
1.2 Nodal and mesh analysis with and without independent and dependent sources. 3
1.3 Superposition theorem, source transformation, Thevenin’s theorem, Norton’s theorem, maximum power transfer theorem, Reciprocity theorem. 3

UNIT – II (Passive Circuit Analysis) 11
2.1 Introduction to Laplace transform, Phasor analysis, complex frequency 3
2.2 Time domain response of source free RC and RL circuits, unit step function, the step response of RC and RL circuits. 5
2.3 Determining initial and final values, source free series RLC circuit, source free parallel RLC circuit, the step response of series and parallel RLC circuits, mixed type RLC circuits. 3

UNIT – III (Active Circuit) 8
3.1 Introduction to BJT and its applications such as amplifier, switch, etc. 3
3.2 Basic details of operational amplifiers (Op-Amps), ideal Op-Amp, inverting and non-inverting amplifier, Op-Amp circuits, applications of Op-Amp (summing and difference amplifiers, integrator, differentiator circuits, Schmitt trigger, zero crossing detector, voltage follower), slew rate 5

UNIT-IV (Number Systems and Boolean Algebra) 5
4.1 Binary numbers, number base conversion: decimal, octal, hexadecimal, and any other base, complements, binary codes (gray, ASCII) 2
4.2 Boolean algebra, Boolean functions, canonical and standard forms, optimization methods (using Boolean algebra and K-map up-to 4 variables). 3

UNIT-V (Introduction to Digital Circuits) 7
5.1 Combinational Circuits, Adder, subtractor, decoder, encoder, MUX, and DEMUX 4 The Last Updated: 05-08-2026 Course Topics Lecture Hours
5.2 Sequential circuits latches and RS, D, JK, and T flip-flops. 3', references_text = 'Text Books: 1. Fundamentals of Electric Circuits, Charles Alexander and Matthew Sadiku. 2. Foundation of Electrical Engineering, Leonard S Bobrow. 3. Digital Design, M. Morris Mano. Reference books: Sedra and Smith; Taub and Schilling; A. Ramkalyan; Cunningham and Stuller.', assessment_items = '[{"item": "Quiz 1", "weightage": "10", "course_outcomes": "CO1"}, {"item": "Quiz 2", "weightage": "10", "course_outcomes": "CO2"}, {"item": "Quiz 3", "weightage": "10", "course_outcomes": "CO3"}, {"item": "Quiz 4", "weightage": "10", "course_outcomes": "CO4, CO5"}, {"item": "Midterm", "weightage": "20", "course_outcomes": "CO1, CO2"}, {"item": "Final Examination *", "weightage": "40", "course_outcomes": "CO1, CO2, CO3, CO4, CO5"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix for B.Tech ECE and B.Tech-M.Tech Integrated Program in ECE

    CO          PO1      PO2       PO3       PO4       PO5       PO6       PO7       PO8       PO9      PO10      PO11     PSO1      PSO2      PSO3

    CO1          3         3         1         -         -         2         -         -         -         -        3         2         1         2

    CO2          3         3         2         3         -         -         -         -         -         -        3         3         2         2

    CO3          3         3         2         -         -         -         -         -         -         -        3         3         1         2
    CO4          3         3         3         1         -         -         -         -        2          -        3         3         1         2

    CO5          3         3         3         2         -         -         -         2        2          -        3         3         1         2

 Rating scale: 3 – Strongly correlated, 2 – Moderately correlated, 1 – Slightly correlated, – – Not correlated





































Last Updated: 05-08-2026                                         The LNMIIT Jaipur                                                              Page | 2

PAGE 3
                                               The LNMIIT, Jaipur
              Department of Electronics and Communication Engineering', complete_content = 'PAGE 1
                                            The LNMIIT, Jaipur
              Department of Electronics and Communication Engineering



  Programme:                                            Course Title: Basic Electronics                       Course Code: EC111
  B. Tech. (ECE, CSE, CCE, ME)
  B.Tech.-M.Tech Integrated (CSE, ECE)

  Type of Course:                                       Prerequisites:                                        Total Contact Hours:
  Program Core                                          Nil                                                   40 + 16 = 56
                                                                                                              Credits: 4

  Year/Semester:                                        Lecture Hrs/Week: 3                                   Practical Hrs/Week: 0
  1/odd                                                 Tutorial Hrs/Week: 1

  Learning Objective:
  This course is the foundation of most of the other courses in the electrical and electronics engineering domain. This course helps, while
  gaining in-depth knowledge, to understand other courses in a much easier way. The objective of the course is that the students would
  appreciate the significance of electronic circuits in different applications. Understand and apply different Network theorems to analyze
  and design the circuits. The student would be able to analyze the time and frequency domain characteristics of systems. Compile the
  different building blocks in digital electronics using logic gates and implement the simple logic function using basic universal gates.

     CO          Course outcome description                                                                                                   Bloom''s Level
    CO-1         Apply network theorems in electrical circuits                                                                                        3

    CO-2         Examine time and frequency domain analysis of RLC circuits (AC and DC).                                                              4

    CO-3         Build basic circuits using BJT and Op-Amps                                                                                           3

    CO-4         Apply Boolean algebra and K-maps to simplify Boolean expressions.                                                                    3

    CO-5         Analyze basic combinational and sequential circuits.                                                                                 4


  Course Topics                                                                                                                              Lecture Hours

  UNIT – I (Network Theorems)                                                                                                                         9

  1.1 Basic electrical components and circuits, Voltage, power and energy, circuit elements, DC and AC sources,                                       3
  basic definitions of nodes, branches and loops, Ohm’s and Kirchhoff’s laws, passive components (R, L, and C),
  voltage and current divisions, delta to star and star to delta conversions.
  1.2 Nodal and mesh analysis with and without independent and dependent sources.                                                                     3

  1.3 Superposition theorem, source transformation, Thevenin’s theorem, Norton’s theorem, maximum power                                               3
  transfer theorem, Reciprocity theorem.

  UNIT – II (Passive Circuit Analysis)                                                                                                               11

  2.1 Introduction to Laplace transform, Phasor analysis, complex frequency                                                                           3
  2.2 Time domain response of source free RC and RL circuits, unit step function, the step response of RC and RL                                      5
  circuits.

  2.3 Determining initial and final values, source free series RLC circuit, source free parallel RLC circuit, the step                                3
  response of series and parallel RLC circuits, mixed type RLC circuits.

  UNIT – III (Active Circuit)                                                                                                                         8
  3.1 Introduction to BJT and its applications such as amplifier, switch, etc.                                                                        3

  3.2 Basic details of operational amplifiers (Op-Amps), ideal Op-Amp, inverting and non-inverting amplifier,                                         5
  Op-Amp circuits, applications of Op-Amp (summing and difference amplifiers, integrator, differentiator circuits,
  Schmitt trigger, zero crossing detector, voltage follower), slew rate

  UNIT-IV (Number Systems and Boolean Algebra)                                                                                                        5
  4.1 Binary numbers, number base conversion: decimal, octal, hexadecimal, and any other base, complements,                                           2
  binary codes (gray, ASCII)

  4.2 Boolean algebra, Boolean functions, canonical and standard forms, optimization methods (using Boolean                                           3
  algebra and K-map up-to 4 variables).

  UNIT-V (Introduction to Digital Circuits)                                                                                                           7
  5.1 Combinational Circuits, Adder, subtractor, decoder, encoder, MUX, and DEMUX                                                                     4


Last Updated: 05-08-2026                                              The LNMIIT Jaipur                                                                   Page | 1

PAGE 2
                                         The LNMIIT, Jaipur
             Department of Electronics and Communication Engineering



 Course Topics                                                                                                                     Lecture Hours

 5.2 Sequential circuits latches and RS, D, JK, and T flip-flops.                                                                           3

 Textbook References: Text Books: 1. Fundamentals of Electric Circuits, Charles Alexander and Matthew Sadiku. 2. Foundation of
 Electrical Engineering, Leonard S Bobrow. 3. Digital Design, M. Morris Mano. Reference books: Sedra and Smith; Taub and
 Schilling; A. Ramkalyan; Cunningham and Stuller.
 Additional Resources: https://nptel.ac.in/courses/122106025

                                  Evaluation Method
                                                                                                                Associated COs
 Item                                                  Weightage (%)

 Quiz 1                                                10                                    CO1

 Quiz 2                                                10                                    CO2

 Quiz 3                                                10                                    CO3
 Quiz 4                                                10                                    CO4, CO5

 Midterm                                               20                                    CO1, CO2

 Final Examination                                     40                                    CO1, CO2, CO3, CO4, CO5

 *Please note, as per the existing institute’s attendance policy the student should have a minimum of 75% attendance. Students who fail
 to attend a minimum of 75% lectures will be debarred from the End Term/Final/Comprehensive examination.
 CO and PO Correlation Matrix for B.Tech ECE and B.Tech-M.Tech Integrated Program in ECE

    CO          PO1      PO2       PO3       PO4       PO5       PO6       PO7       PO8       PO9      PO10      PO11     PSO1      PSO2      PSO3

    CO1          3         3         1         -         -         2         -         -         -         -        3         2         1         2

    CO2          3         3         2         3         -         -         -         -         -         -        3         3         2         2

    CO3          3         3         2         -         -         -         -         -         -         -        3         3         1         2
    CO4          3         3         3         1         -         -         -         -        2          -        3         3         1         2

    CO5          3         3         3         2         -         -         -         2        2          -        3         3         1         2

 Rating scale: 3 – Strongly correlated, 2 – Moderately correlated, 1 – Slightly correlated, – – Not correlated





































Last Updated: 05-08-2026                                         The LNMIIT Jaipur                                                              Page | 2

PAGE 3
                                               The LNMIIT, Jaipur
              Department of Electronics and Communication Engineering


  Justification for CO-PO-PSO Mapping
  CO1: Apply network theorems in electrical circuits
      PO1: Applies basic electrical quantities, passive element behaviour, source models and network laws to first-year circuit problems.
      PO2: Identifies nodes, meshes, branches and dependent/independent sources to formulate solvable circuit equations.
      PO3: Develops equivalent circuit solutions using superposition, source transformation, Thevenin, Norton and maximum-power-transfer
     methods.
      PO6: Connects voltage, current, power and energy calculations with safe use of electrical systems in society.
      PO11: Establishes prerequisite circuit-analysis foundations for later electronics and communication courses.
      PSO1: Supports analysis of hardware-based electronic networks used in ECE systems.
      PSO2: Provides analytical grounding for higher study in circuits, devices and communication hardware.
      PSO3: Builds entry-level competence for electronics and allied engineering practice.
  CO2: Examine time and frequency domain analysis of RLC circuits (AC and DC).
      PO1: Applies differential-equation concepts, phasors, complex frequency and Laplace-transform basics to RC, RL and RLC circuits.
      PO2: Analyses initial conditions, final values, natural/forced response and damping behaviour in first- and second-order networks.
      PO3: Selects appropriate time-domain or frequency-domain solution approaches for given AC/DC circuit conditions.
      PO4: Interprets transient and steady-state behaviour by examining response parameters and circuit conditions.
      PO11: Provides a foundation for later learning in signals, systems, analog electronics and communication circuits.
      PSO1: Strengthens analysis of dynamic hardware circuits relevant to ECE systems.
      PSO2: Builds conceptual preparation for advanced circuit and system-level study.
      PSO3: Supports professional readiness in electronics and communication engineering.
  CO3: Build basic circuits using BJT and Op-Amps
      PO1: Applies basic semiconductor-device concepts and ideal Op-Amp assumptions to active circuit operation.
      PO2: Analyses BJT switching/amplification behaviour and Op-Amp configurations such as inverting, non-inverting, summing,
     difference, integrator and differentiator circuits.
      PO3: Develops elementary active-circuit solutions for amplification, comparison, buffering and waveform-conditioning applications.
      PO11: Establishes the base for subsequent analog electronics and device-level courses.
      PSO1: Directly supports design and analysis of hardware-based electronic circuits.
      PSO2: Provides conceptual preparation for advanced device and circuit studies.
      PSO3: Builds practical competence for electronics and communication engineering careers.
  CO4: Apply Boolean algebra and K-maps to simplify Boolean expressions.
      PO1: Applies number systems, binary codes, Boolean postulates, canonical forms and K-map principles.
      PO2: Analyses Boolean specifications through truth tables, minterms, maxterms and algebraic simplification steps.
      PO3: Develops simplified logic expressions suitable for implementation using basic gates and universal gates.
      PO4: Performs limited verification of minimized expressions against the original truth table or Boolean function.
      PO9: Communicates logic functions clearly using expressions, truth tables, K-maps and standard notation.
      PO11: Forms the basis for later learning in digital circuits and computer organization.
      PSO1: Supports development of hardware-based digital logic blocks.
      PSO2: Provides conceptual grounding for advanced digital system study.
      PSO3: Builds foundational skills for electronics and allied technology careers.
  CO5: Analyze basic combinational and sequential circuits.
      PO1: Applies digital electronics principles to adders, subtractors, encoders, decoders, multiplexers, demultiplexers, latches and
     flip-flops.
      PO2: Analyses input-output relations, characteristic tables, excitation behaviour and state changes in basic digital circuits.
      PO3: Develops elementary combinational and sequential circuit solutions from functional requirements.
      PO4: Examines timing/state behaviour and validates circuit operation through truth tables and state descriptions.
      PO8: Encourages collaborative interpretation of circuit diagrams and functional specifications.
      PO9: Requires clear communication of logic diagrams, tables and sequential behaviour.
      PO11: Prepares students for later learning in digital systems and computer organization.
      PSO1: Strongly supports design and analysis of hardware-based digital systems.
      PSO2: Provides conceptual preparation for advanced digital-system exploration.
      PSO3: Builds career-relevant competence in electronics, communication and allied areas.
  Last Updated On: 5th August 2026.

Updated By: Dr. Gaurav Chatterjee                                                                      Approved By:
















Last Updated: 05-08-2026                                                  The LNMIIT Jaipur                                                                       Page | 3', updated_at = now() where id = 'basic-electronics';
update public.course_information set learning_objective = 'The course explores universal human values and multiple frameworks of ethical conduct for engineers , encompassing both external standards of behaviour and practices, as well as internal sets of goals to achieve the awareness necessary for success as a professional in the contemporary world. The course encompasses both Western and Eastern theories of ethics, as well as specific issues related to identity, well-being, and professional responsibilities and sensitisation . It draws from philosophical and psychological studies of happiness to see the overlapping reach of human values and ethics across disciplines and cultures.', course_outcomes = '["Understand universal human values and various Indian and Western theories of ethics.", "Comprehend various facets of happiness and their role in overall well-being", "Analyse the role of representation in the perception and construction of the self (cultural identity) and its repercussions", "Examine the holistic concerns of human ethics and professional behaviour", "Apply the various theories of ethics through brief presentations on real-life instances"]'::jsonb, course_topics = 'UNIT I Understanding Ethics: Values and Contexts Ethics in Theory and Practice ● Why a course on Human Values and Ethics? ● Secular outlook on Human Values ● Good and Evil [Devdutt Pattanaik’s “Not Quite Avatar”] ● Hedonism and Ethical Hedonism ● Pleasure Paradox ● Discussion on Doctor’s Dilemma/Classic trolley problem ● Utilitarianism and Deontological Ethics [Kant and Bhagavad Gita] ● A Case Study on Utilitarianism and Kantian Ethics 10
CO1

UNIT II Happiness: Harmony in Self ● Introduction: “Happiness”: A Short Film by Steve Cutts ● Authentic Happiness and Well-being: Martin Seligman ● Ted Talk by Martin Seligman on ''PERMA and Signature Strengths'' ● Tal Ben Shahar’s SPIRE Model ● Ted Talk by Matthew Ricard on ''The Habits of Happiness'' and the concept of mind training ● Ted Talk by David Steindl-Rast “Want to be Happy: Be Grateful” 5
CO2

UNIT III Ethics of Identity: Individual and Society ● Ethics of Identity (Self and Representation) ● Religious divide; Casteism; Racism; Gender and Patriarchy ● Cosmopolitanism: thinking beyond stereotypes and prejudices through empathetic understanding ● Ted Talk by Thandie Newton on ''Embracing Otherness, Embracing Myself'' ● Ted Talk by Anand Giridharadas: ‘A Tale of Two Cities’ 5
CO3

UNIT IV Ethics and Professionalism: Holistic Concerns ● Justice (Retributive and Distributive) ● Professional Ethics in the Age of AI: Accountability, Transparency, and Bias ● Digital Labour and Automation: Ethical Questions for the 10
CO4 The Modern Workforce ● Ethical Dilemmas in Medical Decision-Making: Autonomy, Consent, and Beneficence ● Climate Justice and Professional Accountability: Narmada River Dam Case Study ● Organisational Ethics: Conflict of Interest; Ethics of Whistleblowing: Duties, Risks, and Organisational Accountability; Bhopal Gas Tragedy (1984) ● Corporate Social Responsibility (CSR) as Professional Ethical Practice

UNIT V Application of Holistic Understanding of Human Values and Ethics Group Seminar Presentations applying the theories and practices studied in the course 10
CO5 Reference Books and Learning Resources: ● Stanford Encyclopaedia of Philosophy. <plato.stanford.edu> ● Seligman, Martin. Authentic Happiness. London: Nicholas Brealey. 2011. ● Online resources from NPTEL/Coursera/Other web material', references_text = 'and Learning Resources: ● Stanford Encyclopaedia of Philosophy. <plato.stanford.edu> ● Seligman, Martin. Authentic Happiness. London: Nicholas Brealey. 2011. ● Online resources from NPTEL/Coursera/Other web material', assessment_items = '[{"item": "Quiz 1 (Surprise Quizzes + Announced Quiz)", "weightage": "5 + 5 = 10", "course_outcomes": "CO1, CO2"}, {"item": "Quiz 2 (Surprise Quizzes + Announced Quiz)", "weightage": "5 + 5 = 10", "course_outcomes": "CO3, CO4"}, {"item": "Midterm", "weightage": "25", "course_outcomes": "CO1, CO2, CO3"}, {"item": "Final Examination", "weightage": "40", "course_outcomes": "CO1, CO2, CO3, CO4"}, {"item": "Seminar Presentation", "weightage": "10", "course_outcomes": "CO5"}, {"item": "Class Participation", "weightage": "05", "course_outcomes": "CO5"}]'::jsonb, co_po_matrices = 'CO      PO     PO     PO       P      P     P      P      P     P     PO      PO      PO       PS       PS     PSO3
          1       2      3      O     O      O      O     O      O      10      11      12      O1      O2
                                4     5      6     7      8      9

CO1                                          2


CO2                                          2


CO3                                          3


CO4                                                       2



                                                                                                                          3 of 3

PAGE 4
                           The LNMIIT, Jaipur
           Department of Humanities and Social Sciences


CO5                                                  2


Course Instructors: Dr. Narendra Kumar, Dr. Payel Pal, Dr. Ayan Chakraborty

Updated on: 24 December 2025
























































                                                                                                                4 of 3', complete_content = 'PAGE 1
                             The LNMIIT, Jaipur
           Department of Humanities and Social Sciences



   Program:                Course Title:                                                         Course Code: HSS121
   B. Tech. (All)          Value Education and Ethics

   Type of                 Prerequisites:                                                         Total Contact
   Course: Core            NA                                                                     Hours: 40

   Year/Semest             Lecture                 Tutorial                  Practical            Credits:
   er: 1st/2nd             Hrs/Week: 3             Hrs/Week: 0              Hrs/Week: 0           3

Learning Objective:
The course explores universal human values and multiple frameworks of ethical conduct for engineers                           ,
encompassing  both  external  standards  of  behaviour  and  practices,  as  well  as  internal  sets  of  goals  to
achieve the awareness necessary for success             as a professional in the contemporary world. The course
encompasses both Western and Eastern theories of ethics, as well as specific issues related to identity,
well-being,   and   professional      responsibilities   and   sensitisation.   It   draws      from   philosophical   and
psychological  studies  of  happiness  to  see  the  overlapping  reach  of  human  values  and  ethics  across
disciplines and cultures.
  Course outcomes (COs):
On completion of this course, the students will have the ability to:                                               Bloom’s
                                                                                                                   Level

CO1 Understand universal human values and various Indian and Western theories of                                   2
ethics.

CO2 Comprehend various facets of happiness and their role in overall well-being                                    2


CO3 Analyse the role of representation in the perception and construction of the self                              4
(cultural identity) and its repercussions


CO4 Examine the holistic concerns of human ethics and professional behaviour                                       4


CO5 Apply the various theories of ethics through brief presentations on real-life                                  3
instances













                                                                                                                         1 of 3

PAGE 2
                             The LNMIIT, Jaipur
           Department of Humanities and Social Sciences





  Course Topics:
     Topics                                                                             Lecture                  CO
                                                                                        Hours                 Mapping

     UNIT I Understanding Ethics: Values and Contexts


   Ethics in Theory and Practice                                                               10               CO1
        ●    Why a course on Human Values and Ethics?
        ●    Secular outlook on Human Values
        ●    Good and Evil [Devdutt Pattanaik’s “Not Quite Avatar”]
        ●    Hedonism and Ethical Hedonism
        ●    Pleasure Paradox
        ●    Discussion on Doctor’s Dilemma/Classic trolley
             problem
        ●    Utilitarianism and Deontological Ethics [Kant and
             Bhagavad Gita]
        ●    A Case Study on Utilitarianism and Kantian Ethics



     UNIT II Happiness: Harmony in Self

        ●    Introduction: “Happiness”: A Short Film by Steve Cutts                             5               CO2
        ●    Authentic Happiness and Well-being: Martin Seligman
        ●    Ted Talk by Martin Seligman on ''PERMA and Signature
             Strengths''
        ●    Tal Ben Shahar’s SPIRE Model
        ●    Ted Talk by Matthew Ricard on ''The Habits of Happiness''
             and the concept of mind training
        ●    Ted Talk by David Steindl-Rast “Want to be Happy: Be
             Grateful”

     UNIT III Ethics of Identity: Individual and Society

                                                                                                5               CO3
        ●    Ethics of Identity (Self and Representation)
        ●    Religious divide; Casteism; Racism; Gender and
             Patriarchy
        ●    Cosmopolitanism: thinking beyond stereotypes and
             prejudices through empathetic understanding
        ●    Ted Talk by Thandie Newton on ''Embracing
             Otherness, Embracing Myself''
        ●    Ted Talk by Anand Giridharadas: ‘A Tale of Two Cities’

     UNIT IV Ethics and Professionalism: Holistic Concerns

        ●    Justice (Retributive and Distributive)                                            10               CO4
        ●    Professional Ethics in the Age of AI: Accountability,
             Transparency, and Bias
        ●    Digital Labour and Automation: Ethical Questions for the

                                                                                                                      2 of 3

PAGE 3
                              The LNMIIT, Jaipur
            Department of Humanities and Social Sciences


              Modern Workforce
         ●    Ethical Dilemmas in Medical Decision-Making: Autonomy,
              Consent, and Beneficence
         ●    Climate Justice and Professional Accountability: Narmada
              River Dam Case Study
         ●    Organisational Ethics: Conflict of Interest; Ethics of
              Whistleblowing: Duties, Risks, and Organisational
              Accountability; Bhopal Gas Tragedy (1984)
         ●    Corporate Social Responsibility (CSR) as Professional
              Ethical Practice

      UNIT V Application of Holistic Understanding of
      Human Values and Ethics

      Group Seminar Presentations applying the theories and practices                             10                CO5
      studied in the course

Reference Books and Learning Resources:
     ●    Stanford Encyclopaedia of Philosophy. <plato.stanford.edu>
     ●    Seligman, Martin.     Authentic Happiness     . London: Nicholas Brealey. 2011.
     ●    Online resources from NPTEL/Coursera/Other web material

Evaluation Methods:
                         Item                       Weightage                        CO Mapping

      Quiz 1 (Surprise Quizzes +                           5 + 5 = 10           CO1, CO2
      Announced Quiz)

      Quiz 2 (Surprise Quizzes +                           5 + 5 = 10           CO3, CO4
      Announced Quiz)

      Midterm                                                  25               CO1, CO2, CO3

      Final Examination                                        40               CO1, CO2, CO3, CO4

      Seminar Presentation                                     10               CO5

      Class Participation                                      05               CO5

 CO      PO     PO     PO       P      P     P      P      P     P     PO      PO      PO       PS       PS     PSO3
          1       2      3      O     O      O      O     O      O      10      11      12      O1      O2
                                4     5      6     7      8      9

CO1                                          2


CO2                                          2


CO3                                          3


CO4                                                       2



                                                                                                                          3 of 3

PAGE 4
                           The LNMIIT, Jaipur
           Department of Humanities and Social Sciences


CO5                                                  2


Course Instructors: Dr. Narendra Kumar, Dr. Payel Pal, Dr. Ayan Chakraborty

Updated on: 24 December 2025
























































                                                                                                                4 of 3', updated_at = now() where id = 'value-education-ethics';
update public.course_information set learning_objective = 'This course covers basic notions of linear algebra together with complex analysis. Both the topics have numerous applications in the areas of science and engineering. The fundamental concept of vector spaces, linear transformations with their application to the system of linear equations, eigenvalues, eigenvectors and inner product spaces are to be studied thoroughly in the first half of the course. The second half will be devoted to discuss analyticity and contour integrals of complex valued functions.', course_outcomes = '["Discuss the concepts of vector spaces and Linear Transformations with their applications to systems of linear equations.", "Determine the eigenvalues and eigenvectors of a matrix and its applications to diagonalization.", "Explore the concept of inner product spaces and deduce orthogonal bases.", "Interpret the geometry of the complex plane and understand the analyticity of complex valued functions.", "Explain the fundamental concepts of contour integrals and evaluate improper real integrals using residue theory."]'::jsonb, course_topics = 's 1.

Unit – I: Vector Spaces, Linear Transformations and System of Linear equations 1.1. Vector spaces, sub-spaces, linear dependence and independence, linear span, basis, dimension 5 1.2. Linear transformations: definition and properties, Rank-Nullity Theorem and its applications, Matrix Representations, rank of a matrix (in terms of dimension of range space) 4
CO1 1.3. Finding rank using Row reduced echelon form, Consistent and inconsistent of system of linear equations, Gauss Elimination Method 2 2.

Unit-II: Eigenvalue, Eigenvectors and Diagonalization
CO2 2.1. Eigenvalues, eigenvectors, characteristic polynomial, Cayley Hamilton Theorem, Minimal polynomial, similarity of matrices, Diagonalization, Jordan Canonical form 5 3.

Unit -III: Inner product spaces
CO3 3.1. Inner Product, Norm, Angles, Orthogonal and Orthonormal sets, Orthogonal Bases, Gram-Schmidt Orthogonalization process 4 4.

Unit- IV: Introduction to Complex Numbers and Function of Complex Variables
CO4 4.1. Complex Numbers, Polar form, Argument, De Moivre’s theorem, nth roots, 2 4.2. Neighbourhood, Domain, Function of complex numbers, Limit, continuity, Differentiability, analyticity, Cauchy- Riemann Equations, harmonic functions, conjugate harmonic 4 4.3. Elementary functions of complex numbers: exponential, sin z, cos z , log z 2 5.

Unit- V: Contour Integrals and Residue theory
CO5 5.1. Path, Length of Path, Contour integrals, ML Inequality, dependence of integral upon the endpoints of a path, Cauchy-Goursat Theorem, Generalized Cauchy Integral formula for simply connected domains 4 5.2. Power series, the radius of convergence, analyticity of power series, power series representation of analytic function 2 5.3. Laurent Series; methods of obtaining Laurent Series 1 5.4. Classification of isolated singularities, Cauchy Residue Theorem, Evaluation of some real integrals by using Cauchy’s Residue Theorem. 5', references_text = '1. M.T. Nair and A. Singh, Linear Algebra, Springer, 2018. (Unit I - III) 2. Erwin Kreyszig, Advanced Engineering Mathematics, 9th edition, Wiley publishers. (Unit IV- V) Reference books: 1. G. Strang, Linear Algebra and Its Applications, Thomson Brooks/Cole, 2007. 2. S. Kumaresan, Linear Algebra, A Geometric Approach, Prentice Hall India, 2008. 3. B. Kolman and D.R. Hill, Elementary Linear Algebra with Applications, 9th edition, Pearson Education, 2008 4. J.W. Brown and R.V. Churchill, Complex Variables and Applications, McGraw Hill. 5. D.G. Zill and P.D. Shanahan, A first course in Complex Analysis with Applications, Jones and Barlett publishers, 2003.', assessment_items = '[{"item": "Quiz-1", "weightage": "12", "course_outcomes": "CO1, CO2"}, {"item": "Quiz -2", "weightage": "13", "course_outcomes": "CO4, CO5"}, {"item": "Midterm Exam", "weightage": "25", "course_outcomes": "CO1, CO2, CO3"}, {"item": "Final Examination", "weightage": "50", "course_outcomes": "CO1, CO2, CO3, CO4, CO5"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix

         CO         PO1      PO2       PO3         PO4        PO5        PO6        PO7        PO8        PO9        PO10       P011       PO12
        CO1          3         3
        CO2          3         3
        CO3          3         3
        CO4          3         3
        CO5          3         3
       1-   Low, 2- Medium, 3- Strong', complete_content = 'PAGE 1
                                           LNMIIT, Jaipur
                                 Department of Mathematics




      Programme:             Course Title:                                                                     Course Code:
      B. Tech. (All          Linear Algebra and Complex Analysis                                               MTH
      Programmes)
      Type of Course:        Prerequisites:                                                                    Total Contact Hours:
      Institute Core         Calculus and Ordinary Differential Equations                                      40L+12T
      Year/Semester:         Lecture Hrs/Week:         Tutorial Hrs/Week:          Practical Hrs/Week:         Credits:
      I/Even                 3                         1                           0                           4

             Learning Objective:.
      This course covers basic notions of linear algebra together with complex analysis.   Both the topics have
      numerous applications in the areas of science and engineering.  The fundamental concept of vector spaces,
      linear transformations with their application           to the system of linear equations, eigenvalues, eigenvectors
      and inner product spaces are to be studied thoroughly in the first half of the course. The second half will be
      devoted to discuss analyticity and contour integrals of complex valued functions.


        Course outcomes (COs):

      On completion of this course, the students will have the ability to:                                          Bloom’s Level
        CO1      Discuss the concepts of vector spaces and Linear Transformations with their                                 2
                 applications to systems of linear equations.

        CO2      Determine the eigenvalues and eigenvectors of a matrix and its applications                                 3
                 to diagonalization.

        CO3      Explore the concept of inner product spaces and deduce orthogonal bases.                                    3

        CO4      Interpret the geometry of the complex plane and understand the analyticity                                  2
                 of complex valued functions.
        CO5      Explain the fundamental concepts of contour integrals and evaluate                                          4
                  improper real integrals using residue theory.




                                                Course Topics                                                     Lecture        COs
                                                                                                                  Hours
      1.   Unit – I: Vector Spaces, Linear Trans             formations and System of Linear
           equations
               1.1.  Vector spaces, sub-spaces, linear dependence and independence, linear
               span, basis, dimension                                                                                 5






PAGE 2
                                           LNMIIT, Jaipur
                                Department of Mathematics



               1.2.   Linear transformations: definition and properties, Rank-Nullity
               Theorem and its applications, Matrix Representations, rank of a matrix                           4
               (in terms of dimension of range space)                                                                         CO1
               1.3. Finding rank using Row reduced echelon form, Consistent and
               inconsistent of system of linear equations, Gauss Elimination Method                                2

     2.   Unit-II: Eigenvalue, Eigenvectors and Diagonalization
               2.1. Eigenvalues, eigenvectors, characteristic polynomial, Cayley                                             CO2
               Hamilton Theorem, Minimal polynomial, similarity of matrices,                                     5
               Diagonalization, Jordan Canonical form
     3.   Unit -III: Inner product spaces
               3.1. Inner Product, Norm, Angles, Orthogonal and Orthonormal sets,                                4           CO3
               Orthogonal Bases, Gram-Schmidt Orthogonalization process

     4.   Unit- IV: Introduction to Complex Numbers and Function of Complex
          Variables
                4.1. Complex Numbers, Polar form, Argument, De Moivre’s theorem,                                2
               nth roots,
               4.2. Neighbourhood, Domain, Function of complex numbers, Limit,                                  4              CO4
               continuity, Differentiability, analyticity, Cauchy- Riemann Equations,
               harmonic functions, conjugate harmonic
               4.3. Elementary functions of complex numbers: exponential, sin z, cos z ,                        2
               log z
     5.   Unit- V: Contour Integrals and Residue theory
               5.1. Path, Length of Path, Contour integrals, ML Inequality, dependence                          4
               of integral upon the endpoints of a path, Cauchy-Goursat Theorem,
               Generalized Cauchy Integral formula for simply connected domains
               5.2. Power series, the radius of convergence, analyticity of power series,                       2              CO5
               power series representation of analytic function
               5.3. Laurent Series; methods of obtaining Laurent Series                                         1
               5.4. Classification of isolated singularities, Cauchy Residue Theorem,                           5
               Evaluation of some real integrals by using Cauchy’s Residue Theorem.


             Text Books:

           1.   M.T.  Nair and A. Singh,  Linear Algebra, Springer, 2018. (Unit I - III)
           2.   Erwin Kreyszig, Advanced Engineering Mathematics, 9th edition, Wiley publishers. (Unit IV- V)

             Reference books:

      1.  G. Strang, Linear Algebra and Its Applications, Thomson Brooks/Cole, 2007.
      2.  S. Kumaresan, Linear Algebra, A Geometric Approach, Prentice Hall India, 2008.
      3.  B. Kolman and D.R. Hill, Elementary Linear Algebra with Applications, 9th edition, Pearson Education,
          2008
      4.  J.W. Brown and  R.V. Churchill, Complex Variables and Applications, McGraw Hill.


PAGE 3
                                           LNMIIT, Jaipur
                                 Department of Mathematics

      5.  D.G. Zill and P.D. Shanahan, A first course in Complex Analysis with Applications, Jones and Barlett
          publishers, 2003.


             Additional Resources:


           1.   MIT 18.06 Linear Algebra by Prof. Gilbert Strang.
                Link: https://ocw.mit.edu/courses/mathematics/18-06-linear-algebra-spring-2010/


      Evaluation Method

        Item                                                         Weightage (%)                      COs
        Quiz-1                                                       12                           CO1, CO2
        Quiz -2                                                      13                           CO4, CO5
        Midterm Exam                                                 25                           CO1, CO2, CO3
        Final Examination                                            50                           CO1, CO2, CO3, CO4, CO5


             CO and PO Correlation Matrix

         CO         PO1      PO2       PO3         PO4        PO5        PO6        PO7        PO8        PO9        PO10       P011       PO12
        CO1          3         3
        CO2          3         3
        CO3          3         3
        CO4          3         3
        CO5          3         3
       1-   Low, 2- Medium, 3- Strong

      Prepared By: Prof.. Vikas Gupta, Dr. Manish Garg, Dr. Rata Kr. Girin, Dr. Harsh Trivedi, Prof M.K.
      Kadalbajoo', updated_at = now() where id = 'linear-algebra-complex-analysis';
update public.course_information set learning_objective = 'This course aims to develop the English language proficiency and communicative competence of engineering students by progressive and systematic integration of academic literacy, technical writing, functional language, oral communication and technology-assisted communication practices. Through contextualized language use and authentic communication tasks accomplished through English listening, speaking, reading and writing, students learn to communicate effectively in academic, professional and collaborative environments.', course_outcomes = '["Understand and Explain the principles of effective written and oral communication, audience awareness, and contextual language use in academic and professional settings.", "Apply academic reading, functional language, and technical writing strategies to produce clear, coherent, and audience-appropriate technical and professional documents.", "Evaluate, edit, and revise written texts for clarity, coherence, correctness, conciseness, and adherence to technical communication conventions.", "Design and deliver effective individual and collaborative oral presentations, workplace interactions, and professional communication tasks using appropriate verbal and non-verbal strategies."]'::jsonb, course_topics = 's CO Mapping

UNIT – I Technical Writing
1.1 Syntax in Context 1-3 10
CO11.2 Essentials of Writing 4-6
1.3 Paragraph Development & Argumentation 7-8
1.4 Technical Editing and Revision 9-10

UNIT – II Academic Reading and Summarizing 10
CO2
2.1 Critical and Analytical Reading 11-12
2.2 Précis & Summarization 13-14
2.3 Listening and Summarizing TED Talks 15-16
2.4 Professional Correspondence (Email, Memo, Report) 17-20

UNIT – III Functional Language in Context 9
CO3
3.1 Essentials of Public Speaking 21-22
3.2 Functional Expressions for Communication 23-24
3.2 Functional Expressions and Workplace English 25-26
3.3 Impromptu Speaking (CT 1) 27-28

UNIT – IV Language Lab 12
CO4
4.1 Building and enacting workplace dialogues (CT2) 29-32
4.2 Group Discussion (CT3) 33-36
4.3 Collaborative Technical Presentation (CT 4) 37- -', references_text = 'Textbook: No single textbook Reference books: 1. Alred, G., Brusaw, C., & Oliu, W. Handbook of Technical Writing 2. Microsoft Writing Style Guide 3. Practical English Usage by Michael Swan 4. The Complete Stylist and Handbook, Second Edition by Sheridan Baker 5. Purdue OWL (for academic writing) 6. English Conversation Practice by Grant Taylor 7. Gerson J., & Gerson, M., Technical Writing, New Delhi: Pearson. 8. Riordan, D. G., Technical Communication, New Delhi: Cengage. Topics Lectu re Hour s CO Mapping UNIT – I Technical Writing 1.1 Syntax in Context 1-3 10 CO11.2 Essentials of Writing 4-6 1.3 Paragraph Development & Argumentation 7-8 1.4 Technical Editing and Revision 9-10 UNIT – II Academic Reading and Summarizing 10 CO2 2.1 Critical and Analytical Reading 11-12 2.2 Précis & Summarization 13-14 2.3 Listening and Summarizing TED Talks 15-16 2.4 Professional Correspondence (Email, Memo, Report) 17-20 UNIT – III Functional Language in Context 9 CO3 3.1 Essentials of Public Speaking 21-22 3.2 Functional Expressions for Communication 23-24 3.2 Functional Expressions and Workplace English 25-26 3.3 Impromptu Speaking (CT 1) 27-28 UNIT – IV Language Lab 12 CO4 4.1 Building and enacting workplace dialogues (CT2) 29-32 4.2 Group Discussion (CT3) 33-36 4.3 Collaborative Technical Presentation (CT 4) 37- - Other Resources 1. British Council Teaching English Reference Material & worksheets 2. IELTS General and Academic Reading and Writing Reference 3. TESOL Resources 4. TED Talks 5. Class notes and handouts.', assessment_items = '[{"item": "Quiz1", "weightage": "5%", "course_outcomes": "CO1"}, {"item": "Quiz 2", "weightage": "5%", "course_outcomes": "CO3"}, {"item": "Midterm", "weightage": "25%", "course_outcomes": "CO1, CO2"}, {"item": "Final Examination", "weightage": "40%", "course_outcomes": "CO1, CO2, CO3"}, {"item": "Language Lab", "weightage": "25%", "course_outcomes": "CO4"}]'::jsonb, co_po_matrices = 'CO and PO Correlation Matrix

      CO     PO1     PO2     PO3     PO4     PO5     PO6    PO7     PO8      PO9     PO1      PO1      PO1
                                                                                       0        1        2
     CO1                                               1                               3
     CO2                                               2                               2                 2
     CO3                                               3                               3                 2
     CO4                                                                      3        3                 3', complete_content = 'PAGE 1
                                   The LNMIIT, Jaipur
               Department of Humanities and Social Sciences
               Technical Communication in English (HS111)



                        Course Title:
       Subject          Technical Communication                     Total Contact
      Code:             in English                                     Hours: 40           L: 3      T: 0     P: 0      C: 3
      HS111

        Programme:         Pre-requisite: None                         Year: 1st                    Semester: 1st
       B.Tech
       ALL
      Type of Course: Institute Core

                                                     ** L ◻ Lectures, T ◻ Tutorials, P ◻ Practical C ◻ Credit

Learning Objective:

    This course    aims   to  develop   the  English   language    proficiency   and   communicative competence of          engineering
    students   by  progressive and systematic integration         of academic literacy, technical writing,        functional language,
    oral communication and technology-assisted communication practices. Through contextualized language use and
    authentic communication tasks accomplished through               English listening, speaking,      reading and writing, students
    learn to communicate effectively in academic, professional and collaborative environments.

    Course outcomes (COs):

      On completion of this course, the students will have the ability to:                                    Bloom’s Level
       CO-1        Understand and Explain the principles of effective written and oral                                2
                   communication, audience awareness, and contextual language use in
                   academic and professional settings.

       CO-2        Apply academic reading, functional language, and technical writing                                 3
                 strategies to produce clear, coherent, and audience-appropriate technical and
                 professional documents.

       CO-3        Evaluate, edit, and revise written texts for clarity, coherence, correctness,                      5
                   conciseness, and adherence to technical communication conventions.

       CO-4        Design and deliver effective individual and collaborative oral presentations,                      6
                   workplace interactions, and professional communication tasks using
                   appropriate verbal and non-verbal strategies.











                                       HSS Department, The LNMIIT Jaipur                                   Page | 1-3

PAGE 2
                                 The LNMIIT, Jaipur
              Department of Humanities and Social Sciences
               Technical Communication in English (HS111)




 Course Topics:

      Topics                                                                         Lectu                 CO
                                                                                      re                   Mapping
                                                                                      Hour
                                                                                      s
      UNIT – I
              Technical Writing
              1.1    Syntax in Context                                               1-3
              1.2    Essentials of Writing                                           4-6               CO1
              1.3    Paragraph Development & Argumentation                           7-8        10
              1.4     Technical Editing and Revision                                 9-10
      UNIT – II                                                                                        CO2
            Academic Reading and Summarizing
              2.1    Critical and Analytical Reading                               11-12       10
              2.2    Précis & Summarization                                        13-14
              2.3   Listening and Summarizing TED Talks                            15-16
              2.4   Professional Correspondence (Email, Memo, Report)              17-20
      UNIT – III                                                                                       CO3
              Functional Language in Context
              3.1   Essentials of Public Speaking                                  21-22         9
              3.2   Functional Expressions for Communication                       23-24
              3.2   Functional Expressions and Workplace English                   25-26
              3.3   Impromptu Speaking (CT 1)                                      27-28
      UNIT – IV                                                                                        CO4
            Language Lab
              4.1   Building and enacting workplace dialogues (CT2)                29-32        12
              4.2   Group Discussion (CT3)                                         33-36
              4.3   Collaborative Technical Presentation (CT 4)                    37-40

*CT: Communicative Task

    Textbook references:
    Textbook: No single textbook
    Reference books:
         1.  Alred, G., Brusaw, C., & Oliu, W. Handbook of Technical Writing
         2.  Microsoft Writing Style Guide
         3.  Practical English Usage by Michael Swan
         4.  The Complete Stylist and Handbook, Second Edition by Sheridan Baker
         5.  Purdue OWL (for academic writing)
         6.  English Conversation Practice by Grant Taylor
         7.  Gerson J., & Gerson, M., Technical Writing, New Delhi: Pearson.
         8.  Riordan, D. G., Technical Communication, New Delhi: Cengage.
                                     HSS Department, The LNMIIT Jaipur                                Page | 1-3

PAGE 3
               The LNMIIT, Jaipur
Department of Humanities and Social Sciences
Technical Communication in English (HS111)


























































                  HSS Department, The LNMIIT Jaipur                   Page | 1-3

PAGE 4
                              The LNMIIT, Jaipur
             Department of Humanities and Social Sciences
             Technical Communication in English (HS111)


    Other Resources
        1.  British Council Teaching English Reference Material & worksheets
        2.  IELTS General and Academic Reading and Writing Reference
        3.  TESOL Resources
        4.  TED Talks
        5.  Class notes and handouts.



    Evaluation Methods: Subject to minor modifications

          Item                          Weightage         CO
          Quiz1                         5%                CO1
          Quiz 2                        5%                CO3
          Midterm                       25%               CO1, CO2
          Final Examination             40%               CO1, CO2, CO3
          Language Lab                  25%               CO4



   CO and PO Correlation Matrix

      CO     PO1     PO2     PO3     PO4     PO5     PO6    PO7     PO8      PO9     PO1      PO1      PO1
                                                                                       0        1        2
     CO1                                               1                               3
     CO2                                               2                               2                 2
     CO3                                               3                               3                 2
     CO4                                                                      3        3                 3

Prepared by: Dr Usha Kanoongo, Prof Manju Dhariwal, Dr Ayan Chakraborty
Date: 5 August 2026
















                                 HSS Department, The LNMIIT Jaipur                          Page | 3-3', updated_at = now() where id = 'technical-communication-english';
-- END GENERATED CIF DETAILS --

notify pgrst, 'reload schema';
