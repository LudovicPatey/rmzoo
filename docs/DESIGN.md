# RM Zoo — design of the database and the viewer

This document explains the concepts behind the database and why it is shaped
this way. The short version:

> The database stores **only atomic, cited facts** (a theorem from a paper,
> one fact per entry). Everything else — equivalence classes, the diagram,
> separations obtained by preservation of properties, which formulation to
> display — is **derived** by a small inference engine, and every derived fact
> carries a proof tree that ends in citations.

## 1. Concepts

### 1.1 Reductions (the "over what?" question)

Every implication or separation is stated *relative to a notion of reduction*.
Reductions form a partial order by **strength**: a finer reduction gives more
information.

```
   RCA₀*              sW
     │              ╱    ╲
   RCA₀           W       sc
     │      ╱  ╱  │  ╲   ╱  ╲
     │    gW  cW  aW   c     soc
      ╲    │         ╱
         ω (ω-models)
```

(`a` above `b` means "a reduction at `a` yields a reduction at `b`". soc, the strong
omniscient computable reduction of Monin and Patey, asks the instance of the second problem
to exist, not to be computable: it yields no other reduction, and its separations are
combinatorial ones. cW, the continuous Weihrauch reduction (≤W relative to some oracle),
and aW, the arithmetic Weihrauch reduction (arithmetic functionals), are coarser than W and
yield no other reduction: an oracle, or an arithmetic functional, may solve the problem
outright. Their separations are topological (cW) or hold up to arithmetic (aW) ones, and
give separations at W and sW.)

Two transfer rules follow, and they are the backbone of the engine:

* an **implication** at a finer reduction holds at every coarser one
  (`Q ≤_W P` ⇒ `Q ≤_c P` ⇒ `Q ≤_ω P`);
* a **separation** at a coarser reduction holds at every finer one
  (`P ⊬_ω Q` ⇒ `P ⊬_{RCA₀} Q` ⇒ `P ⊬_{RCA₀*} Q`).

Reductions are data (`data/reductions.yaml`), not code, so adding e.g.
"provability over RCA₀ + BΣ⁰₂" or "computable reduction with finitely many
parallel uses" is a matter of adding a node and saying which reductions it is
finer/coarser than.

Each reduction has a **domain**: proof-theoretic reductions and ω-models
compare arbitrary statements; Weihrauch-style reductions only compare
*problems* (Π¹₂ statements with an instance/solution reading). A first-order
schema such as BΣ⁰₂ simply does not appear in a Weihrauch diagram.

**How ω-models are read.** ω-implication reads statements *inside the model*: a
problem holds in an ω-model M when M satisfies "every instance has a solution",
with instances and solutions as M judges them (this is what provability over RCA₀
transfers). Weihrauch and computable reductions read *true* instances. The two
readings agree when ω-models judge instances and solutions correctly, which is the
case when they are defined arithmetically. A problem whose instances or solutions
are defined by a Σ¹₁/Π¹₁ condition (well-orders, ill-founded trees, trees with a
unique path, uncountable closed sets, Σ¹₁ codes) is marked `omegaAbsolute: false`
(inherited by operator statements and conjunctions). For such a statement the
engine does not turn a reduction over problems into an ω-model implication, nor an
ω-model separation into a separation over problems, and the properties defined
through instances and preserved by ω-implication (cone avoidance, preservation
properties) do not apply. Example: HYP solves every true instance of UC_ℕᴺ but not
Kleene's instance of C_ℕᴺ, yet as sentences C_ℕᴺ holds in every ω-model; mixing the
two readings once derived "ATR₀ does not prove C_ℕᴺ". The viewer shows the
reading on the About page (`warning` of the reductions) and on the statement page.

**Higher-order and constructive frames.** Third-order statements (`order: 3`:
functionals, arbitrary functions on the reals) are compared by `rca0`, read as
Kohlenbach's RCA₀^ω (the base statement `rca0omega`, bottom of `rca0` like `rca0`); RCA₀^ω is conservative over RCA₀ for second-order sentences
(Kohlenbach 2005, Proposition 3.1), so one relation covers both and implications chain
through third-order statements. Reductions without `higherOrder` (ω-models, RCA₀*, the
problem reductions) do not apply to them. `bish` is provability in Bishop-style
constructive mathematics: no classical reduction implies it or is implied by it. `el0` is
provability in EL₀, the intuitionistic counterpart of RCA₀ (RCA₀ = EL₀ + LEM; EL₀ ⊆ BISH),
finer than both `rca0` and `bish`: its implications hold in both, their separations hold
over it, and nothing flows between `rca0` and `bish` through it. Principles
already in the zoo (LPO, LLPO, WKL…) keep their statement and are read there as the
corresponding axioms; constructive-only principles (WLPO, MP, FAN, BD-N…) are classically
provable, recorded as folklore implications from RCA₀. The bases RCA₀^ω
(`order: 3`) and BISH, EL₀ show them; the base RCA₀ (`order: 2`) leaves out results
involving third-order statements.

### 1.2 Statements and formulations

A **statement** is one precise mathematical formulation — one node of the zoo.
A problem-statement records its *instances* and *solutions* in addition to its
definition, because the Weihrauch-style reductions are about that reading.

The same "principle" often has several formulations which are equivalent over
a coarse reduction but split over finer ones:

| principle | formulations | equivalent over | split over |
|-----------|--------------|-----------------|-----------|
| stable Ramsey for pairs | SRT²₂, D²₂ | RCA₀, ω | W |
| Ramsey for pairs | RT²₂, RT²₃, … | RCA₀, ω | c |
| pigeonhole | RT¹₂, RT¹₃, … | RCA₀, c | W |

We model this as: each statement may declare `formulationOf: <main>`, which
makes `<main>` the **main formulation** of the principle. This is purely an
*editorial* link — the equivalences themselves are ordinary cited results in
the results database, so the viewer can show *exactly at which reductions*
two formulations coincide, and the claim "they are equivalent" can never get
out of sync with the literature.

**Bases** (`data/bases.yaml`, `data/modes.yaml`). Readers often care about some
base systems only: RCA₀ and ω-models, RCA₀^ω (third-order statements), RCA₀*,
BISH and EL₀, computable reducibility (c, sc, soc) or Weihrauch reducibility (sW,
W, gW, cW, aW). The front page draws the diagram of all bases (finer above, as the
reductions), and "Base" in the header shows the same diagram on hover: the reader
selects the bases of interest, the main ones (`main: true`) being selected at
first. Each reduction is a base; RCA₀^ω is a second base on the reduction `rca0`
(`order: 3`: the results involving a third-order statement; the base `rca0` has
`order: 2`). A selection is a lens, not a change of the mathematics: the inference
always uses every result (a Weihrauch reduction still gives the computable one, a
provability result the ω-model one), and the selection only chooses what is shown.
Each base gives its property groups and whether it shows conservation results. A
result belongs to the bases of its reductions (`resultBases` in `site/js/bases.js`,
shared by the build and the viewer); a statement belongs to a base when a cited
result about it lives there, or when it is the base system of its reduction; the
build stores this as `_bases`. The frameworks of `data/modes.yaml` (reverse
mathematics, higher-order, constructive, weak, computable, Weihrauch) are presets
of the diagram. When not every base is selected, the viewer shows only:
* the statements of the selected bases: catalogue, related statements, the relations of the
  Position tab, the summary lines, search results first (others are marked), the
  front page counts and recent items;
* its reductions: the reduction pickers (the others are dimmed), the columns of
  the Formulations table, the mini-lattices of Compare, the preset zoos;
* its results: the Results tab and the Results page, the papers of the Literature
  page and their results, the questions (formal parts over its reductions, or,
  without formal parts, a statement of the selected bases).
The page of a statement outside the selection says so. The selection is
remembered in the browser, and set by `?bases=a,b` or `?mode=<framework>` in a
link. Selecting every base shows everything.

**Minor statements** (`minor: true`). The zoo aims to record every principle
studied in the literature, but a statement studied in a single paper, or of
secondary interest (a classical theorem equivalent to a Big Five system, a
technical variant), would flood the catalogue. Such a statement is a full member
of the database (results, inference, its own page), but it is hidden from the
catalogue unless "Minor statements" is ticked, left out of the home page count,
of the "implies N statements" counts and of related statements, and listed under
**Equivalent statements** on the overview of each statement equivalent to it
(Simpson's equivalents of WKL₀ on the page of WKL). Such statements are labelled
by their name in `\textsf{…}` rather than by an invented acronym.

**Misleading names** (`caution`). Some acronyms name different principles in
different papers or frameworks: PA is Peano arithmetic or the PA-degree problem,
HB(T) Hahn–Banach or Heine–Borel, PTT the polarized or the perfect tree theorem,
ATR, CWO and Σ¹₁-Sep are Big Five-level sentences but Weihrauch problems at the
level of UC_ℕℕ. Such a statement carries a `caution`, a short text (with `[@ref]`
citations and `[[id]]` links to the other statement) shown in a box at the top of
its page, as a "⚠ name" badge in the catalogue and in its hover card, and given to
the AI reader with the catalogue. The build warns when two statements share an
alias or a label and neither has a caution.

**Problem forms of comprehension.** As a problem, ACA is comprehension:
(X, arithmetical φ) ↦ {n : φ(n, X)}, which is Weihrauch equivalent to the finite
jumps ACA′ ((X, n) ↦ X⁽ⁿ⁾). The jump X ↦ X′ (J of Brattka et al., TJ of
Dzhafarov–Mummert, strongly Weihrauch equivalent to lim) is a separate problem,
TJ, equivalent to ACA₀ over RCA₀ only: it has Δ⁰₂ solutions, ACA does not.

When a diagram is drawn at reduction R, statements that are provably
equivalent at R are collapsed into one node. The displayed label is chosen by
(1) main formulation of a principle, (2) explicit `priority`, (3) the first
statement selected by the user. So at RCA₀ the node reads "SRT²₂ ≡ D²₂", while
at W the two are drawn separately.

**Compound statements** (`conjunction: [coh, srt22]`) are first-class
statements. Over theories and ω-models the engine knows that `P + Q` implies
both conjuncts and is implied by anything implying both. (Over Weihrauch-style
reductions a conjunction is not a problem; products would be a different
operator and are left for future work.)

**Flags.** `base: [reductions]` marks a statement as the bottom of the listed
reductions: RCA₀* is the bottom over RCA₀*, RCA₀ and ω-models; RCA₀ is the
bottom over RCA₀ and ω-models but is a genuine statement over RCA₀* (equivalent
to IΣ⁰₁). Computability-theoretic reductions have no named bottom; being
"computably true" is a property. `firstOrder: true` marks arithmetical statements true in ℕ, which
hold in every ω-model, so every statement ω-implies them. So do the sentences whose `form` is within
Π¹₁ (WO(ω^ω), a ∀Σ⁰₂ sentence): a true ∀X θ(X) with θ arithmetical holds of every set of an
ω-model. Asked of a sentence, "computably true" (a property of problems) is read through its
characterization: RCA₀ implies the sentence over ω-models.

**Weihrauch operations.** Problems obtained from others by the operations of
the Weihrauch algebra are statements with `op` (`jump`, `par` for the
parallelization P̂, `fin` for the finite parallelization P*, `ufin` for the unbounded
finite parallelization P^u* of Soldà and Valenti (Definition 5.1: the number of instances
used is decided by a functional reading their solutions), `diamond` for P⋄,
the closure under compositional product, `product` P × Q, `compose` for the
compositional product P ⋆ Q) and `args`. Results may name them with dotted ids,
created on the fly with their label, name and definition: `lpo.jump` (LPO′),
`llpo.par` (LLPÔ), `lpo.fin` (LPO*), `lpo.diamond` (LPO⋄), `cn.x.lpo` (C_ℕ × LPO),
`tcn.star.tcn` (TC_ℕ ⋆ TC_ℕ); operators apply left to right and parentheses
group: `cn.star.(lpo.jump)` is C_ℕ ⋆ LPO′. The engine knows the laws of the
algebra for the reductions marked `algebra` in `data/reductions.yaml`:
P ≤sW P′, P̂, P*, P^u*; P* ≤sW P̂, P^u*; P^u* ≤W P̂ (Soldà and Valenti, Proposition 5.2); P, Q ≤W P × Q ≤W P ⋆ Q; P × Q ≡W Q × P (so P × Q ≤W Q ⋆ P too); × and ⋆ are associative (Brattka and Pauly 2018, Proposition 4.2), so two products with the same factors, however ordered and bracketed, are equivalent, and so are two compositional products of the same problems in the same order (`(a.star.b).star.c` and `a.star.(b.star.c)`; rule op-comm); P ≤W P⋄, and P⋄ is closed
under × and ⋆; parallelizations, products, compositional products and ⋄ are
monotone for ≤W (parallelizations, finite or unbounded, also for ≤sW: Theorem 5.5 of
Soldà and Valenti for ^u*), but the jump is monotone for
≤sW only: P ≤W Q does not give P′ ≤W Q′ (the identity is below every problem,
its jump is lim). Over ≤cW (`algebra: weak`) the laws of ≤W hold, since they
relativize. Over ≤aW (`algebra: arithmetic`) products, parallelizations and jumps are
monotone and P′ ≡aW P (lim is arithmetic), but the engine applies no monotonicity of
⋆ and ⋄ nor the closure of P⋄ (they would need an arithmetic step between two
problems).

**Parts of a problem.** Two operators on Weihrauch degrees are written the same
way: `fop`, the first-order part ¹P (the strongest problem with solutions in ℕ
Weihrauch below P: Dzhafarov, Solomon and Yokoyama, Definition 2.1 and Theorem
2.2; Soldà and Valenti), and `det`, the deterministic part Det(P) (the strongest
single-valued function with codomain ℕ^ℕ Weihrauch below P: Goh, Pauly and
Valenti 2021, Definition 3.1 and Theorem 3.2): `wkl.fop` (¹WKL),
`(wkl.jump).fop` or `wkl-j.fop` (¹(WKL′)), `ds.det` (Det(DS)). Their laws hold over
≤W only and are seeded there (coarser reductions inherit them): ¹P ≤W P and
Det(P) ≤W P (not strongly in general: ¹BWT_k ≰sW BWT_k); Q ≤W P gives ¹Q ≤sW ¹P
and Det(Q) ≤W Det(P); a problem with the property `first-order` that is ≤W P is
≤sW ¹P, and one with the property `single-valued` (codomain ℕ^ℕ) is ≤W Det(P)
(rule op-part-max). ¹P is first-order and Det(P) single-valued and a cylinder
(`opHas` of these properties). Equivalences found by the engine carry the parts
along: once ¹WKL ≡sW C₂* is entered, ¹ of every problem Weihrauch equivalent to WKL
is known, and the statement page of such a problem shows its parts. "The part is
computable" is expressed by the properties `computable-fop` and `computable-det`
(the zoo has no statement for the identity). Papers on completions (C̄_ℕ, …) write them with overlines that text
extraction loses: check the rendered PDF before entering such results. These statements are hidden in
the catalogue unless "Weihrauch operations" is checked.

### 1.3 Tags

Free classification ("Ramsey theory", "Big Five", "induction & bounding", …),
defined in `data/tags.yaml`. Tags are human classification; they are never
used for inference. Statements can have any number of tags.

### 1.4 Properties

Separations in the field are almost always proved by exhibiting a
**property** preserved by one statement and not by another (cone avoidance,
PA avoidance, low basis, Π¹₁-conservation, …). We make this explicit:

```yaml
- id: cone-avoidance
  closedUnder: omega       # the reduction under which it is preserved
  direction: down          # if P has it and P ⇒ Q (over ω), Q has it
```

and the database records `property` results ("RT²₂ admits cone avoidance
[Seetapun–Slaman 1995]"). The engine then:

* propagates properties down implications (and failures up);
* derives a **separation** `P ⊬ Q` at `closedUnder` (hence at every finer
  reduction) whenever P has the property and Q fails it.

So adding a single property fact can yield dozens of separations, each one
justified by a proof tree showing which property was used. It also gives the
"common properties" view for free: the property matrix of a selection.

A property may be **characterized by the base system**
(`baseImplication: omega` on *computably true*): a problem has it exactly when
the bottom of that reduction implies it (RCA₀ ⇒ P over ω-models, i.e. P holds in
every Turing ideal). The engine then derives the property from that comparison
(RCA₀ ⇏ NON over ω gives "NON is not computably true") and conversely (a
published "computably true" gives RCA₀ ⇒ P over ω). The characterization holds for ω-absolute
statements only: for a statement with `omegaAbsolute: false` the ω-model comparison
reads instances inside the model and the property reads the true ones, so neither
gives the other (its value comes from the other rules). Values read back from the
separations reach the finer reductions at once: "NON is not computably true", from
an ω-model separation, gives the ≤c separations from first-order problems.

A question that asks several things is split into **sub-questions** (`parts` in
`data/questions.yaml`), each with its own comparisons or status. The viewer numbers
them, so one can say which are answered ("2 of 3 answered"), and the question's
status follows from theirs.

A property may also make a problem the **bottom of a reduction** (`bottomOf: c` on
*computably true*): a computably true problem P is computably reducible to every
problem Q, since an instance X of P computes an instance of Q and X itself computes a
solution of X (this assumes every problem has an instance computable from any set,
true of every problem of the zoo). Likewise a *first-order* problem (every solution is a
natural number: `bottomOf: sc`) is strongly computably reducible to every problem, since
every set computes a number, and a *uniformly computable* problem (`bottomOf: w`) is
Weihrauch reducible to every problem, through a fixed computable instance. The engine adds these implications (rule `prop-bottom`)
after the properties are known and before the separations.

These rules, and the laws P ≤W P × Q and P ≤W P ⋆ Q, need the target (the other factor)
to be **pointed**: to have a computable instance (Brattka, Gherardi and Pauly 2021,
Definition 4.1; equivalently id ≤W Q). Nearly every problem is, and the zoo assumes it by
default. A problem with no computable instance gets the property `pointed` with value
false (LAY, RD and id_MLR of Hölzl and Shafer, whose instances are ML-random sequences),
and the engine skips it, and any operation on it, as a target of these rules: a computable
problem is not below id_MLR, and C_ℕ is not below C_ℕ × id_MLR ≡W LAY.

Most properties are defined through instances and solutions ("every Z-computable
instance has a solution Y such that…"): they carry `domain: problems` and only
apply to statements that can be formulated as problems — problems, and sentences
that are not first-order (Π¹₂ principles entered as sentences, such as MTT² or
ATR₀). A sentence that cannot be read as a problem is marked `problemForm: false`.
The viewer says so instead of showing a column of "?".

Properties are related: `implies` lists the properties every statement with this
one also has (computably true ⇒ cone avoidance, low basis, …; low basis ⇒ weakly
low basis), and the engine propagates values both ways (failing the low₂ basis
means failing the low basis). `jointly` lists sets of properties that together
imply this one (a parallelizable cylinder is strongly parallelizable: P̂ ≤W P gives
P̂ ≤sW P); failing it with all the parts but one means failing the last. `closure: [ops]`
lists operations under which the problems with the property are closed from below:
a problem with it that lies above every argument of op(P…) lies above op(P…) (P⋄
and P ⋆ R for closure under ⋆, P̂ for parallelizability, P* and P × R for
idempotence). Contrapositively, a problem with it that is not above op(P…) but is above
its other arguments is not above P (P̂ ≰W Q with Q parallelizable gives P ≰W Q).
`below: {property: q, over: R}` says that what is
R-reducible to a problem with the property has q on its true instances: a problem
c-reducible to a first-order one is computably true, even when the first-order
problem is not ω-absolute (Σ¹₁-C_ℕ). The **lowness hierarchy**
low → weakly low → low₂ → weakly low₂ → … is infinite: its members are marked
`optional`, and a
new level is added to `data/properties.yaml` when a paper proves something about
it (ACA₀'s failure, true at every level, is recorded at the highest level present).
Preservation of hyperimmunities is another chain (Patey's thesis, Definition 6.2.2):
countably many sets → k sets for every k → 3 → 2 → one. TS²₃ preserves 2 but not 3,
RT²₂ one but not 2, FS² every finite number but not countably many; a statement
page shows the strongest level a statement has and the weakest it fails.

**Groups of properties** (`group`): computability-theoretic (cone avoidance, basis
theorems, preservation properties), proof-theoretic (Π¹₁-conservation) and Weihrauch.
The statement page lists them in separate tables; a mode shows the groups listed in
its `properties` field (the Weihrauch mode shows only the Weihrauch ones).

**Weihrauch properties** are properties of a Weihrauch degree (Brattka, Gherardi and
Pauly, *Weihrauch complexity in computable analysis*): cylinder, idempotent,
(strongly) parallelizable, closed under compositional product, finitely tolerant,
fractal, countably irreducible, join-irreducible. They are not preserved downwards
but invariant under equivalence (`direction: equiv` over ≡W, or ≡sW for the strong
ones), so they separate nothing by themselves. The engine also reads them from the
algebra of the Weihrauch lattice:
* `selfOp`: the statement has the property exactly when it implies the operation
  applied to itself (idempotent: P × P ≤W P; parallelizable: P̂ ≤W P; closed under
  compositional product: P ⋆ P ≤W P), so an equivalence with P̂ gives
  parallelizability and a separation from P × P a failure of idempotency; a cited
  value gives the implication back.
* `opHas`, `opKeeps`: operations always produce the property (P̂ is parallelizable, P*
  idempotent, P⋄ closed under ⋆, P ⋆ Q a cylinder, P′ finitely tolerant and a fractal),
  or keep it (the jump of a cylinder is a cylinder).
* `lift`: for a cylinder P, every Q ≤W P satisfies Q ≤sW P (Proposition 3.5), so the
  engine lifts the Weihrauch implications of P to strong ones. This uses the cited
  cylinders and the laws on operations only.
* `eliminates: {side, factor}`: choice elimination. A total fractal P below Q ⋆ H
  with H ≤W C_ℕ (H applied first: `side: right, factor: cn`) is below Q (Theorem
  7.15); a single-valued P (equivalent to a single-valued map into a computable
  metric space) below H ⋆ Q with H ≤W C_{2^ℕ} ≡sW WKL (`side: left, factor: wkl`) is
  below Q (Theorem 7.25). Contrapositively, P ≰W Q gives P ≰W Q ⋆ H (rule
  prop-elim). Like the lift, the implications use the cited values and the laws on
  operations only; the separations use every derived value. The degenerate case
  P ≤W C_ℕ (P is then computable) is not derived: the zoo has no computable bottom
  over W.

Two Weihrauch properties are preserved downwards (`direction: down`) and so separate:
*reducible to a problem with finite codomain* (over cW: C_ℕ fails it even relative to
an oracle, Soldà and Valenti 2022, Theorem 2.1; kept by × and ⋆, `opKeeps` on a down
property) and *computable first-order part* (over W: densely realized problems such
as NON, NHA and COH have it, Brattka and Pauly 2018, Proposition 6.3; LLPO fails it).

**Errata** (`data/errata.yaml`). When a paper states something false (a theorem
extended to a case where it fails, a reduction claimed strong where only the
Weihrauch one holds) or prints a statement with its sides swapped, the database
records the correct fact, and an erratum records the place, what the paper says,
the correction and its sources (`kind`: misprint, error, or gap in a proof). The
paper's page lists its errata.

**Conservation properties.** Π¹₁-conservation over RCA₀, over RCA₀ + BΣ⁰₂ and over
RCA₀ + IΣ⁰₂ are three proof-theoretic properties, with no implication between them:
RCA₀ + P may be Π¹₁-conservative over RCA₀ while T + P is not over T (T = BΣ⁰₂ or
IΣ⁰₂), and conversely. A conservation result `{statement: S, base: B}` means that
B + S is Γ-conservative over B, where B is the base system (RCA₀ + BΣ⁰₂ for `bsig2`;
RCA₀, RCA₀* or PA for those base statements); S may repeat B as a conjunct
(`bsig2-coh`), which changes nothing. Their values are read from the conservation results (conservation for a larger class gives
it, failure for a smaller class refutes it), the base system has the property over
itself, and they pass down implications, so WKL₀ + GP²₂ conservative over BΣ⁰₂ makes
GP²₂ so. A sentence whose `form` is in the class and that the base system does not prove
fails the property (rule cons-unprovable), and so does every statement implying it: PΣ⁰₁ and
WO(ω^ω) are not Π¹₁-conservative over RCA₀. Other conservation results (∀Π⁰₃, ∀Π⁰₄, over RCA₀* or IΣ⁰₃) stay in the results.

**Concepts** (`data/concepts.yaml`) define the words statement definitions use
(coloring, homogeneous set, stable coloring, tree and path, cohesive set, DNC
function, rainbow…), each following a source with its number (mostly Dzhafarov and
Mummert's textbook). The build attaches a concept to every statement whose
definition, instance or solution matches one of its patterns (`_concepts`), except
those listed in `skip` where the word means something else (RSAT's homogeneous sets
of atoms); the overview of the statement page lists them under **Concepts**.

**Arithmetical bases** (every computable instance has a Δ⁰ₙ, Σ⁰ₙ or Π⁰ₙ
solution) are not preservation notions: they cannot be iterated to build
ω-models. A Δ⁰ₙ basis passes along computable reductions (`closedUnder: c`), so it
still yields separations over c and finer reductions; Σ⁰ₙ and Π⁰ₙ bases pass along
no reduction (a set computable from a Σ⁰ₙ set need not be Σ⁰ₙ), so they have no
`closedUnder` and are only related to the other properties (Δ⁰ₙ ⇒ Σ⁰ₙ, Π⁰ₙ ⇒
Δ⁰ₙ₊₁; low ⇒ Δ⁰₂, low₂ ⇒ Δ⁰₃). A consequence: a Π⁰₂ basis for RT²<∞ says nothing
about RT²₂ to the engine; each statement needs its own citation.

**What a statement page lists.** The implications between properties form a
diagram (no cycles: the build checks it). A statement page and the compare
matrix list only its extremal properties (`salientProps` in the engine): the
strongest properties it has and the weakest it fails (the others follow; a
toggle shows them), and the open ones. An open main property is always listed;
an open `optional` one only when it lies in a gap (it implies a property the
statement has and is implied by one it fails) and is the strongest or weakest
open property of that gap. For COH (weakly low basis ✓, low basis ✗) the gap
shows Δ⁰₂, Σ⁰₂ and Π⁰₂ bases as open.

### 1.5 Results (the atomic facts)

`data/results/*.yaml`. Four kinds:

| kind | meaning |
|------|---------|
| `implication` | `from` implies `to` over `over` (i.e. `to ≤_over from`) |
| `separation`  | `from` does **not** imply `to` over `over` |
| `equivalence` | shorthand for two implications |
| `property`    | `statement` has (`value: true`) or fails (`false`) `property` |

Every result has `refs: [{ref: <bibkey>, loc: "Theorem 3.1"}]` and optional
`note`. A result with no reference must be marked `folklore: true` — so the
database distinguishes "trivial/folklore" from "missing citation".

**Provenance.** Folklore results carry a `justification`:

```yaml
justification:
  kind: restriction | reduction | classical | personal-communication | unreferenced
  text: "A 2-coloring is a 3-coloring with the same homogeneous sets."
  by: ai            # present when the argument was written by an AI assistant
  steps: [ "…", "…" ] # optional: a longer proof, one step per item
```

A longer argument keeps its claim and strategy in `text` and puts the proof in
`steps`. The viewer numbers the steps, collapsed under the result, and expanded
on the result's own page `#/result/<key>` (linked from the result), so a proof can
be read and shared on its own.

Results that were not taken from the literature at all, but derived by an AI
assistant, must have a justification and are marked by their `provenance`:
`direct` for an immediate consequence of a cited result (a specialization, a
restriction of its instances: justification kind `restriction`), shown like
folklore as "direct" with "argument by AI"; `ai` for any other derivation (a
reduction, an argument from several results), shown "AI-derived". They live in
`data/results/ai-derived.yaml`, and the Results page can filter by provenance, so
they can be reviewed and either confirmed (add a reference, drop `provenance`) or
removed.

Results are grouped into files by topic, but nothing depends on the grouping;
a natural contribution workflow is "one paper → append its theorems".

### 1.5b Formula classes

Conservation results ("T is Γ-conservative over S") and the `form` of a
statement refer to syntactic classes defined in `data/classes.yaml`: each class
has a notation, a definition, older notations (`aliases`, e.g. Π̃⁰₃ for ∀Π⁰₃)
and the classes it `includes`. The engine closes `includes` transitively, so a
Π¹₁-conservation result also applies to ∀Π⁰₄, Π⁰₃, … sentences. The About page
lists the classes with their definitions. The levels of the hierarchies need no
entry: a result or form naming `Pi0n`, `Sig0n`, `Pi1n`, `Sig1n` or `uPi0n` (Π¹₃,
Σ⁰₅, ∀Π⁰₅…) gets a generated class with its notation, definition and inclusions
(Π¹ₙ₊₁ ⊇ Π¹ₙ, Σ¹ₙ; Π¹₁ ⊇ arithmetical and ∀Π⁰ₙ; Π¹₂ ⊇ rΠ¹₂); the file keeps the
special classes and hand-written definitions.

### 1.5a Parametric results

A theorem with parameters ("for all n ≥ 1, RTⁿ⁺¹₂ ≰c RTⁿ₂") is an entry of
`data/parametric.yaml`: its statement in TeX (`text`), its source (`refs`), the
ranges of its parameters (`params`, optionally restricted by `where`) and fact
templates whose ids contain expressions in braces (`rt{n+1}2`,
`llpo{rep('.jump', n)}` for n jumps; a template may have its own `where`). The
build generates the instances whose base statements exist, citing the source at
"Proposition 25-2.19 (n = 3)" and marked `instanceOf`; an instance entered by hand
(written `wkl-j.fop` or `wkl.jump.fop`, `(lpo.jump).diamond` or `lpo.jump.diamond`)
is linked instead of duplicated. In the viewer, hovering (or focusing) an instance
shows the general statement and its source.

### 1.5c Open questions

`data/questions.yaml` records the questions stated in the literature. A
question is either free text with a hand-written status, or *formal*: a list of
comparisons `{from, to, over}`. For a formal question the status is computed
(`questionStatus` in the engine): resolved if the engine settles every
comparison, partial if it settles some. Its answering papers are the citations
of the proofs, restricted to papers that appeared after the question was first
asked, unless `resolvedBy` names them. This keeps the list of open problems in
sync with the results: nobody has to remember to close a question.

### 1.6 References

Each reference may record how far it was read when the database was built:
`read: pdf-zotero | pdf-arxiv | pdf-oa | abstract | screened` (absent: not read). Only
`pdf-*` entries had their full text parsed; `abstract` entries were read from
their abstract only (so theorem numbers may be missing), and `screened` ones
were only scanned by keywords. The Literature page can filter on this status. The texts
themselves are kept in a git-ignored local cache (`cache/fulltext/`, filled by
`scripts/fulltext.mjs`), so that papers can be mined again without being
downloaded again.


`data/references.yaml`, keyed by citation key; author list, title, venue,
year, DOI/URL. Statements cite references with a *role*: `origin` (where it
was introduced), `rm` (first reverse-mathematical analysis), `survey`.
The literature page lists, for every paper, the statements it introduced and
every result citing it.

## 2. The inference engine (`site/js/engine.js`)

Facts are `I(R,a,b)` (a implies b over R), `N(R,a,b)` (a does not imply b
over R), and `Has(p,s)` / `Lacks(p,s)`.

**Storage.** The engine runs in the browser at every launch and derives millions of facts,
so each implication and separation is stored compactly (`FactTable` in the engine). It
keeps a one-byte rule code and one number: the middle statement of a transitivity step,
the other reduction of a coarsening or refinement, the property of a separation. These are
held in arrays indexed by the statements in the domain of the reduction, together with
bit sets by row and by column. Transitivity and the weakening rules compare those bit sets
32 statements at a time. Only the rare facts with richer proofs keep a justification
object, and `get` rebuilds the justification object of every other fact when a proof is
shown. With 1619 statements, the derivation takes about 4 s in Node (20 s before) and
330 MB of memory (1.5 GB before).

Rules:

| rule | from | derive |
|------|------|--------|
| refl | — | `I(R,a,a)` |
| base | b is base | `I(R,a,b)` |
| ω-first-order | b first-order or of a `form` within Π¹₁, R = ω-like | `I(R,a,b)` |
| conj-elim / conj-intro | conjunctions | `I(R,a+b,a)`, `I(R,x,a)∧I(R,x,b) ⇒ I(R,x,a+b)` |
| trans | `I(R,a,b)`, `I(R,b,c)` | `I(R,a,c)` |
| coarsen | `I(R',a,b)`, R' finer than R | `I(R,a,b)` |
| base-lift | `I(R',a,B)`, `I(R,a,b)`, R' finer than R, B the base system of R (RCA₀ over RCA₀*) | `I(R',a,b)` |
| prop-down / prop-up | `Has(p,a)`, `I(Rp,a,b)` | `Has(p,b)` (and dually for `Lacks`) |
| prop-sep | `Has(p,a)`, `Lacks(p,b)` | `N(Rp,a,b)` |
| cons-unprovable | `N(Rp,B,s)`, p with `fromConservation: {base: B, class: Γ}`, the `form` of s in Γ | `Lacks(p,s)` |
| prop-equiv | `Has(p,a)`, a ≡ b over Rp, p a Weihrauch property | `Has(p,b)` (and for `Lacks`) |
| prop-self | `I(Rp,a,op(a))` / `N(Rp,a,op(a))`, p with `selfOp` op | `Has(p,a)` / `Lacks(p,a)`; a cited value gives the `I` or `N` |
| prop-op | o = op(a…), op in `opHas` (or in `opKeeps` and the arguments have p) | `Has(p,o)` |
| prop-below | `Has(p,a)`, `Lacks(q,b)`, b ω-absolute, p with `below: {property: q, over: R}` | `N(R,a,b)` |
| prop-closure | `Has(p,a)`, `I(Rp,a,b)` for every argument b of o = op(b…), op in p's `closure` | `I(Rp,a,o)` |
| prop-closure (contrapositive) | `Has(p,a)`, `N(Rp,a,o)`, `I(Rp,a,x)` for the arguments x ≠ b of o = op(…), op in p's `closure` | `N(Rp,a,b)` |
| prop-joint | `Has(q,a)` for every q of a set in p's `jointly` | `Has(p,a)`; and `Lacks(p,a)` with all but one q gives `Lacks` of the last |
| prop-lift | `I(R,a,b)`, a has p with `lift: {from: R, to: R'}` (cylinder) | `I(R',a,b)` |
| prop-elim | `I(Rp,g⋆h,a)`, `Has(p,a)`, `I(Rp,F,h)`, p with `eliminates: {side: right, factor: F}` (side left: `h⋆g`) | `I(Rp,g,a)`; from `N(Rp,g,a)`: `N(Rp,g⋆h,a)` |
| refine | `N(R,a,b)`, R' finer than R | `N(R',a,b)` |
| weaken-left | `N(R,a,c)`, `I(R,a,b)` | `N(R,b,c)` |
| strengthen-right | `N(R,a,c)`, `I(R,d,c)` | `N(R,a,d)` |

Implications are saturated first (worklist), then properties, then
non-implications reduction by reduction from coarse to fine. Each fact
remembers the first rule that produced it; since direct results are seeded
first and the worklist is FIFO, proofs are short. The engine reports
**contradictions** (both `I` and `N` derived for the same pair) — these are
data errors, and the build fails on them.

Everything not derivable is **open**. The viewer distinguishes "open" from
"not applicable" (e.g. BΣ⁰₂ vs. a Weihrauch reduction).

## 3. The viewer

* **Catalogue** — searchable (acronym, name, aliases, definition, tags),
  faceted by tag, grouped by principle with formulations nested under the
  main one. Each card can be added to the *selection*.
* **Statement page** — in tabs (kept in the URL, `#/s/coh?tab=position`):
  *Overview* (definition, instance/solution reading, context, related
  statements), *Position* (formulations with their equivalence profile; what
  it implies / is implied by / fails to imply), *Properties* (with proofs),
  *Literature*, *Questions* (when there are some) and *Results* (grouped:
  implications and equivalences, separations, properties, conservation). **Related
  statements** (`site/js/related.js`) are those worth comparing it with: the
  ones studied in the same papers (results citing the paper, or its literature
  list), papers about many statements counting less and very common statements
  (ACA₀, WKL₀) slightly less, then the same tags; base systems, operator
  statements and formulations of the same principle are left out.
* **Review page** (`#/review`, `docs/REVIEW.md`) — proposals that are not part of
  the database (AI proposals that failed an automatic check, consolidation
  candidates) are shown there only. Signed-in researchers validate, invalidate
  and comment; a proposed result validated by someone and invalidated by no one
  is joined to the database in the viewer at once (marked “validated on the
  review page”) until the maintainer commits it with `scripts/review.mjs apply`.
* **Endorsements** (live instance, `docs/ENDORSEMENTS.md`) — researchers signed in
  with ORCID endorse results (“I have read the proof of this result and believe
  it is correct”): a green ✓ for one endorser, a bronze ✓ with the count for
  several, on every citation of the result; profiles `#/u/<ORCID iD>` list them.
  Endorsements refer to the result's identity (`resultKey`), are committed in
  `data/endorsements.yaml`, and are independent of the inference: an endorsed
  result is not treated differently by the engine. Signed-in readers can also
  report errors and comment (private messages to the maintainer).
* **Diagram** — for the selection and a chosen reduction: the Hasse diagram
  of the induced order (on equivalence classes), with optional separation and
  open-question arrows reduced to their non-redundant core (strongest
  hypothesis, weakest conclusion). Laid out by a custom layered
  (Sugiyama-style) algorithm: longest-path layering so that vertical position
  reads as strength, dummy vertices for long edges, barycentric crossing
  reduction, then smooth curves. Hovering a node highlights what it implies
  and what implies it; clicking an arrow shows its proof tree.
* **Compare** — the pairwise matrix of the selection across *all* reductions
  at once (each cell is a miniature of the reduction lattice coloured
  ✓/✗/?) and the property matrix.
* **Results / Literature** — the raw database, filterable, and the
  bibliography with what each paper contributes.

The state (selection, reduction, toggles) is in the URL, so diagrams can be
shared by link. On the live instance, a signed-in researcher can also save the
current diagram under a name (the same state: statements, reduction, toggles)
and reopen it later (docs/ENDORSEMENTS.md, "Saved diagrams").

## 4. Why not Graphviz?

Graphviz lays out an arbitrary digraph; here the graph is a *partial order*
with a very specific reading (up = stronger), heavy equivalence collapsing,
and two kinds of arrows of which only one (implications) should drive the
layout. A dedicated layered layout gives: stable vertical meaning, separation
arrows that don't distort the picture, HTML/KaTeX node labels, and
interactivity (hover cones, click-for-proof) without an SVG post-processing
step. The layout code is ~300 lines and has no dependency.

## Structured proofs

A long proof (an AI-derived result, or a review item of kind `proof`) is a structured
document rather than a list of steps: `justification.proof` in `data/results/`, `proof` in a
review item. The format, its checks and its rendering are in `site/js/proofdoc.js`:

```yaml
proof:
  summary: the claims and the strategy, in a few sentences   # optional
  blocks:
    - A paragraph ($…$ TeX, [@key] cites a paper, [[id]] a statement, [#Lemma A] a block).
    - { env: definition, label: Definition 1, text: "A set is thin if …" }
    - env: lemma            # definition, notation, construction, lemma, claim, proposition,
      label: Lemma A        # theorem, corollary, remark; part: a titled part of a proof
      title: commitment     # (a direction, a case), whose label is only a heading
      text: the statement
      proof:                # a list of nodes, like blocks
        - A paragraph.
        - { steps: [First step., Second step.] }      # numbered
        - { cases: [{ label: "Case 1.", body: [ … ] }] }
```

The viewer shows each environment as a framed block (theorem-like, definition-like,
remark), its statement in italics, its proof collapsed under "Proof" and closed by ∎; a
reference [#Lemma A] opens the enclosing proofs and scrolls to the block. Labels of named
blocks are unique within a proof; the build checks the structure, the references and the
citations. A validated review item of kind `proof` becomes AI-derived results whose
justification carries the whole proof (`itemResults` in `site/js/review.js`).
