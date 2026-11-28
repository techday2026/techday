"""The kit's data (mock_data/output/*.csv) stored in Postgres, and read from there by the kit scripts.

One table per file, `kit_<name>`, every column TEXT so values reach the scripts exactly as the CSV wrote
them (migrations/0004_kit_data.sql); `kit_datasets` holds each table's columns, load time and source.
A table is loaded from the vendored kit's CSV when it has never been loaded; an import from the Cấu hình
page replaces it, "reset" loads the kit's file again.

The kit stays unmodified: `patch_readers` points the in-process scripts' `read_csv` here, and
app/s4_runner.py does the same for s4_target's `open`. Reads are cached per process and refreshed when
`kit_datasets` changes (an import on another instance included).

Independent of app.kit, so the s4_target subprocess can import it.
"""

import csv
import io
import os
import threading
import time
from pathlib import Path
from typing import Any

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.store import now_iso

KIT_DATA_DIR = (
    Path(__file__).resolve().parents[1] / "kit" / "promo-advisor" / "mock_data" / "output"
)
MAX_IMPORT_ROWS = 200_000
VERSION_TTL_SECONDS = 5.0
LOAD_LOCK_ID = 7_340_202


# Who reads each table (from the kit scripts and app/kit.py), shown on the Cấu hình page.
USED_BY: dict[str, list[str]] = {
    "campaign_history": ["get_industry_benchmark", "design_plan", "estimate_campaign_change"],
    "campaign_perf": ["get_industry_benchmark", "design_plan", "estimate_campaign_change"],
    "dim_merchant": ["get_industry_benchmark", "design_plan", "form: merchant nội bộ"],
    "merchant_monthly_agg": ["get_industry_benchmark", "design_plan"],
    "merchant_customer_recency": ["get_industry_benchmark", "design_plan", "form: merchant nội bộ"],
    "merchant_location": ["suggest_target"],
    "user_profile_district_agg": ["suggest_target", "form: tỉnh / quận"],
    "replay_campaigns": [
        "fetch_campaign_performance",
        "monitor_campaign",
        "estimate_campaign_change",
        "màn Chương trình",
    ],
    "replay_daily": ["fetch_campaign_performance", "monitor_campaign", "màn Chương trình"],
}


class DataError(Exception):
    """Rejected import; the message is safe to show the user."""


def names() -> list[str]:
    """Datasets the kit ships (one per CSV file)."""
    return sorted(f.stem for f in KIT_DATA_DIR.glob("*.csv"))


def _table(name: str) -> str:
    if name not in names():
        raise DataError(f"không có bảng dữ liệu: {name}")
    return f"kit_{name}"


def _quote(col: str) -> str:
    return '"' + col.replace('"', '""') + '"'


_pool: ConnectionPool | None = None
_pool_lock = threading.Lock()


def _db() -> ConnectionPool:
    global _pool
    with _pool_lock:
        if _pool is None:
            url = os.environ.get("DATABASE_URL", "").strip()
            if not url:
                raise RuntimeError("DATABASE_URL is required")
            _pool = ConnectionPool(
                url, min_size=1, max_size=5, kwargs={"row_factory": dict_row}, open=True
            )
        return _pool


def close() -> None:
    global _pool
    with _pool_lock:
        if _pool is not None:
            _pool.close()
            _pool = None


# ---------------------------------------------------------------------------
def _kit_rows(name: str) -> tuple[list[str], list[list[str]]]:
    with (KIT_DATA_DIR / f"{name}.csv").open(encoding="utf-8", newline="") as fh:
        reader = csv.reader(fh)
        return next(reader, []), [row for row in reader]


def _replace(conn: Any, name: str, columns: list[str], rows: list[list[str]], source: str) -> None:
    table = _table(name)
    conn.execute(f"DELETE FROM {table}")
    cols = ", ".join(["_row", *(_quote(c) for c in columns)])
    with conn.cursor().copy(f"COPY {table} ({cols}) FROM STDIN") as copy:
        for i, row in enumerate(rows):
            copy.write_row([i, *row])
    conn.execute(
        "INSERT INTO kit_datasets (name, columns, loaded_at, source) VALUES (%s, %s::jsonb, %s, %s)"
        " ON CONFLICT (name) DO UPDATE SET columns = EXCLUDED.columns,"
        " loaded_at = EXCLUDED.loaded_at, source = EXCLUDED.source",
        (name, _json(columns), now_iso(), source),
    )


def _json(value: Any) -> str:
    import json

    return json.dumps(value, ensure_ascii=False)


def ensure_loaded() -> list[str]:
    """Loads, from the kit, every dataset never loaded before. Returns the ones it loaded."""
    loaded: list[str] = []
    with _db().connection() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(%s)", (LOAD_LOCK_ID,))
        have = {r["name"] for r in conn.execute("SELECT name FROM kit_datasets").fetchall()}
        for name in names():
            if name in have:
                continue
            columns, rows = _kit_rows(name)
            _replace(conn, name, columns, rows, "kit")
            loaded.append(name)
    _invalidate()
    return loaded


# ---------------------------------------------------------------------------
_cache: dict[str, tuple[str, list[str], list[dict[str, str]]]] = {}
_versions: dict[str, str] = {}
_checked_at = 0.0
_cache_lock = threading.Lock()
_listeners: list[Any] = []


def on_change(fn: Any) -> None:
    """fn() runs when any dataset changed since the last read (caches built on top of the data)."""
    _listeners.append(fn)


def _invalidate() -> None:
    global _checked_at
    with _cache_lock:
        _checked_at = 0.0


def versions() -> dict[str, str]:
    """name -> load time, re-read from the DB at most every VERSION_TTL_SECONDS."""
    global _checked_at, _versions
    now = time.monotonic()
    with _cache_lock:
        if now - _checked_at < VERSION_TTL_SECONDS and _versions:
            return _versions
    with _db().connection() as conn:
        rows = conn.execute("SELECT name, loaded_at FROM kit_datasets").fetchall()
    fresh = {r["name"]: r["loaded_at"] for r in rows}
    with _cache_lock:
        changed = bool(_versions) and fresh != _versions
        _versions, _checked_at = fresh, now
    if changed:
        for fn in _listeners:
            fn()
    return fresh


def table(name: str) -> tuple[list[str], list[dict[str, str]]]:
    """(columns, rows as {column: text}) in file order."""
    tbl = _table(name)
    version = versions().get(name)
    if version is None:
        raise DataError(f"bảng {name} chưa được nạp")
    with _cache_lock:
        hit = _cache.get(name)
        if hit and hit[0] == version:
            return hit[1], hit[2]
    with _db().connection() as conn:
        meta = conn.execute("SELECT columns FROM kit_datasets WHERE name = %s", (name,)).fetchone()
        columns = list(meta["columns"])
        cols = ", ".join(_quote(c) for c in columns)
        fetched = conn.execute(f"SELECT {cols} FROM {tbl} ORDER BY _row").fetchall()
    rows = [{c: ("" if r[c] is None else r[c]) for c in columns} for r in fetched]
    with _cache_lock:
        _cache[name] = (version, columns, rows)
    return columns, rows


def rows(name: str) -> list[dict[str, str]]:
    return table(name)[1]


def csv_text(name: str) -> str:
    columns, data = table(name)
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(columns)
    for r in data:
        w.writerow([r[c] for c in columns])
    return buf.getvalue()


def info() -> list[dict[str, Any]]:
    """Every dataset: rows, columns, when and from where it was loaded."""
    with _db().connection() as conn:
        meta = {r["name"]: r for r in conn.execute("SELECT * FROM kit_datasets").fetchall()}
        out = []
        for name in names():
            n = conn.execute(f"SELECT COUNT(*) AS n FROM {_table(name)}").fetchone()["n"]
            m = meta.get(name) or {}
            out.append(
                {
                    "name": name,
                    "rows": n,
                    "columns": list(m.get("columns") or []),
                    "loaded_at": m.get("loaded_at"),
                    "source": m.get("source"),
                    "used_by": USED_BY.get(name, []),
                }
            )
    return out


# ---------------------------------------------------------------------------
def import_csv(name: str, text: str, source: str = "import") -> int:
    """Replaces a dataset with an uploaded CSV whose header has exactly the dataset's columns."""
    _table(name)
    expected, _ = _kit_rows(name)
    reader = csv.reader(io.StringIO(text.lstrip("﻿")))
    header = [h.strip() for h in next(reader, [])]
    if header != expected:
        missing = [c for c in expected if c not in header]
        extra = [c for c in header if c not in expected]
        detail = "; ".join(
            x
            for x in (
                f"thiếu cột {', '.join(missing)}" if missing else "",
                f"thừa cột {', '.join(extra)}" if extra else "",
                "sai thứ tự cột" if not missing and not extra else "",
            )
            if x
        )
        raise DataError(f"cột của file không khớp bảng {name}: {detail}")
    data = []
    for i, row in enumerate(reader, start=2):
        if not row:
            continue
        if len(row) != len(expected):
            raise DataError(f"dòng {i}: có {len(row)} giá trị, cần {len(expected)}")
        data.append(row)
        if len(data) > MAX_IMPORT_ROWS:
            raise DataError(f"quá {MAX_IMPORT_ROWS:,} dòng".replace(",", "."))
    if not data:
        raise DataError("file không có dòng dữ liệu nào")
    with _db().connection() as conn:  # one transaction: a failure keeps the old rows
        _replace(conn, name, expected, data, source)
    _invalidate()
    return len(data)


def reset(name: str) -> int:
    """Loads the kit's own CSV again for one dataset."""
    columns, data = _kit_rows(name)
    with _db().connection() as conn:
        _replace(conn, name, columns, data, "kit")
    _invalidate()
    return len(data)


# ---------------------------------------------------------------------------
def _dataset_of(path: Any) -> str | None:
    p = Path(path)
    return (
        p.stem if p.suffix == ".csv" and p.parent.name == "output" and p.stem in names() else None
    )


def read_csv(path: Any) -> list[dict[str, str]]:
    """Drop-in for the kit scripts' read_csv(path): the dataset from Postgres, other files from disk."""
    name = _dataset_of(path)
    if name is None:
        with open(path, encoding="utf-8", newline="") as fh:
            return list(csv.DictReader(fh))
    return [dict(r) for r in rows(name)]


def open_csv(path: Any, *args: Any, **kwargs: Any) -> Any:
    """Drop-in for open() in scripts that read a dataset file themselves."""
    name = _dataset_of(path)
    if name is None:
        return open(path, *args, **kwargs)  # noqa: SIM115 - returned to the caller's with-block
    return io.StringIO(csv_text(name))


def patch_readers(*modules: Any) -> None:
    for m in modules:
        if hasattr(m, "read_csv"):
            m.read_csv = read_csv
