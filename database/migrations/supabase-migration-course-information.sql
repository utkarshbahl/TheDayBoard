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
3.3 To analyze and design Sequential Circuits (Flip Flops and latches). 1', references_text = 'Text Books: 1. Microelectronic Circuits, Sedra and Smith, Oxford University Press. 2. Linear Circuits Analysis and Synthesis, A. Ramkalyan, Oxford University Press, 2005. 3. Basic Circuit Analysis, D. R. Cunningham and J. A. Stuller, Jaico Publishing House, Mumbai, 1996. Reference books: 1. Digital Integrated Electronics, Herbert Taub and Donald Schilling, McGraw Hill, New York, 1977.', updated_at = now() where id = 'basic-electronics-lab';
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
5.2 Fourier coefficients, Fourier Series and its Existence, Even and Odd Functions: Sine and Cosine series, Half-Range Expansions, Extension to arbitrary intervals, Fourier Integrals. 3 NOTE: 1. Send your queries to your respective course instructor, if any. 2. In case of missing the exam due to medical conditions, inform the instructor as soon as possible and submit the original Institute’s RMO certificate for the same to consider your request for makeup exam within three days of joining back.', references_text = 'Textbook: 1. Hass, Heil, Bogacki, and Weir, “Thomas’ Calculus, Early Transcendental” 15th Edition. 2. Erwin Kreyszig, Advanced Engineering Mathematics, 9th edition, Wiley Publishers. 3. George F. Simmons, Steven G. Krantz, Differential Equations: Theory, Technique and Practice, Tata McGraw-Hill Education. Reference Books: 1. Robert G. Bartle and Donald R. Sherbert, “Introduction to Real Analysis”, Wiley. 2. Sudhir R. Ghorpade and Balmohan V. Limaye, “A Course in Multivariable Calculus and Analysis”, Springer 3. Dennis-G-Zill, Advanced Engineering Mathematics, Jones and Bartlett learning.', updated_at = now() where id = 'calculus-ode';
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
CO4 4 (2 LAB SESSION) 10 LAB SESSIONS LNMIIT Jaipur', references_text = '(IEEE format): Text Books: 1. Aho A.V., J.E. Hopcroft, J.D. Ullman, Data Structures and algorithms, Pearson, 1983. Reference books: 1. Robert L. Kruse, Bruce P. Leung, Clovis L. Tondo, Data Structures and Program Design In C (2nd Edition), Prentice Hall, 1996. 2. Ellis Horowitz, Sartaj Sahni, Fundamentals of Data Structures, (9th edition), Computer Science Press, 1988. 3. Niklaus Wirth, Algorithms + Data Structures = Programs, Prentice-Hall Series in Automatic Computation, 1986. 4. Aaron M. Tenenbaum, Y. Langsam, Moshe J. Augenstein, Data Structures Using C., PHI Learning, 2009. Evaluation Method Item Weightage (%) Quizzes 10 Mid term 25 End term 40 Lab mid term 10 Lab End Term 15', updated_at = now() where id = 'data-structures-algorithms';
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
CO4 Total (Lectures + Tutorials) 20+20= 40(L) + 12(T)= 52', references_text = '1. An Introduction to Mechanics (second edition), Daniel Kleppner, and Robert J. Kolenkow, Cambridge University Press. 2. Vibrations and Waves, The M.I.T. Introductory Physics Series, A P French, CBS. Reference books: 1. Engineering Mechanics: Dynamics, SI Version (Paperback), 1 January 2018, J.L. Meriam, L.G. Kraige, J.N. Bolton, Wiley. 2. Mechanics (In SI Units): Berkeley Physics Course Vol 1 (Paperback), 1 July 2017, Charles Kittel, Walter Knight, Malvin Ruderman, Carl Helmholz, Burton Moyer. 3. Waves (In SI Units): Berkeley Physics Course Vol 3 (Paperback), 1 July 2017, Frank S Crawford Jr., McGraw Hill Education. Evaluation Method Item Weightage (%) Associated Cos Quiz-1 5 CO1 Quiz-2 5 CO3 Quiz-3 5 CO2 Quiz-4 5 CO4 Midterm 30 CO1, CO3 Final Examination 50 CO1, CO2, CO3, CO4', updated_at = now() where id = 'classical-physics';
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
5.4 File Structure and file handling functions 3', references_text = '(IEEE format): Text Book: 1. H. M. Deitel, P. J. Deitel, C: How to program, 8th edition, Pearson Education. Reference books: 1. Brian W. Kernighan, Dennis M. Ritchie, The C Programming Language, 2nd ed., Prentice Hall. 2. Forouzan, B.A & Gilberg R. F., “Computer Science”: A Structured Programming Approach Using C, 3rd ed, Cengage Learning 3. Steve McConnell, “Code Complete: Practical Handbook of Software Construction” Volume 1, Microsoft. Evaluation Components Item Weightage Associated CO Theory Quiz-1 5% CO1, CO2 Quiz-2 5% CO3, CO4 Mid-term 20% CO1, CO2, CO3 End-term 45% CO1, CO2, CO3, CO4, CO5 Lab Assessment -1 5% CO1, CO2 Assessment -2 5% CO1, CO2, CO3, CO4 End-term 15% CO1, CO2, CO3, CO4, CO5', updated_at = now() where id = 'programming-problem-solving';
update public.course_information set learning_objective = 'Discrete mathematics is the study of mathematical structures that are fundamentally discrete rather than continuous. In contrast to real numbers that have the property of varying smoothly, the objects studied in discrete mathematics (such as integers, graphs, and statements in logic) do not vary smoothly, but have distinct, separated values. Research in discrete mathematics substantially increased in the late twentieth century partly due to the development of digital computers, which operate in discrete steps and store data in discrete bits. The objective of this course is to introduce the students to the fundamentals of discrete mathematics as used in the field of computer science. It will be attempted to teach the subject in such a way that is interesting and fruitful for both the students having a natural affinity for the beauty of abstract reasoning as well as for the students who are primarily interested in its practical applications.', course_outcomes = '["Understand the concepts of Sets, Functions and Relation.", "Understand the concepts of formal statements and prove them using proof techniques.", "Apply concepts from combinatorics to relevant problems.", "Analyze graphs and its properties using mathematical proofs."]'::jsonb, course_topics = 'UNIT-I (SET THEORY, FUNCTIONS AND RELATIONS) . Set Theory: Definition of Sets, Venn Diagrams, Cartesian products, Power sets, Cardinality and Countability (Countable and Uncountable sets), Computer Representation of a Set. 3 CO1Function: Domain, Range, One-to-One, Onto Inverses and Composition One-to-One Correspondence 2 Relation: Definition, types of relation, composition of relations, domain and range of a relation, pictorial representation of relation, properties of relation, partial ordering relation. 2 Department of Computer Science & En

UNIT – II (MATHEMATICAL LOGIC) Propositional logic: Proposition logic, logical connectives, truth tables, tautologies, contradiction, normal forms (conjunctive and disjunctive), modus ponens, modus tollens, validity and satisfiability Predicate logic: Predicates, Quantifiers, Rules of Inference for Quantified Statements 6
CO2 Notion of proof: Proof by implication, converse, inverse, contrapositive, negation and contradiction, direct proof, proof by using truth table, proof by counterexample. Induction over natural numbers 3

UNIT – III (COMBINATORICS) Foundations of Counting: Basic rules of Counting, Pigeonhole principle, Permutations, Derangements, Combinations, Permutations and combinations with repetitions, The Binomial Theorem, Inclusion-Exclusion Principle, Binomial coefficients, and Pascal''s triangle. 5
CO3 Inductions & Algorithms: The division algorithm, Divisibility Properties, Mathematical Inductions (Weak & Strong), algorithms Correctness, The growth of functions. Number Theory: Modular Arithmetic, Prime Numbers and GCD, Linear Congruence Equations and Chinese Remainder Theorem, Fermat''s Little Theorem, Primality Testing. 5 Recursion: Recursively defined functions, Homogeneous and Heterogeneous recurrence relation, solving recurrence relation, Master method, Generating Functions, and its applications. 5

UNIT-IV (GRAPHS AND TREES) Graph Theory: Graph and subgraphs, paths, cycles, Euler and Hamiltonian graphs, bipartite graphs, graph isomorphism, planar graphs on graphs, undirected graphs, directed graphs, graph isomorphism. 9
CO4', references_text = '1. Discrete mathematics and its applications, Kenneth H. Rosen. Tata McGraw Hill Education Private Limited, 2012, Seventh editions. Reference books: 1. Discrete Mathematics with Applications, Thomas Koshy. Elsevier. 2. Discrete mathematical structures, Bernard Kolman, Robert C. Busby, and Sharon Cutler Ross: Prentice Hall PTR, 2005. 3. Foundations of Discrete Mathematics, Joshi K. D., New Age International (P) limited. 4. Number Theory, David M. Burton:. 6th Edition, Tata McGraw Hill Education Private Limited, 2007. 5. An Introduction to the Theory of Numbers, G.H. Hardy, and Edward M. Wright:. Oxford University Press. Department of Computer Science & En ISBN: 9780198533108. 6. Graph Theory with Applications to Engineering and Computer Science, Deo Narsingh:. Prentice Hall of India Private Limited, 2001.', updated_at = now() where id = 'discrete-mathematics';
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
5.5 Design of data subsystem and control subsystem', references_text = '1. Ercegovac M., Lang T. & Moreno J. H., “Introduction to Digital Systems”, John Wiley, 2009. 2. Mano M. M. and Ciletti M. D., “ Digital Design”, Edition 5th. Prentice-Hall, Inc., Upper Saddle River, NJ, USA, 2013. Reference Books: 1. Brown S. and Vranesic Z., “ Fundamentals of Digital Logic with Verilog Design”, Edition 2 nd, McGraw-Hill, Inc., New York, NY, USA, 2007. Tools Used: Xilinx Vivado Design Suite Evaluation Method Item Weightage (%) Quiz/Assignment 15% Mid-Term 20% End Term 40% Lab Evaluations 25% LNMIIT Jaipur', updated_at = now() where id = 'digital-systems';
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
5.2 Sequential circuits latches and RS, D, JK, and T flip-flops. 3', references_text = 'Text Books: 1. Fundamentals of Electric Circuits, Charles Alexander and Matthew Sadiku. 2. Foundation of Electrical Engineering, Leonard S Bobrow. 3. Digital Design, M. Morris Mano. Reference books: Sedra and Smith; Taub and Schilling; A. Ramkalyan; Cunningham and Stuller.', updated_at = now() where id = 'basic-electronics';
update public.course_information set learning_objective = 'The course explores universal human values and multiple frameworks of ethical conduct for engineers , encompassing both external standards of behaviour and practices, as well as internal sets of goals to achieve the awareness necessary for success as a professional in the contemporary world. The course encompasses both Western and Eastern theories of ethics, as well as specific issues related to identity, well-being, and professional responsibilities and sensitisation . It draws from philosophical and psychological studies of happiness to see the overlapping reach of human values and ethics across disciplines and cultures.', course_outcomes = '["Understand universal human values and various Indian and Western theories of ethics.", "Comprehend various facets of happiness and their role in overall well-being", "Analyse the role of representation in the perception and construction of the self (cultural identity) and its repercussions", "Examine the holistic concerns of human ethics and professional behaviour", "Apply the various theories of ethics through brief presentations on real-life instances"]'::jsonb, course_topics = 'UNIT I Understanding Ethics: Values and Contexts Ethics in Theory and Practice ● Why a course on Human Values and Ethics? ● Secular outlook on Human Values ● Good and Evil [Devdutt Pattanaik’s “Not Quite Avatar”] ● Hedonism and Ethical Hedonism ● Pleasure Paradox ● Discussion on Doctor’s Dilemma/Classic trolley problem ● Utilitarianism and Deontological Ethics [Kant and Bhagavad Gita] ● A Case Study on Utilitarianism and Kantian Ethics 10
CO1

UNIT II Happiness: Harmony in Self ● Introduction: “Happiness”: A Short Film by Steve Cutts ● Authentic Happiness and Well-being: Martin Seligman ● Ted Talk by Martin Seligman on ''PERMA and Signature Strengths'' ● Tal Ben Shahar’s SPIRE Model ● Ted Talk by Matthew Ricard on ''The Habits of Happiness'' and the concept of mind training ● Ted Talk by David Steindl-Rast “Want to be Happy: Be Grateful” 5
CO2

UNIT III Ethics of Identity: Individual and Society ● Ethics of Identity (Self and Representation) ● Religious divide; Casteism; Racism; Gender and Patriarchy ● Cosmopolitanism: thinking beyond stereotypes and prejudices through empathetic understanding ● Ted Talk by Thandie Newton on ''Embracing Otherness, Embracing Myself'' ● Ted Talk by Anand Giridharadas: ‘A Tale of Two Cities’ 5
CO3

UNIT IV Ethics and Professionalism: Holistic Concerns ● Justice (Retributive and Distributive) ● Professional Ethics in the Age of AI: Accountability, Transparency, and Bias ● Digital Labour and Automation: Ethical Questions for the 10
CO4 The Modern Workforce ● Ethical Dilemmas in Medical Decision-Making: Autonomy, Consent, and Beneficence ● Climate Justice and Professional Accountability: Narmada River Dam Case Study ● Organisational Ethics: Conflict of Interest; Ethics of Whistleblowing: Duties, Risks, and Organisational Accountability; Bhopal Gas Tragedy (1984) ● Corporate Social Responsibility (CSR) as Professional Ethical Practice

UNIT V Application of Holistic Understanding of Human Values and Ethics Group Seminar Presentations applying the theories and practices studied in the course 10
CO5 Reference Books and Learning Resources: ● Stanford Encyclopaedia of Philosophy. <plato.stanford.edu> ● Seligman, Martin. Authentic Happiness. London: Nicholas Brealey. 2011. ● Online resources from NPTEL/Coursera/Other web material', references_text = 'and Learning Resources: ● Stanford Encyclopaedia of Philosophy. <plato.stanford.edu> ● Seligman, Martin. Authentic Happiness. London: Nicholas Brealey. 2011. ● Online resources from NPTEL/Coursera/Other web material', updated_at = now() where id = 'value-education-ethics';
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
CO5 5.1. Path, Length of Path, Contour integrals, ML Inequality, dependence of integral upon the endpoints of a path, Cauchy-Goursat Theorem, Generalized Cauchy Integral formula for simply connected domains 4 5.2. Power series, the radius of convergence, analyticity of power series, power series representation of analytic function 2 5.3. Laurent Series; methods of obtaining Laurent Series 1 5.4. Classification of isolated singularities, Cauchy Residue Theorem, Evaluation of some real integrals by using Cauchy’s Residue Theorem. 5', references_text = '1. M.T. Nair and A. Singh, Linear Algebra, Springer, 2018. (Unit I - III) 2. Erwin Kreyszig, Advanced Engineering Mathematics, 9th edition, Wiley publishers. (Unit IV- V) Reference books: 1. G. Strang, Linear Algebra and Its Applications, Thomson Brooks/Cole, 2007. 2. S. Kumaresan, Linear Algebra, A Geometric Approach, Prentice Hall India, 2008. 3. B. Kolman and D.R. Hill, Elementary Linear Algebra with Applications, 9th edition, Pearson Education, 2008 4. J.W. Brown and R.V. Churchill, Complex Variables and Applications, McGraw Hill. 5. D.G. Zill and P.D. Shanahan, A first course in Complex Analysis with Applications, Jones and Barlett publishers, 2003.', updated_at = now() where id = 'linear-algebra-complex-analysis';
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
4.3 Collaborative Technical Presentation (CT 4) 37- -', references_text = 'Textbook: No single textbook Reference books: 1. Alred, G., Brusaw, C., & Oliu, W. Handbook of Technical Writing 2. Microsoft Writing Style Guide 3. Practical English Usage by Michael Swan 4. The Complete Stylist and Handbook, Second Edition by Sheridan Baker 5. Purdue OWL (for academic writing) 6. English Conversation Practice by Grant Taylor 7. Gerson J., & Gerson, M., Technical Writing, New Delhi: Pearson. 8. Riordan, D. G., Technical Communication, New Delhi: Cengage. Topics Lectu re Hour s CO Mapping UNIT – I Technical Writing 1.1 Syntax in Context 1-3 10 CO11.2 Essentials of Writing 4-6 1.3 Paragraph Development & Argumentation 7-8 1.4 Technical Editing and Revision 9-10 UNIT – II Academic Reading and Summarizing 10 CO2 2.1 Critical and Analytical Reading 11-12 2.2 Précis & Summarization 13-14 2.3 Listening and Summarizing TED Talks 15-16 2.4 Professional Correspondence (Email, Memo, Report) 17-20 UNIT – III Functional Language in Context 9 CO3 3.1 Essentials of Public Speaking 21-22 3.2 Functional Expressions for Communication 23-24 3.2 Functional Expressions and Workplace English 25-26 3.3 Impromptu Speaking (CT 1) 27-28 UNIT – IV Language Lab 12 CO4 4.1 Building and enacting workplace dialogues (CT2) 29-32 4.2 Group Discussion (CT3) 33-36 4.3 Collaborative Technical Presentation (CT 4) 37- - Other Resources 1. British Council Teaching English Reference Material & worksheets 2. IELTS General and Academic Reading and Writing Reference 3. TESOL Resources 4. TED Talks 5. Class notes and handouts.', updated_at = now() where id = 'technical-communication-english';
-- END GENERATED CIF DETAILS --

notify pgrst, 'reload schema';
