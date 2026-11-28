"""Agent tools (tool_contract.json v3) on top of the DA kit.

Numbers always come from the kit; this module only validates input, keeps per-conversation state
(latest plan / target / replay / draft) and shapes results. The model never passes large JSON
between tools: suggest_target and create_campaign_draft read the latest plan from state.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app import kit
from app.plain import SEGMENT_PLAIN, TARGET_SET_PLAIN, annotate, plain_warning
from app.store import Store

Objective = Literal[
    "acquisition_new_user",
    "winback",
    "retention_frequency",
    "increase_aov",
    "offpeak_traffic",
    "push_new_product",
]
TargetSet = Literal["narrow", "recommended", "broad"]
AGE_GROUPS = tuple(kit.age_groups())


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Product(_Input):
    product_name: str = Field(max_length=200)
    # Required: the kit's design_plan reads product["product_price"] directly.
    product_price: float = Field(gt=0, description="giá bán VND; hỏi người dùng nếu chưa biết")
    product_margin_pct: float | None = Field(default=None, gt=0, le=1)
    product_usp: str | None = Field(default=None, max_length=300)


class MerchantInput(_Input):
    industry: str = Field(
        max_length=100,
        description=(
            "Mã ngành của kit (fnb_cafe_tea, fnb_restaurant, retail_convenience, fashion, beauty_spa),"
            " HOẶC chữ tự do người dùng nói (vd 'tiệm bánh mì'), HOẶC 'overall' khi người dùng từ chối"
            " mọi gợi ý. Sau khi người dùng xác nhận ngành gợi ý: truyền mã ngành đó và"
            " industry_confirmed=true."
        ),
    )
    merchant_id: str | None = Field(
        default=None,
        pattern=r"^M\d{5}$",
        description=(
            "mã merchant nội bộ (vd M00003) khi người dùng nêu; tool lấy ngành, quy mô, AOV và số"
            " khách từ data, nên industry/scale chỉ cần giá trị tạm"
        ),
    )
    industry_confirmed: bool = Field(
        default=False, description="true sau khi người dùng xác nhận ngành"
    )
    scale: Literal["micro", "small", "medium", "chain"] = Field(
        description="micro: 1 cửa hàng; small; medium; chain (chuỗi)"
    )
    objective: Objective
    objective_text: str | None = Field(
        default=None, max_length=300, description="câu gốc của người dùng"
    )
    budget: float = Field(gt=0, le=10_000_000_000, description="ngân sách VND")
    days: int | None = Field(default=None, ge=1, le=90)
    region: Literal["HCM", "HN", "DN", "OTHER"] = "HCM"
    branch_count: int | None = Field(default=None, ge=1, le=10_000)
    aov: float | None = Field(
        default=None, gt=0, description="giá trị đơn trung bình VND, người dùng khai"
    )
    margin_pct: float | None = Field(
        default=None, gt=0, le=1, description="biên lợi nhuận 0-1 (50% = 0.5)"
    )
    merchant_name: str | None = Field(default=None, max_length=200)
    products: list[Product] | None = Field(default=None, max_length=10)

    def kit_input(self) -> dict[str, Any]:
        return self.model_dump(
            exclude_none=True,
            exclude={"preference", "min_spend_factor", "use_reach_from_target"},
        )


class DesignInput(MerchantInput):
    preference: Literal["balanced", "roi", "growth"] = "balanced"
    min_spend_factor: float = Field(
        default=1.0,
        ge=0.5,
        le=2.0,
        description="hệ số min spend (vd 0.85 khi hạ min spend sau replay)",
    )
    use_reach_from_target: bool = Field(
        default=False,
        description="true để chấm điểm reach bằng kết quả suggest_target gần nhất (luồng S3 -> S4 -> S3)",
    )


class TargetInput(_Input):
    location: str | None = Field(
        default=None,
        max_length=200,
        description="'Tỉnh|Quận A;Quận B', vd 'Hồ Chí Minh|Quận 1'. Bỏ trống nếu người dùng chưa nói.",
    )
    ages: list[Literal[AGE_GROUPS]] | None = Field(
        default=None, description="chỉ khi người dùng lọc tuổi"
    )  # type: ignore[valid-type]
    gender: Literal["male", "female"] | None = None


class ReplayInput(_Input):
    campaign_id: str = Field(default="REPLAY_BM_01", max_length=50)
    through_day: int = Field(default=7, ge=1, le=30)


class DraftInput(_Input):
    option_id: Literal["P", "S", "A", "B", "C", "D"] = Field(
        default="P",
        description="phương án voucher người dùng chốt: P (chính, kèm S phụ) hoặc một phương án A-D",
    )
    target_set: TargetSet = Field(description="tệp khách người dùng chọn")
    assumptions: list[str] = Field(default_factory=list, max_length=20)


TOOL_SPECS: list[tuple[str, str, type[_Input]]] = [
    (
        "get_industry_benchmark",
        "S1+S2: dựng profile merchant (mỗi trường có source) và benchmark peer group. Trả"
        " industry_resolution: status 'suggested' thì PHẢI hỏi người dùng xác nhận ngành trước khi"
        " thiết kế.",
        MerchantInput,
    ),
    (
        "design_plan",
        "S3: thiết kế voucher chính 70% / phụ 30% + phương án khác, guardrail, chấm điểm, totals,"
        " cảnh báo, input_completeness_pct (độ đầy đủ thông tin, không phải độ chính xác dự báo)."
        " Gọi lại khi người dùng bổ sung thông tin / what-if / đổi ưu tiên; kết quả có"
        " changes_vs_previous.",
        DesignInput,
    ),
    (
        "suggest_target",
        "S4: pool theo segment, capacity, 3 tệp narrow/recommended/broad cho plan MỚI NHẤT (server tự"
        " lấy plan). Không trả danh sách user.",
        TargetInput,
    ),
    (
        "fetch_campaign_performance",
        "Replay N ngày đầu của campaign mô phỏng (mock REPLAY_BM_01): forecast vs actual, signals,"
        " warnings để chẩn đoán.",
        ReplayInput,
    ),
    (
        "create_campaign_draft",
        "S5: tạo bản nháp campaign trong DB sandbox, trạng thái pending_approval, từ plan + tệp mới"
        " nhất. Chỉ gọi khi người dùng chốt plan. Agent KHÔNG duyệt được: người duyệt bằng nút Duyệt"
        " trên UI.",
        DraftInput,
    ),
]

TOOL_INPUTS = {name: model for name, _, model in TOOL_SPECS}


def tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "name": name,
            "description": desc,
            "input_schema": model.model_json_schema(),
        }
        for name, desc, model in TOOL_SPECS
    ]


class ToolError(Exception):
    pass


# ---------------------------------------------------------------------------
def round_pool(n: float | None) -> str:
    if n is None:
        return "—"
    if n < 100:
        return "<100"
    return f"{int(round(n / 100.0) * 100):,}".replace(",", ".")


def num(n: float | None) -> str:
    return "—" if n is None else f"{int(round(n)):,}".replace(",", ".")


def vnd(n: float | None) -> str:
    return "—" if n is None else num(n) + "đ"


def describe_voucher(o: dict[str, Any]) -> str:
    target = " cho sản phẩm" if o.get("voucher_scope") == "product" else ""
    if o.get("voucher_type") == "percent_with_cap":
        pct = round((o.get("discount_pct") or 0) * 100)
        main = f"Giảm {pct}% tối đa {vnd(o.get('cap_amount'))}{target}"
    else:
        main = f"Giảm {vnd(o.get('discount_amount'))}{target}"
    return f"{main}, đơn từ {vnd(o.get('min_spend'))}"


def _field(plan: dict[str, Any], group: str, name: str) -> Any:
    return ((plan.get("profile") or {}).get(group) or {}).get(name, {}).get("value")


def plan_changes(prev: dict[str, Any] | None, new: dict[str, Any]) -> list[dict[str, Any]]:
    if not prev:
        return []
    rows = [
        (
            "Ngân sách",
            prev["plan_version_inputs"].get("budget_vnd"),
            new["plan_version_inputs"].get("budget_vnd"),
            vnd,
        ),
        (
            "Số ngày",
            prev["plan_version_inputs"].get("days"),
            new["plan_version_inputs"].get("days"),
            str,
        ),
        ("AOV", _field(prev, "business", "aov"), _field(new, "business", "aov"), vnd),
        (
            "Margin",
            _field(prev, "business", "margin_pct"),
            _field(new, "business", "margin_pct"),
            lambda v: f"{round(v * 100)}%",
        ),
        (
            "Ưu tiên",
            prev["plan_version_inputs"].get("preference"),
            new["plan_version_inputs"].get("preference"),
            str,
        ),
        ("Voucher chính", describe_voucher(prev["primary"]), describe_voucher(new["primary"]), str),
        (
            "Stock voucher chính",
            prev["primary"].get("vc_stock"),
            new["primary"].get("vc_stock"),
            num,
        ),
        ("Tổng lượt dự kiến", prev["totals"].get("redeems"), new["totals"].get("redeems"), num),
        ("Chi phí dự kiến", prev["totals"].get("cost_vnd"), new["totals"].get("cost_vnd"), vnd),
        (
            "Độ đầy đủ thông tin",
            prev.get("input_completeness_pct"),
            new.get("input_completeness_pct"),
            lambda v: f"{v}%",
        ),
        ("Confidence", prev.get("confidence"), new.get("confidence"), str),
    ]
    out = []
    for label, before, after, fmt in rows:
        if before != after:
            out.append(
                {
                    "field": label,
                    "before": "—" if before is None else fmt(before),
                    "after": "—" if after is None else fmt(after),
                }
            )
    return out


def _options(plan: dict[str, Any]) -> list[dict[str, Any]]:
    return [plan["primary"]] + ([plan["secondary"]] if plan.get("secondary") else [])


def _signature(plan: dict[str, Any]) -> list[list[Any]]:
    """What suggest_target depends on: the voucher designs and their stock."""
    return [[o["design_key"], o["vc_stock"]] for o in _options(plan)]


def _model_view_replay(out: dict[str, Any]) -> dict[str, Any]:
    """Drop the per-day hour histogram for the model (signals already carry top_hours)."""
    days = [{k: v for k, v in d.items() if k != "hour_histogram"} for d in out.get("days", [])]
    return {**out, "days": days}


def _labels() -> tuple[dict[str, str], dict[str, str]]:
    try:
        cat = kit.catalog()
        return (
            {i["code"]: i["label"] for i in cat["industries"]},
            {o["code"]: o["label"] for o in cat["objectives"]},
        )
    except Exception:  # noqa: BLE001 - labels are cosmetic, fall back to codes
        return {}, {}


def age_label(group: str) -> str:
    """'[2]. 18 - 22 y/o' -> '18 - 22 tuổi'."""
    text = group.split("]. ", 1)[-1]
    return text.replace(" y/o", " tuổi").replace("y/o", "tuổi").strip()


def audience_criteria(target: dict[str, Any], tset: dict[str, Any]) -> list[tuple[str, str]]:
    """The six audience criteria of a target set, in plain words."""
    loc = target.get("location") or {}
    districts = loc.get("districts") or []
    area = loc.get("city") or "—"
    area = f"{', '.join(districts)} ({area})" if districts else f"Cả {area}"
    demo = target.get("demographic") or {}
    ages = ", ".join(age_label(a) for a in demo.get("ages") or []) or "Mọi độ tuổi (từ 18)"
    gender = {"male": "Nam", "female": "Nữ"}.get(demo.get("gender") or "", "Cả nam và nữ")
    segs = list(tset.get("segments") or [])
    detail = {d.get("segment"): d for d in tset.get("segment_detail") or []}
    groups = []
    for seg in segs:
        label = SEGMENT_PLAIN.get(seg, seg)
        if (detail.get(seg) or {}).get("sampled"):
            label += " (lấy một phần vừa đủ)"
        groups.append(label)
    vertical, other = "never_vertical" in segs, "never_other" in segs
    if vertical and other:
        habit = "Cả người hay mua và ít mua ngành này"
    elif vertical:
        habit = "Chỉ người hay mua ngành này"
    elif other:
        habit = "Người ít mua ngành này"
    else:
        habit = "Không lọc (chỉ khách đã mua ở quán)"
    nearby = any(d.get("gps_only") for d in detail.values())
    return [
        ("Khu vực", area),
        ("Độ tuổi", ages),
        ("Giới tính", gender),
        ("Nhóm khách", "; ".join(groups) or "—"),
        ("Thói quen mua", habit),
        ("Chỉ người gần quán", "Có, chỉ người có vị trí gần quán" if nearby else "Không"),
    ]


def _brief(
    state: dict[str, Any],
    option: dict[str, Any],
    secondary: dict[str, Any] | None,
    target_set: str,
    target_opt: dict[str, Any],
    assumptions: list[str],
    warnings: list[dict[str, Any]],
) -> str:
    plan = state["plan"]
    pv = plan["plan_version_inputs"]
    target = state.get("target") or {}
    industries, objectives = _labels()
    name = _field(plan, "merchant", "merchant_name") or "Merchant"
    tset = target_opt["targeting"][target_set]
    vouchers = [o for o in (option, secondary) if o]
    stock = sum(o.get("vc_stock") or 0 for o in vouchers)
    redeems = sum(o.get("expected_redeems") or 0 for o in vouchers)
    cost = sum(o.get("expected_cost_vnd") or 0 for o in vouchers)
    set_label = TARGET_SET_PLAIN.get(target_set, target_set)
    lines = [
        f"# Bản nháp chiến dịch · Plan v{state.get('plan_version', 1)}",
        "",
        "> **Dữ liệu mô phỏng.** Bản nháp chỉ lưu trong DB sandbox của app, không gọi API voucher thật."
        " Trạng thái: chờ người duyệt.",
        "",
        f"**Tóm tắt:** phát {num(stock)} voucher cho {set_label} (khoảng {round_pool(tset['pool'])}"
        f" người), dự kiến {num(redeems)} lượt dùng, chi phí khoảng {vnd(cost)}"
        f" trên ngân sách {vnd(pv['budget_vnd'])}.",
        "",
        "## Quán và mục tiêu",
        "",
        f"- **Quán:** {name}",
        f"- **Ngành:** {industries.get(pv['industry'], pv['industry'])} · quy mô {pv['scale']}",
        f"- **Mục tiêu:** {objectives.get(pv['objective'], pv['objective'])}"
        f" · ưu tiên {pv.get('preference', 'balanced')}",
        f"- **Ngân sách:** {vnd(pv['budget_vnd'])} trong {pv.get('days') or '—'} ngày",
        f"- **Độ đầy đủ thông tin:** {plan['input_completeness_pct']}% (không phải độ chính xác)"
        f" · độ tin cậy {plan['confidence']}",
        "",
        "## Voucher",
        "",
    ]
    for role, o in (("Voucher chính", option), ("Voucher phụ", secondary)):
        if o:
            lines.append(
                f"- **{role}** ({round(o['budget_share'] * 100)}% ngân sách): {describe_voucher(o)}."
                f" Phát {num(o['vc_stock'])} voucher, dự kiến {num(o['expected_redeems'])} lượt dùng"
                f" (khoảng {o['expected_rr'] * 100:.1f}% người nhận dùng), chi phí khoảng"
                f" {vnd(o['expected_cost_vnd'])}."
            )
    lines += [
        "",
        f"## Đối tượng nhận voucher: {set_label}",
        "",
        "| Tiêu chí | Lựa chọn |",
        "|---|---|",
        *[f"| {k} | {v} |" for k, v in audience_criteria(target, tset)],
        "",
        f"Khoảng {round_pool(tset['pool'])} người có thể nhận, dùng tối đa khoảng"
        f" {round_pool(tset['capacity'])} lượt; dự kiến {num(tset['expected_redeem'])} lượt dùng.",
        "",
        "## Giả định",
        "",
        *[f"- {a}" for a in assumptions],
        "",
        "## Lưu ý",
        "",
        *[
            f"- {plain_warning(w)}" + (f" Cách xử lý: {w['fix']}" if w.get("fix") else "")
            for w in warnings
            if w["code"] != "CONSENT_UNVERIFIED"
        ],
        "",
        "_Ghi chú: đang lọc người đã đồng ý nhận khuyến mãi, nhưng chưa xác nhận chắc nghĩa của cờ này._"
        if any(w["code"] == "CONSENT_UNVERIFIED" for w in warnings)
        else "",
        "",
        "**Người duyệt:** bấm Duyệt hoặc Từ chối trên UI. Agent không tự duyệt.",
    ]
    return "\n".join(lines).strip() + "\n"


# ---------------------------------------------------------------------------
class ToolRunner:
    """Executes one tool call against a conversation's state (mutated in place)."""

    def __init__(self, store: Store, conversation_id: str, state: dict[str, Any]) -> None:
        self.store = store
        self.conversation_id = conversation_id
        self.state = state

    def run(self, name: str, raw_input: Any) -> dict[str, Any]:
        """Returns the result for the model. Raises ToolError with a user-safe message."""
        model = TOOL_INPUTS.get(name)
        if model is None:
            raise ToolError(f"tool không tồn tại: {name}")
        try:
            args = model.model_validate(raw_input)
        except ValidationError as e:
            raise ToolError(
                "input không hợp lệ: "
                + "; ".join(
                    f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in e.errors()
                )
            ) from None
        try:
            return getattr(self, "_" + name)(args)
        except kit.KitError as e:
            raise ToolError(str(e)) from None

    def _get_industry_benchmark(self, a: MerchantInput) -> dict[str, Any]:
        out = kit.get_industry_benchmark(a.kit_input())
        self.state["benchmark"] = out
        self.state["industry_resolution"] = out.get("industry_resolution")
        return out

    def _design_plan(self, a: DesignInput) -> dict[str, Any]:
        reach = self.state.get("reach_by_option") if a.use_reach_from_target else None
        out = annotate(kit.design_plan(a.kit_input(), a.preference, a.min_spend_factor, reach))
        prev = self.state.get("plan")
        version = int(self.state.get("plan_version", 0)) + 1
        changes = plan_changes(prev, out)
        target_stale = bool(self.state.get("target")) and (
            self.state.get("target_signature") != _signature(out)
        )
        self.state.update(
            plan=out,
            plan_version=version,
            plan_changes=changes,
            benchmark=self.state.get("benchmark") or {"benchmark": out.get("benchmark")},
            industry_resolution=out.get("industry_resolution"),
            target_stale=target_stale,
        )
        return {
            "plan_version": version,
            "changes_vs_previous": changes,
            "target_stale": target_stale,
            **out,
        }

    def _suggest_target(self, a: TargetInput) -> dict[str, Any]:
        plan = self.state.get("plan")
        if not plan:
            raise ToolError("chưa có plan: gọi design_plan trước")
        location = a.location or self.state.get("target_location_input")
        out = annotate(kit.suggest_target(plan, location, a.ages, a.gender))
        reach = {}
        for src, opt in zip(_options(plan), out.get("options", []), strict=False):
            key = src["design_key"]
            rec = (opt.get("targeting") or {}).get("recommended")
            if rec and rec.get("reach_score") is not None:
                reach[key] = rec["reach_score"]
        self.state.update(
            target=out,
            target_location_input=location,
            target_signature=_signature(plan),
            reach_by_option=reach,
            target_stale=False,
        )
        return out

    def preview_target(self, raw_input: Any) -> dict[str, Any]:
        """Audience counts for the latest plan with other filters, without the LLM and without saving
        anything to the conversation state (for live counts while the user changes filters)."""
        try:
            a = TargetInput.model_validate(raw_input)
        except ValidationError as e:
            raise ToolError(
                "input không hợp lệ: "
                + "; ".join(
                    f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in e.errors()
                )
            ) from None
        plan = self.state.get("plan")
        if not plan:
            raise ToolError("chưa có plan: gọi design_plan trước")
        location = a.location or self.state.get("target_location_input")
        try:
            out = annotate(kit.suggest_target(plan, location, a.ages, a.gender))
        except kit.KitError as e:
            raise ToolError(str(e)) from None
        opt = (out.get("options") or [{}])[0]
        sets = {}
        for name, tset in (opt.get("targeting") or {}).items():
            sets[name] = {
                "pool": tset.get("pool"),
                "pool_display": round_pool(tset.get("pool")),
                "capacity": tset.get("capacity"),
                "expected_redeem": tset.get("expected_redeem"),
                "criteria": [{"label": k, "value": v} for k, v in audience_criteria(out, tset)],
            }
        return {
            "location": out.get("location"),
            "demographic": out.get("demographic"),
            "sets": sets,
            "warnings": out.get("warnings", []) + opt.get("warnings", []),
        }

    def _fetch_campaign_performance(self, a: ReplayInput) -> dict[str, Any]:
        out = annotate(kit.fetch_campaign_performance(a.campaign_id, a.through_day))
        self.state["replay"] = out
        return _model_view_replay(out)

    def _create_campaign_draft(self, a: DraftInput) -> dict[str, Any]:
        plan = self.state.get("plan")
        target = self.state.get("target")
        if not plan:
            raise ToolError("chưa có plan: gọi design_plan trước")
        if not target or self.state.get("target_stale"):
            raise ToolError("tệp khách chưa có hoặc đã cũ so với plan: gọi suggest_target trước")
        if a.option_id == "P":
            option, secondary = plan["primary"], plan.get("secondary")
        elif a.option_id == "S":
            if not plan.get("secondary"):
                raise ToolError("plan không có voucher phụ")
            option, secondary = plan["secondary"], None
        else:
            option = next(
                (o for o in plan.get("options", []) if o.get("option_id") == a.option_id), None
            )
            if option is None:
                raise ToolError(f"không có phương án {a.option_id} trong plan")
            secondary = None
        target_opt = target["options"][0]
        assumptions = list(a.assumptions)
        assumptions += [f"Trường giả định theo ngành: {f}" for f in plan.get("assumed_fields", [])]
        assumptions += target.get("assumptions", [])
        assumptions.append("gmv = số lượt x giỏ tối thiểu, không phải doanh thu tăng thêm")
        warnings: list[dict[str, Any]] = []
        seen = set()
        for src in (
            plan.get("warnings", []),
            target.get("warnings", []),
            (self.state.get("replay") or {}).get("warnings", []),
        ):
            for w in src:
                key = (w.get("code"), w.get("message"))
                if key not in seen:
                    seen.add(key)
                    warnings.append(w)
        brief = _brief(
            self.state, option, secondary, a.target_set, target_opt, assumptions, warnings
        )
        payload = {
            "merchant_id": (plan.get("profile") or {}).get("merchant", {}).get("merchant_id"),
            "plan_version": self.state.get("plan_version"),
            "plan_inputs": plan["plan_version_inputs"],
            "option": option,
            "secondary": secondary,
            "target_set": a.target_set,
            "target": target_opt["targeting"][a.target_set],
            "assumptions": assumptions,
            "warnings": warnings,
            "source": plan.get("source"),
        }
        draft = self.store.create_draft(self.conversation_id, payload, brief)
        self.state["draft_id"] = draft["draft_id"]
        return {
            "draft_id": draft["draft_id"],
            "status": draft["status"],
            "created_at": draft["created_at"],
            "brief_markdown": brief,
            "note": "Chờ người duyệt trên UI. Agent không thể duyệt.",
        }
