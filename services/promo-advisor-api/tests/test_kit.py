"""The DA kit's own test scripts must keep passing inside this service."""

import subprocess
import sys

import pytest

from app.kit import KIT_DIR


@pytest.mark.parametrize(
    "script",
    [
        "run_plan_tests.py",
        "run_s4_tests.py",
        "run_replay_tests.py",
        "run_custom_target_tests.py",
        "run_monitor_tests.py",
    ],
)
def test_kit_scripts_pass(script: str) -> None:
    proc = subprocess.run(
        [sys.executable, f"tests/{script}"],
        cwd=KIT_DIR,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
    )
    assert proc.returncode == 0, proc.stdout[-2000:] + proc.stderr[-2000:]
