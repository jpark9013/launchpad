## This is a script or automation

- Write it in the language of the program it automates, and keep to one entry file with its settings at the top or as arguments. Use the language's own library before a package.
- It works on real files. Read first, say what it will do, and write results to a new file or folder. Offer a dry run for anything that changes, moves or deletes, and never overwrite the only copy.
- Check input before the long part starts, report progress in long loops, and end with a plain message and a non-zero exit code when something is wrong. Running it twice does no harm.
- Keep the calculations in functions that take values and return values, with tests and a small made-up sample in `sample/`.
- MATLAB: functions with `arguments` blocks and help text on top, one per file and named like it. Add a `buildfile.m` or a `tests/` folder with `matlab.unittest` tests. It runs without the desktop as `matlab -batch "main"`, and `results = runtests("tests"); assertSuccess(results)` runs the tests. Name every toolbox it needs in the README, and prefer base MATLAB. Launchpad's Marketplace has MathWorks' own MATLAB server, which lets a model run MATLAB where it's installed.
- Python: 3.11 or newer, `argparse`, `pathlib`, type hints, and a `requirements.txt` only if it needs packages. PowerShell: an advanced function with `-WhatIf`. Shell: `set -euo pipefail` and quoted variables. AppleScript: say which app needs permission under Privacy & Security.
- To run on a schedule, give the steps for that system's own scheduler (launchd, Task Scheduler or cron) instead of a program that stays open.
