"""Runs the kit's s4_target.py (CLI only) with its data files read from Postgres.

    python -m app.s4_runner <s4_target args>      (env: KIT_SCRIPTS = the runtime kit's scripts dir)

s4_target opens mock_data/output/*.csv itself; its module-level `open` is pointed at app.kitdata so those
files come from the kit_* tables, everything else (JSON in/out, knowledge YAML) from disk. Its own
process, so the patch never touches the API's threads.
"""

import os
import sys

from app import kitdata


def main() -> None:
    sys.path.insert(0, os.environ["KIT_SCRIPTS"])
    import s4_target  # noqa: PLC0415 - the kit's module, found through KIT_SCRIPTS

    s4_target.open = kitdata.open_csv  # type: ignore[attr-defined]
    sys.argv = ["s4_target.py", *sys.argv[1:]]
    try:
        s4_target.main()
    finally:
        kitdata.close()


if __name__ == "__main__":
    main()
