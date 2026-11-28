"""Plain-language wording for non-technical users: glossary of kit terms and one line per warning code.

The kit (vendored unmodified) speaks in codes and DA terms (pool, capacity, RR, CAPACITY_LT_DEMAND).
This module only adds wording; numbers and thresholds stay in the kit.
"""

from typing import Any

# Kit term -> words to use with the user. Rendered into the system prompt.
GLOSSARY: list[tuple[str, str]] = [
    ("pool", "số người có thể nhận voucher"),
    ("capacity", "số lượt dùng tối đa mà nhóm người đó có thể tạo ra"),
    ("redeem, expected_redeem", "lượt dùng voucher (dự kiến)"),
    ("RR, redeem rate", "tỉ lệ người nhận có dùng voucher"),
    ("stock", "số voucher phát ra"),
    ("min spend", "đơn tối thiểu để dùng voucher"),
    ("cap", "giảm tối đa"),
    ("AOV", "giá trị đơn trung bình"),
    ("margin", "biên lợi nhuận"),
    ("segment", "nhóm khách"),
    ("narrow / recommended / broad", "tệp hẹp / tệp đề xuất / tệp rộng"),
    ("active", "khách mua gần đây"),
    ("lapsed", "khách lâu chưa quay lại"),
    ("dormant", "khách rất lâu không mua"),
    ("never_vertical", "người quanh quán chưa mua, hay mua ngành này"),
    ("never_other", "người quanh quán chưa mua, ít mua ngành này"),
    ("benchmark, peer group", "số liệu các chiến dịch tương tự"),
    ("guardrail", "giới hạn an toàn"),
    ("take_rate", "tỉ lệ nhận dự kiến (giả định)"),
    ("confidence", "độ tin cậy của dự báo"),
    ("input_completeness_pct", "độ đầy đủ thông tin (không phải độ chính xác)"),
    ("replay", "chạy thử"),
    ("draft", "bản nháp chờ duyệt"),
    ("mock", "dữ liệu mô phỏng"),
]

# Warning code -> one plain sentence. Codes come from the kit scripts (design_plan, s4_target, replay).
WARNING_PLAIN: dict[str, str] = {
    # design_plan
    "AOV_DEFAULT": "Chưa có giá trị đơn trung bình của quán, đang tạm dùng số trung bình của ngành.",
    "MARGIN_ASSUMED": "Chưa có biên lợi nhuận của quán, đang tạm giả định một mức chung.",
    "DURATION_OFF_PLAYBOOK": "Số ngày chạy nằm ngoài khoảng thường dùng cho mục tiêu này.",
    "MIN_SPEND_HIGH": "Đơn tối thiểu cao so với đơn trung bình, khách sẽ ít dùng voucher.",
    "BENCHMARK_THIN": "Có ít chiến dịch tương tự để so sánh, số dự báo kém chắc chắn.",
    "BENCHMARK_FALLBACK": "Không đủ chiến dịch cùng nhóm, đang so với nhóm rộng hơn.",
    "INDUSTRY_OVERALL": "Đang so với trung bình mọi ngành, chưa đúng ngành của quán.",
    "CANDIDATES_DROPPED": "Một số kiểu voucher đã bị loại vì vượt giới hạn an toàn.",
    "LIABILITY_HIGH": "Nếu khách dùng voucher nhiều hơn dự kiến, chi phí có thể vượt xa ngân sách.",
    "REACH_NOT_EVALUATED": "Chưa tính tệp khách, nên chưa biết voucher có đến đủ người không.",
    # s4_target
    "CAPACITY_LT_DEMAND": "Kể cả tệp rộng nhất cũng không dùng hết số voucher dự kiến, nên giảm số voucher.",
    "POOL_LT_STOCK": "Số người có thể nhận ít hơn số voucher phát ra.",
    "POOL_TOO_NARROW": "Tệp khách đề xuất quá ít người.",
    "NO_CUSTOMER_DATA": "Chưa có số khách cũ của quán, chỉ tính được người mới quanh quán.",
    "NO_ELIGIBLE_SEGMENT": "Không còn nhóm khách nào hợp với điều kiện của voucher.",
    "LOCATION_FALLBACK_CITY": "Chưa biết quận của quán, đang tính người trên cả thành phố.",
    "DISTRICT_MAPPED": "Tên quận đã được đổi sang tên cũ để khớp dữ liệu, cần kiểm lại.",
    "DISTRICT_NOT_FOUND": "Không tìm thấy quận này trong dữ liệu.",
    "DEMOGRAPHIC_ASSUMED_INDEPENDENT": "Số người sau khi lọc tuổi / giới tính là ước lượng, chưa đếm trực tiếp.",
    "CONSENT_UNVERIFIED": "Chưa xác nhận chắc chắn người dùng đồng ý nhận khuyến mãi, số người có thể lệch.",
    "MOCK_SOURCE": "Số người là số tổng hợp theo quận (ảnh chụp dữ liệu), chưa đếm trực tiếp.",
    # replay
    "REPLAY_MOCK": "Kết quả chạy thử dùng dữ liệu mô phỏng, không phải số thật.",
    "PACE_BELOW_PLAN": "Lượt dùng voucher đang chậm hơn kế hoạch.",
    "PACE_ABOVE_PLAN": "Lượt dùng voucher đang nhanh hơn kế hoạch.",
    "BUDGET_BURNING_FAST": "Ngân sách đang tiêu nhanh hơn kế hoạch.",
    "SEGMENT_LOW_CONVERSION": "Có nhóm khách nhận voucher nhưng rất ít người dùng.",
}

SEGMENT_PLAIN: dict[str, str] = {
    "active": "khách mua gần đây",
    "lapsed": "khách lâu chưa quay lại",
    "dormant": "khách rất lâu không mua",
    "never_vertical": "người quanh quán chưa mua, hay mua ngành này",
    "never_other": "người quanh quán chưa mua, ít mua ngành này",
}

TARGET_SET_PLAIN: dict[str, str] = {
    "narrow": "tệp hẹp",
    "recommended": "tệp đề xuất",
    "broad": "tệp rộng",
}


def plain_warning(w: dict[str, Any]) -> str:
    return WARNING_PLAIN.get(str(w.get("code")), "") or str(w.get("message") or "")


def add_plain(warnings: list[dict[str, Any]] | None) -> None:
    """Adds a `plain` sentence to each warning, in place."""
    for w in warnings or []:
        if isinstance(w, dict):
            w["plain"] = plain_warning(w)


def annotate(out: dict[str, Any]) -> dict[str, Any]:
    """Adds `plain` to the warnings of a tool output (top level and per voucher option)."""
    add_plain(out.get("warnings"))
    for opt in out.get("options") or []:
        if isinstance(opt, dict):
            add_plain(opt.get("warnings"))
    return out


def glossary_markdown() -> str:
    return "\n".join(f"- {term} → {words}" for term, words in GLOSSARY)
