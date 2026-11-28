"""The kit's data lives in Postgres; the kit scripts read it from there; imports replace a table."""

from pathlib import Path

import pytest

from app import kit, kitdata


@pytest.fixture
def restore_dim_merchant():
    yield
    kitdata.reset("dim_merchant")


def test_every_kit_csv_is_a_table_with_its_rows() -> None:
    info = {t["name"]: t for t in kitdata.info()}
    assert set(info) == {f.stem for f in kitdata.KIT_DATA_DIR.glob("*.csv")}
    assert info["dim_merchant"]["rows"] == 400 and info["campaign_history"]["rows"] == 3000
    assert info["dim_merchant"]["source"] == "kit"
    assert all(info[n]["used_by"] for n in info)  # every table has a reader
    assert "suggest_target" in info["user_profile_district_agg"]["used_by"]
    # same text values as the CSV, in file order
    with (kitdata.KIT_DATA_DIR / "dim_merchant.csv").open(encoding="utf-8") as fh:
        first = fh.readlines()[1].strip().split(",")
    assert list(kitdata.rows("dim_merchant")[0].values()) == first


def test_kit_scripts_read_the_database() -> None:
    import benchmark  # the kit module, patched by app.kit

    assert benchmark.read_csv is kitdata.read_csv
    path = Path(benchmark.DEFAULT_DATA) / "campaign_perf.csv"
    assert len(benchmark.read_csv(path)) == 3000
    assert kit.replay_campaigns()["REPLAY_BM_01"]["duration_days"] == "14"


def test_import_replaces_a_table_and_reset_restores_it(restore_dim_merchant: None) -> None:
    with pytest.raises(kitdata.DataError, match="thiếu cột"):
        kitdata.import_csv("dim_merchant", "merchant_id,merchant_name\nM1,A\n")
    with pytest.raises(kitdata.DataError, match="dòng 2"):
        kitdata.import_csv(
            "dim_merchant",
            "merchant_id,merchant_name,industry,scale,region,branch_count,onboard_date\nM1,A\n",
        )
    with pytest.raises(kitdata.DataError, match="không có bảng"):
        kitdata.import_csv("nope", "a\n1\n")
    assert kitdata.rows("dim_merchant")[0]["merchant_id"] == "M00001"  # untouched after errors

    csv_text = (
        "\ufeffmerchant_id,merchant_name,industry,scale,region,branch_count,onboard_date\n"
        "M90001,Quán Mới,fnb_restaurant,micro,HCM,1,2026-11-01\n"
    )
    assert kitdata.import_csv("dim_merchant", csv_text) == 1
    kitdata.versions()  # the next read sees the new version
    assert [r["merchant_id"] for r in kitdata.rows("dim_merchant")] == ["M90001"]
    assert next(t for t in kitdata.info() if t["name"] == "dim_merchant")["source"] == "import"
    kit.catalog.cache_clear()
    assert [m["merchant_id"] for m in kit.catalog()["merchants"]] == ["M90001"]

    assert kitdata.reset("dim_merchant") == 400
    assert len(kitdata.rows("dim_merchant")) == 400
