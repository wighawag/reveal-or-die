# `with/all`

> This page describes the `with/all` branch of [template-commit-reveal](https://github.com/wighawag/template-commit-reveal/tree/with/all), where it is kept. Read anywhere else (a branch that merges this one, a project made from it), it describes where that code came from, and the paths it names are this branch's.

`with/pixi-js` and `with/nft-identity`, merged: the branch for a game that needs BOTH a pixi renderer and a token identity. reveal-or-die grows from it. [`TEMPLATE-TREE.md`](TEMPLATE-TREE.md) lists the variants.

**It is not "the games branch", despite its name, and it does not hold every variant** (`with/fuzd` is not in it; the indexer is `main`'s, behind its switch, so it is here too, off). A game takes the branch that supplies what it actually needs: one that draws with pixi and identifies a player by an account grows from `with/pixi-js` and never sees the identity axis; one that brings its own renderer grows from `main` or from `with/nft-identity`. What earns a branch is install weight rather than architecture, so a capability that is only code needs no branch at all.

## It carries no code of its own

A combination branch exists to show that its stems COMPOSE. The moment it holds a line that is on neither stem, it has become a third place to maintain something. So the rule for this branch is that its difference from the union of its stems is empty, and `.offshoot-divergences` says so under `[with/all]`: the section has no entry, and the check fails the day a file differs from both stems without one.

The two axes are disjoint file by file, which is what the two stems were shaped for: the renderer touches `web/src/lib/placement/render/`, `web/vite.plugins.ts` and the dependency files; the identity touches the contracts, the identity seam and what is at stake. [`README.pixi-js.md`](README.pixi-js.md) and [`README.nft-identity.md`](README.nft-identity.md) say what each changes and why.

## The e2e

`pnpm verify` runs no browser. The e2e suite is where the two axes are shown to compose in one: the same tests that click a real board, miss a reveal, run out of gas and recover a lost cycle run here against a game that is BOTH pixi-rendered and token-keyed (`pnpm --filter ./web test:e2e`; `web/TESTING.md` says how the run is set up).
