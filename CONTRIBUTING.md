# Contributing to Ratchet

Thanks for helping. Please read the [Code of Conduct](CODE_OF_CONDUCT.md) first.

## Report a bug

Open an issue with the bug report form: https://github.com/ratchet-design/ratchet/issues/new/choose

Include:

- the Ratchet version
- your OS
- the output of `pixi run check`
- the part's `log.jsonl`

Do not post confidential part files. Ratchet gives unverified screening estimates (see "Limits and disclaimer" in the README).

## Ask a question

Use GitHub Issues with the question form: https://github.com/ratchet-design/ratchet/issues

## Report a security problem

Do not open a public issue. Use GitHub's private vulnerability reporting: the Security tab of the repository, or https://github.com/ratchet-design/ratchet/security/advisories/new

## Propose a change

- For anything larger than a small fix, open an issue first and describe the change.
- Keep one change per pull request.
- Fill in the pull request template.
- Update the docs when behaviour changes.

## Development setup

Install pixi (see https://pixi.sh), then:

    git clone https://github.com/ratchet-design/ratchet
    cd ratchet
    pixi install

## Tests

    pixi run check     # imports (prints "imports ok")
    pixi run test      # every test file (run_tests.py)
    pixi run bench     # benchmarks (tests/test_bench.py)

`pixi run test` ends with `N passed, M failed out of K test files`. Run it before you open a pull request.

`pixi run bench` is long (about an hour), so `run_tests.py` skips it unless you pass `--bench`.

The two browser tests (`tests/test_part_layout.py`, `tests/test_part_text.py`) need Playwright, which is not in the pixi environment. They are listed as `not run` there. Run them with a Python that has pytest and playwright:

    python -m pytest tests/test_part_layout.py tests/test_part_text.py

Single test files also run on their own, for example `python tests/test_fatigue.py`.

## License

Ratchet is GPL-3.0-or-later. By contributing, you agree that your contribution is licensed under GPL-3.0-or-later.
