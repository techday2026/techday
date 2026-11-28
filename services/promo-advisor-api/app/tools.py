"""Agent tools (tool_contract.json v3, plus the v3.2 monitor / estimate tools) on top of the DA kit.

Numbers always come from the kit; this module only validates input, keeps per-conversation state
(latest plan / target / replay / draft) and shapes results. The model never passes large JSON
between tools: suggest_target and create_campaign_draft read the latest plan from state.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app import campaign, kit, simulation
from app.store import Store

Objective = Literal[
    "acquisition_new_user",
    "winback",
    "retention_frequency",
    "increase_aov",
    "offpeak_traffic",
    "push_new_product",
]
TargetSet = Literal["narrow", "recommended", "broad", "custom"]
Relation = Literal["active", "lapsed", "dormant", "never"]
AGE_GROUPS = tuple(kit.age_groups())
MONITOR_ACTIONS = tuple(kit.monitor_actions())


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
    custom_relations: list[Relation] | None = Field(
        default=None,
        min_length=1,
        description=(
            "v3.1, chỉ khi người dùng TỰ CHỌN đối tượng: quan hệ với quán. Thêm tệp 'custom' cạnh"
            " narrow/recommended/broad. 'Không gửi cho khách đang mua' = bỏ 'active'."
        ),
    )
    custom_habit: Literal["all", "same"] = Field(
        default="all",
        description="với 'never': same = chỉ người hay mua cùng ngành, all = mọi người chưa mua",
    )
    custom_near_only: bool = Field(
        default=False, description="chỉ người đang ở gần quán (theo vị trí điện thoại)"
    )


class ReplayInput(_Input):
    campaign_id: str = Field(default="REPLAY_BM_01", max_length=50)
    through_day: int = Field(default=7, ge=1, le=90)
    draft_id: str | None = Field(
        default=None,
        pattern=r"^DRAFT-[0-9A-F]{8}$",
        description="mã chương trình (bản nháp đã duyệt) khi người dùng nói về một chương trình cụ thể;"
        " bỏ trống = chương trình mới nhất của phiên",
    )


class CampaignRef(ReplayInput):
    pass


class MonitorInput(CampaignRef):
    done: list[Literal[MONITOR_ACTIONS]] = Field(  # type: ignore[valid-type]
        default_factory=list,
        description="hành động người dùng đã áp dụng cho chương trình, để không đề xuất lại",
    )
    status: Literal["running", "paused", "ended"] = "running"


class VoucherChange(_Input):
    discount_amount: float | None = Field(default=None, gt=0, description="mức giảm mới VND")
    min_spend: float | None = Field(default=None, ge=0, description="đơn tối thiểu mới VND")
    discount_pct: float | None = Field(default=None, gt=0, le=1)
    cap_amount: float | None = Field(default=None, gt=0, le=10_000_000_000)


class EstimateInput(CampaignRef):
    budget_mul: float | None = Field(
        default=None, gt=0, le=10, description="hệ số ngân sách, vd 1.1 khi 'tăng ngân sách 10%'"
    )
    budget: float | None = Field(
        default=None, gt=0, le=10_000_000_000, description="ngân sách mới VND"
    )
    voucher: VoucherChange | None = None
    margin_pct: float | None = Field(
        default=None,
        gt=0,
        le=1,
        description="tiền lời mỗi đơn 0-1 nếu người dùng đã nói; bỏ trống thì lấy từ plan",
    )

    def change(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        if self.budget is not None:
            out["budget"] = self.budget
        elif self.budget_mul is not None:
            out["budget_mul"] = self.budget_mul
        voucher = self.voucher.model_dump(exclude_none=True) if self.voucher else {}
        if voucher:
            out["voucher"] = voucher
        return out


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
        "monitor_campaign",
        "v3.2, chương trình đang chạy: đọc kết quả tới ngày through_day (server tự replay) và trả đề"
        " xuất chỉnh theo knowledge/monitor.yaml (title, why, effect, actions). Chỉ đề xuất: người"
        " bấm áp dụng; truyền done = hành động đã áp dụng.",
        MonitorInput,
    ),
    (
        "estimate_campaign_change",
        "v3.2: người dùng muốn chỉnh chương trình đang chạy (ngân sách, mức giảm, đơn tối thiểu)."
        " Trả trước / sau (lượt dùng/ngày, cả kỳ, chi phí, chi phí mỗi lượt, ngày hết ngân sách) và"
        " warnings. Không áp dụng gì. Câu mơ hồ ('tăng 10%') thì hỏi lại trước khi gọi.",
        EstimateInput,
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
    name = _field(plan, "merchant", "merchant_name") or "Merchant"
    tset = target_opt["targeting"][target_set]
    lines = [
        f"# Bản nháp campaign · Plan v{state.get('plan_version', 1)}",
        "",
        "> **Dữ liệu mô phỏng.** Bản nháp chỉ lưu trong DB sandbox của app, không gọi API voucher thật."
        " Trạng thái: chờ người duyệt.",
        "",
        f"- **Merchant:** {name} · ngành `{pv['industry']}` · quy mô `{pv['scale']}`",
        f"- **Mục tiêu:** `{pv['objective']}` · ưu tiên `{pv.get('preference', 'balanced')}`",
        f"- **Ngân sách:** {vnd(pv['budget_vnd'])} · {pv.get('days') or '—'} ngày",
        f"- **Độ đầy đủ thông tin:** {plan['input_completeness_pct']}% · confidence `{plan['confidence']}`",
        "",
        "## Voucher",
        "",
        "| Vai trò | Ưu đãi | Stock | RR dự kiến | Lượt dự kiến | Chi phí dự kiến |",
        "|---|---|---|---|---|---|",
    ]
    for role, o in (("Chính", option), ("Phụ", secondary)):
        if o:
            lines.append(
                f"| {role} ({round(o['budget_share'] * 100)}%) | {describe_voucher(o)} |"
                f" {num(o['vc_stock'])} | {o['expected_rr'] * 100:.1f}% | {num(o['expected_redeems'])} |"
                f" {vnd(o['expected_cost_vnd'])} |"
            )
    lines += [
        "",
        f"## Tệp khách: `{target_set}`",
        "",
        f"- Segment: {', '.join(tset['segments'])}",
        f"- Pool: {round_pool(tset['pool'])} người · capacity ~{round_pool(tset['capacity'])} lượt"
        f" · lượt dự kiến {num(tset['expected_redeem'])}",
        f"- Khu vực: {state.get('target', {}).get('location', {}).get('city', '—')}"
        f" {', '.join(state.get('target', {}).get('location', {}).get('districts') or [])}",
        "",
        "## Giả định",
        "",
        *[f"- {a}" for a in assumptions],
        "",
        "## Cảnh báo",
        "",
        *[
            f"- `{w['code']}`: {w['message']}" + (f" → {w['fix']}" if w.get("fix") else "")
            for w in warnings
            if w["code"] != "CONSENT_UNVERIFIED"
        ],
        "",
        "_Ghi chú: `CONSENT_UNVERIFIED` — đang lọc is_consent nhưng chưa xác nhận nghĩa của cột._"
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
        out = kit.design_plan(a.kit_input(), a.preference, a.min_spend_factor, reach)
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
        out = kit.suggest_target(
            plan,
            location,
            a.ages,
            a.gender,
            a.custom_relations,
            a.custom_habit,
            a.custom_near_only,
        )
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

    def _fetch_campaign_performance(self, a: ReplayInput) -> dict[str, Any]:
        return _model_view_replay(self._replay_for(a))

    def _selected_campaign(self, a: ReplayInput) -> dict[str, Any] | None:
        selected = campaign.get(self.state, a.draft_id)
        if a.draft_id and selected is None:
            raise ToolError(f"phiên này không có chương trình {a.draft_id}")
        if a.draft_id and a.campaign_id not in ("REPLAY_BM_01", selected["campaign_id"]):
            raise ToolError("campaign_id và draft_id không cùng chương trình")
        if not a.draft_id and a.campaign_id != "REPLAY_BM_01":
            selected = next(
                (
                    c
                    for c in campaign.campaigns(self.state).values()
                    if c["campaign_id"] == a.campaign_id
                ),
                None,
            )
        return selected

    def _replay_for(self, a: ReplayInput) -> dict[str, Any]:
        """Rebuild from the chosen draft and its actions; cached replay may predate an adjustment."""
        selected = self._selected_campaign(a)
        if selected:
            rp = campaign.performance(selected, a.through_day)
        elif a.campaign_id == "REPLAY_BM_01" and self.state.get("plan"):
            plan = self.state["plan"]
            targets = (self.state.get("target") or {}).get("options", [])
            payload = {
                "plan_inputs": plan["plan_version_inputs"],
                "option": plan["primary"],
                "secondary": plan.get("secondary"),
                "target": next(
                    (o["targeting"].get("recommended") for o in targets if o["option_id"] == "P"),
                    None,
                ),
                "secondary_target": next(
                    (o["targeting"].get("recommended") for o in targets if o["option_id"] == "S"),
                    None,
                ),
            }
            rp = simulation.replay(
                {"snapshot": payload, "campaign_id": "PREVIEW", "applied": []}, a.through_day
            )
        else:
            rp = kit.fetch_campaign_performance(a.campaign_id, a.through_day)
        self.state["replay"] = rp
        return rp

    def _monitor_campaign(self, a: MonitorInput) -> dict[str, Any]:
        camp = self._selected_campaign(a)
        done = sorted({*a.done, *(e["action"] for e in (camp or {}).get("applied", []))})
        status = (camp or {}).get("status") or a.status
        out = kit.monitor_campaign(self._replay_for(a), done, status)
        self.state["monitor"] = out
        return out

    def _estimate_campaign_change(self, a: EstimateInput) -> dict[str, Any]:
        change = a.change()
        if not change:
            raise ToolError("chưa có thay đổi: truyền budget, budget_mul hoặc voucher")
        target = self._selected_campaign(a)
        margin = a.margin_pct
        if margin is None and not (target or {}).get("snapshot"):
            margin = campaign.margin_of(self.state)
        replay = self._replay_for(a)
        camp = campaign.current(
            self.state, replay["campaign_id"], margin, (target or {}).get("draft_id")
        )
        if a.voucher:
            if (
                camp["voucher"]["voucher_type"] == "percent_with_cap"
                and a.voucher.discount_amount is not None
            ):
                raise ToolError("voucher phần trăm: dùng discount_pct hoặc cap_amount")
            if camp["voucher"]["voucher_type"] == "fixed_amount" and (
                a.voucher.discount_pct is not None or a.voucher.cap_amount is not None
            ):
                raise ToolError("voucher giảm tiền: dùng discount_amount")
        out = kit.estimate_campaign_change(camp, replay, change)
        out["revision"] = len((target or {}).get("applied", []))
        # which campaign the estimate is for: "Áp dụng" applies it there only
        out["draft_id"] = (target or {}).get("draft_id")
        self.state["estimate"] = out
        return out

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
        target_opt = next(
            (o for o in target["options"] if o["option_id"] == option["option_id"]), None
        )
        if target_opt is None:
            raise ToolError("chưa tính tệp cho phương án này: chạy lại suggest_target")
        if a.target_set not in (target_opt.get("targeting") or {}):
            raise ToolError(
                f"chưa có tệp {a.target_set}: gọi suggest_target"
                + (" với custom_relations" if a.target_set == "custom" else "")
            )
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
            "secondary_target": next(
                (
                    o["targeting"].get(a.target_set)
                    for o in target["options"]
                    if o["option_id"] == "S"
                ),
                None,
            )
            if secondary
            else None,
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
