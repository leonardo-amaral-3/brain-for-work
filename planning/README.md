# planning/

The specs and task files of this project no longer live in this repository. The repo is public, and a
spec names real cards, machines and people; so each new spec lives in a private `planning/` folder next
to the maintainer's notes, outside the repo.

The layout is the same one the brain reads everywhere:

```
planning/<card>-<slug>/
├── spec.md          the single spec for the card (premises measured, acceptance criteria)
├── sensibilidade.json
└── tasks/           one file per task, in waves: `Toca:` (files it touches), `Depende de:`
```

The numeric prefix is the GitHub card number: the graph ties a feature to its card by it.

What this repository keeps instead: `examples/loja-exemplo/planning/`, a fictional workspace with two
specs in this exact format, used by the quickstart and the public eval.

In a workspace of your own, create `planning/` there and point the `planning` root of your
`brain.config.json` at it.
