// Copy of GET /api/v1/catalog `.ui` (kit knowledge/ui_copy.yaml, flow.yaml, monitor.yaml v3.2).
// Regenerate: cd ../promo-advisor-api && .venv/bin/python -c "import json; from app import kit; print(json.dumps(kit.ui_config(), ensure_ascii=False))"
import type { UiConfig } from '../types'

export const UI_CONFIG = {
  "copy": {
    "version": 0.1,
    "modes": {
      "merchant": "Chủ quán",
      "internal": "Nội bộ"
    },
    "glossary": {
      "expected_rr": "cứ ~{n} voucher phát ra thì 1 cái được dùng",
      "vc_stock": "số voucher phát ra",
      "min_spend": "đơn tối thiểu",
      "aov": "đơn trung bình của quán",
      "margin_pct": "tiền lời mỗi đơn",
      "benchmark": "các quán tương tự",
      "peer_group": "các quán tương tự",
      "gmv_per_cost": "mỗi 1.000đ giảm giá đi kèm đơn hàng trị giá ~{x}đ",
      "input_completeness": "bạn đã cung cấp {have}/{total} thông tin",
      "pool": "nhắm tới khoảng {n} người",
      "capacity": "nhóm này dùng được tối đa ~{n} lượt",
      "expected_redeems": "dự kiến ~{n} lượt dùng",
      "expected_cost": "dự kiến tốn ~{n}",
      "budget_share": "{pct}% ngân sách"
    },
    "confidence": {
      "high": "Chắc",
      "medium": "Khá",
      "low": "Tham khảo"
    },
    "voucher_type": {
      "fixed_amount": "Giảm {amount} cho đơn từ {min_spend}",
      "percent_with_cap": "Giảm {pct}% tối đa {cap} cho đơn từ {min_spend}",
      "product_scope_suffix": "cho sản phẩm"
    },
    "objective_why": {
      "increase_aov": "giúp khách mua nhiều hơn mỗi lần",
      "acquisition_new_user": "kéo người mới thử quán",
      "winback": "mời khách cũ quay lại",
      "retention_frequency": "giúp khách quen ghé thường hơn",
      "offpeak_traffic": "kéo khách vào giờ vắng",
      "push_new_product": "để khách thử sản phẩm mới"
    },
    "steps": [
      {
        "key": "offer",
        "title": "Chương trình ưu đãi",
        "next_button": "Tiếp: chọn đối tượng khách hàng →"
      },
      {
        "key": "audience",
        "title": "Đối tượng khách hàng",
        "next_button": "Tiếp: xem lại & gửi duyệt →"
      },
      {
        "key": "review",
        "title": "Xem lại & gửi duyệt",
        "primary_button": "Gửi duyệt",
        "secondary_button": "Chạy thử 7 ngày xem sao"
      }
    ],
    "summary_card": {
      "title": "{voucher_text}, chạy {days} ngày",
      "numbers": [
        "Ngân sách",
        "Voucher phát ra",
        "Dự kiến lượt dùng",
        "Nhắm tới"
      ],
      "footnote": "Ước tính dựa trên {n} chương trình của các quán {industry} tương tự · Độ chắc chắn: {confidence} · Bạn đã cung cấp {have}/{total} thông tin",
      "pool_tooltip": "Những người có thể thấy và nhận ưu đãi của quán trên MoMo. Số voucher phát ra do ngân sách quyết định; phát hết thì dừng."
    },
    "ask_info": {
      "aov": "Một đơn ở quán thường khoảng bao nhiêu tiền?",
      "margin_pct": "Bán 100.000đ thì quán lời khoảng bao nhiêu %?",
      "district": "Quán ở quận nào?",
      "budget": "Bạn muốn chi tối đa bao nhiêu cho khuyến mãi lần này?",
      "products": "Sản phẩm mới tên gì, giá bao nhiêu?"
    },
    "quick_adjust": {
      "roi": "Tiết kiệm hơn",
      "growth": "Nhiều khách hơn",
      "balanced": "Cân bằng"
    },
    "audience_dimensions": [
      {
        "key": "location",
        "label": "Vị trí",
        "controls": [
          "tỉnh/thành",
          "chọn nhiều quận",
          "chỉ người đang ở gần quán (theo vị trí điện thoại)"
        ],
        "maps_to": "suggest_target.location ('Tỉnh|Quận A;Quận B') + custom_near_only"
      },
      {
        "key": "demographic",
        "label": "Độ tuổi, giới tính",
        "maps_to": "suggest_target.ages / gender"
      },
      {
        "key": "relation",
        "label": "Quan hệ với quán",
        "options": {
          "active": "Khách đang mua (≤30 ngày)",
          "lapsed": "Khách lâu chưa quay lại (31–180 ngày)",
          "dormant": "Khách lâu lắm không mua (>180 ngày)",
          "never": "Người chưa từng mua ở quán"
        },
        "no_data_note": "Quán chưa có dữ liệu khách cũ trên MoMo, nên chỉ chọn được người chưa từng mua.",
        "maps_to": "suggest_target.custom_relations"
      },
      {
        "key": "habit",
        "label": "Thói quen chi tiêu",
        "options": {
          "all": "Không giới hạn",
          "same": "Chỉ người hay mua {industry_noun}"
        },
        "note": "Áp dụng cho người chưa từng mua",
        "maps_to": "suggest_target.custom_habit"
      },
      {
        "key": "exclude",
        "label": "Loại trừ",
        "options": {
          "exclude_active": "Không gửi cho khách đang mua (tránh giảm giá cho người vốn đã mua)"
        },
        "maps_to": "bỏ 'active' khỏi custom_relations"
      },
      {
        "key": "spending",
        "label": "Mức chi tiêu",
        "status": "Chưa có dữ liệu (để disabled)"
      }
    ],
    "industry_noun": {
      "fnb_restaurant": "đồ ăn uống",
      "fnb_cafe_tea": "cafe, trà sữa",
      "retail_convenience": "tạp hoá, siêu thị",
      "fashion": "thời trang",
      "beauty_spa": "làm đẹp",
      "overall": "cùng ngành"
    },
    "target_sets": {
      "recommended": {
        "title": "Gợi ý của trợ lý",
        "button": "Dùng gợi ý này"
      },
      "narrow": {
        "title": "Ít người, chắc khách hơn",
        "desc": "Chỉ người đang ở gần quán và hay mua {industry_noun}"
      },
      "broad": {
        "title": "Nhiều người, phủ rộng",
        "desc": "Mọi người phù hợp trong khu vực; chi phí cho mỗi khách mua thường cao hơn"
      },
      "custom": {
        "title": "Tự chọn",
        "button": "Dùng đối tượng này"
      }
    },
    "audience_meter": {
      "too_small": {
        "when": "ratio < 1",
        "label": "Quá ít người so với số voucher"
      },
      "ok": {
        "when": "1 <= ratio <= 4",
        "label": "Vừa đủ"
      },
      "too_broad": {
        "when": "ratio > 4",
        "label": "Hơi rộng: nhiều người ít liên quan"
      }
    },
    "warnings_plain": {
      "order": [
        "AOV_DEFAULT",
        "MARGIN_ASSUMED",
        "INDUSTRY_OVERALL",
        "LOCATION_FALLBACK_CITY",
        "CAPACITY_LT_DEMAND",
        "CUSTOM_CAPACITY_LT_DEMAND",
        "POOL_LT_STOCK",
        "POOL_TOO_NARROW",
        "CUSTOM_POOL_TOO_NARROW",
        "CUSTOM_OUTSIDE_PLAYBOOK",
        "MIN_SPEND_HIGH",
        "LIABILITY_HIGH",
        "NO_CUSTOMER_DATA",
        "BENCHMARK_THIN",
        "BENCHMARK_FALLBACK",
        "DURATION_OFF_PLAYBOOK"
      ],
      "AOV_DEFAULT": {
        "text": "Đang đoán đơn trung bình theo các quán tương tự",
        "action": "Nhập đơn trung bình"
      },
      "MARGIN_ASSUMED": {
        "text": "Đang đoán tiền lời mỗi đơn",
        "action": "Nhập tiền lời"
      },
      "INDUSTRY_OVERALL": {
        "text": "Đang so với quán của mọi ngành, số dự kiến kém sát",
        "action": "Chọn ngành"
      },
      "LOCATION_FALLBACK_CITY": {
        "text": "Chưa biết quận của quán, đang tính cả tỉnh (số người sẽ cao hơn thực tế)",
        "action": "Chọn quận"
      },
      "CAPACITY_LT_DEMAND": {
        "text": "Đối tượng đang ít người so với số voucher, có thể không dùng hết ngân sách",
        "action": "Mở rộng đối tượng"
      },
      "CUSTOM_CAPACITY_LT_DEMAND": {
        "text": "Đối tượng bạn chọn ít người so với số voucher, có thể không dùng hết ngân sách",
        "action": "Mở rộng đối tượng"
      },
      "POOL_LT_STOCK": {
        "text": "Số người nhắm tới ít hơn số voucher phát ra",
        "action": "Mở rộng đối tượng"
      },
      "POOL_TOO_NARROW": {
        "text": "Nhóm khách quá nhỏ, kết quả dễ dao động",
        "action": "Mở rộng đối tượng"
      },
      "CUSTOM_POOL_TOO_NARROW": {
        "text": "Nhóm khách bạn chọn quá nhỏ, kết quả dễ dao động",
        "action": "Nới bộ lọc"
      },
      "CUSTOM_OUTSIDE_PLAYBOOK": {
        "text": "Đối tượng có nhóm khách thường không gửi cho mục tiêu này",
        "action": "Xem lại đối tượng"
      },
      "MIN_SPEND_HIGH": {
        "text": "Đơn tối thiểu cao so với đơn thường, ít khách đạt được",
        "action": "Hạ đơn tối thiểu"
      },
      "LIABILITY_HIGH": {
        "text": "Nếu khách dùng nhiều hơn dự kiến, chi phí có thể vượt ngân sách. Nên đặt giới hạn số voucher mỗi ngày khi tạo chương trình"
      },
      "NO_CUSTOMER_DATA": {
        "text": "Quán chưa có dữ liệu khách cũ trên MoMo nên chỉ nhắm được người chưa từng mua"
      },
      "BENCHMARK_THIN": {
        "text": "Ít quán tương tự để so sánh, số dự kiến chỉ để tham khảo"
      },
      "BENCHMARK_FALLBACK": {
        "text": "Không đủ quán giống hệt bạn, đang so với nhóm quán rộng hơn"
      },
      "DURATION_OFF_PLAYBOOK": {
        "text": "Thời gian chạy khác với mức thường dùng cho mục tiêu này"
      },
      "internal_only": [
        "MOCK_SOURCE",
        "CONSENT_UNVERIFIED",
        "REACH_NOT_EVALUATED",
        "CANDIDATES_DROPPED",
        "DISTRICT_MAPPED",
        "DISTRICT_NOT_FOUND",
        "DEMOGRAPHIC_ASSUMED_INDEPENDENT",
        "NO_ELIGIBLE_SEGMENT"
      ],
      "footnote_always": "Dữ liệu mô phỏng"
    },
    "replay_plain": {
      "banner": "Đây là chạy thử mô phỏng, không phải số thật.",
      "headline": "Sau {day} ngày: {actual} lượt dùng, kế hoạch là {forecast} ({direction} {pct}%). Đã tiêu {budget_pct}% ngân sách.",
      "segment_low": "Nhóm {segment} dùng rất ít: cứ 100 voucher gửi chỉ ~{n} cái được dùng.",
      "min_spend_ok": "Đơn tối thiểu bằng {x} lần đơn thường: chưa phải lý do chính.",
      "min_spend_high": "Đơn tối thiểu bằng {x} lần đơn thường: hơi cao, nên hạ xuống.",
      "top_hours": "Khách dùng nhiều nhất lúc {hours}.",
      "actions": {
        "narrow": "Chỉ gửi cho người gần quán, hay mua {industry_noun}",
        "min_spend": "Hạ đơn tối thiểu xuống",
        "keep": "Giữ nguyên"
      },
      "segment_names": {
        "active": "khách đang mua",
        "lapsed": "khách lâu chưa quay lại",
        "dormant": "khách lâu lắm không mua",
        "never_vertical": "người chưa từng mua nhưng hay mua {industry_noun}",
        "never_other": "người chưa từng mua, ít mua ngành này"
      }
    },
    "brief_template": "KẾ HOẠCH KHUYẾN MÃI · {merchant_name}\nMục tiêu: {objective_label} · Ngân sách {budget} · {days} ngày\n\nƯU ĐÃI\n- Chính: {primary_text} · {primary_stock} voucher · mỗi khách tối đa {usage_limit} lần\n- Phụ: {secondary_text} · {secondary_stock} voucher\n\nĐỐI TƯỢNG KHÁCH HÀNG ({target_set_label})\n- Vị trí: {location}\n- Độ tuổi, giới tính: {demographic}\n- Quan hệ với quán: {relations}\n- Thói quen chi tiêu: {habit}\n- Loại trừ: {exclude}\n- Mức chi tiêu: Chưa có dữ liệu\n- Nhắm tới khoảng: {pool} người\n\nDỰ KIẾN (ước tính từ các quán tương tự, độ chắc chắn: {confidence})\n- ~{redeems} lượt dùng · tốn ~{cost}\n\nCẦN LƯU Ý\n{plain_warnings}\n",
    "navigation": [
      "Lên kế hoạch",
      "Chương trình",
      "Cấu hình (Nội bộ)"
    ],
    "campaign_status": {
      "pending_approval": "Chờ duyệt",
      "running": "Đang chạy",
      "paused": "Tạm dừng",
      "ended": "Đã kết thúc"
    },
    "campaign_screen": {
      "kpis": [
        "Lượt dùng so với kế hoạch",
        "Ngân sách đã tiêu",
        "Chi phí mỗi lượt dùng",
        "Đơn có dùng voucher"
      ],
      "chart": "Lượt dùng mỗi ngày so với kế hoạch (vạch xanh); vạch dọc = ngày đã chỉnh",
      "by_segment_columns": [
        "Nhóm",
        "Đã gửi",
        "Đã dùng",
        "Cứ 100 voucher"
      ],
      "suggestions_title": "Trợ lý đề xuất",
      "suggestion_effect_prefix": "Nếu áp dụng: ",
      "history_title": "Đã chỉnh",
      "ended_title": "Tổng kết sau {days} ngày",
      "ended_reuse": "Lên kế hoạch mới từ chương trình này",
      "data_level_title": "Mức dữ liệu của quán",
      "data_level_labels": {
        "campaign": "Cơ bản",
        "momo_txn": "MoMo",
        "total_revenue": "Đầy đủ"
      },
      "data_level_hint": "Bật thêm lớp 2–3 để biết khuyến mãi kéo được khách mới hay chỉ giảm giá cho khách cũ, và có làm doanh thu tổng tăng không."
    },
    "adjust_chat": {
      "title": "Chỉnh chương trình",
      "placeholder": "vd \"tăng ngân sách 10%\", \"tăng mức giảm lên 8k\", \"hạ đơn tối thiểu còn 38k\"",
      "ask_ambiguous": "Bạn muốn tăng {x}% cho phần nào?",
      "estimated": "Mình đã ước tính lại cho {change}. Xem bảng so sánh, đồng ý thì bấm Áp dụng.",
      "table_rows": [
        "Ưu đãi chính",
        "Ngân sách",
        "Lượt dùng/ngày (từ mai)",
        "Dự kiến lượt dùng cả kỳ",
        "Dự kiến chi phí cả kỳ",
        "Chi phí mỗi lượt dùng",
        "Hết ngân sách"
      ],
      "method_note": "Cách ước tính: tốc độ dùng thực tế 3 ngày gần nhất × thay đổi tỉ lệ dùng theo các quán tương tự có cùng kiểu ưu đãi, chặn theo ngân sách còn lại. Số là ước tính.",
      "applied": "Đã áp dụng từ ngày {day}: {change}. Biểu đồ và số dự kiến đã cập nhật.",
      "warnings": {
        "CHANGE_OVER_MARGIN": "Mức giảm vượt {pct}% tiền lời mỗi đơn: dễ lỗ",
        "CHANGE_MIN_SPEND_HIGH": "Đơn tối thiểu cao hơn 1,6 lần đơn thường: rất ít khách đạt",
        "BUDGET_NOT_BINDING": "Ngân sách hiện chưa phải giới hạn, nên thêm ngân sách không làm tăng lượt dùng. Muốn nhiều lượt dùng hơn: tăng mức giảm, hạ đơn tối thiểu hoặc mở rộng đối tượng."
      }
    },
    "config_screen": {
      "intro": "Đội vận hành chỉnh luật của agent mà không cần sửa code: mỗi ô là một dòng trong knowledge/*.yaml. Thay đổi áp dụng cho lần lên kế hoạch tiếp theo.",
      "tabs": [
        "Playbook theo mục tiêu",
        "Guardrail & ngân sách",
        "Đối tượng khách hàng",
        "Theo dõi & tự động",
        "Luồng & phân quyền",
        "Lịch sử thay đổi"
      ],
      "reset": "Khôi phục mặc định"
    }
  },
  "flow": {
    "version": 0.1,
    "confirm_industry": true,
    "allow_custom_audience": true,
    "require_replay_before_submit": false,
    "agent_can_approve": false
  },
  "thresholds": {
    "min_day": 2,
    "pace_low": 0.85,
    "pace_high": 1.15,
    "burn_high": 1.15,
    "no_use_ratio": 0.15,
    "seg_low_conv_ratio": 0.5,
    "weak_min_delivery_share": 0.2,
    "min_spend_ratio_high": 1.2,
    "top_hours_share": 0.35
  },
  "automation": {
    "auto_pause": false,
    "auto_pause_cost_ratio": 1.5
  },
  "actions": {
    "narrow": {
      "label": "Ngừng gửi cho nhóm dùng ít",
      "change": "target_set=narrow hoặc bỏ segment yếu"
    },
    "minspend": {
      "label": "Hạ đơn tối thiểu",
      "change": "min_spend_factor 0.85 (design_plan)"
    },
    "cap_daily": {
      "label": "Giới hạn số voucher mỗi ngày",
      "change": "daily_cap = stock còn lại / ngày còn lại"
    },
    "budget_up": {
      "label": "Thêm 30% ngân sách",
      "change": "budget × 1.3"
    },
    "notify": {
      "label": "Gửi nhắc nhở vào giờ đông",
      "change": "push trước top_hours"
    },
    "boost": {
      "label": "Tăng mức giảm",
      "change": "discount × 1.2 (kiểm guardrail margin)"
    },
    "broaden": {
      "label": "Mở rộng đối tượng",
      "change": "target_set=broad"
    },
    "pause": {
      "label": "Tạm dừng"
    },
    "resume": {
      "label": "Chạy tiếp"
    }
  },
  "rules": {
    "AUTO_PAUSE": {
      "level": "r",
      "title": "Chi phí mỗi lượt dùng vượt ngưỡng tự dừng",
      "actions": [
        "pause"
      ]
    },
    "NO_USE": {
      "level": "r",
      "title": "Chạy {day} ngày nhưng gần như chưa ai dùng",
      "actions": [
        "boost",
        "broaden",
        "pause"
      ],
      "effect": "Tăng mức giảm thường kéo lượt dùng lên rõ nhất; mở rộng đối tượng giúp nhiều người thấy hơn."
    },
    "WEAK_SEGMENT": {
      "level": "w",
      "title": "Một số nhóm khách nhận voucher nhưng gần như không dùng",
      "actions": [
        "narrow"
      ],
      "effect": "Dồn voucher cho nhóm dùng nhiều hơn."
    },
    "MIN_SPEND_HIGH": {
      "level": "w",
      "title": "Đơn tối thiểu đang cao so với đơn thường",
      "actions": [
        "minspend"
      ],
      "effect": "Nhiều khách dùng hơn, nhưng mỗi đơn nhỏ hơn một chút."
    },
    "SLOW": {
      "level": "w",
      "title": "Lượt dùng thấp hơn kế hoạch {gap}%",
      "actions": [
        "boost"
      ],
      "effect": "Có thể chờ thêm 1–2 ngày, hoặc tăng mức giảm."
    },
    "BURN_FAST": {
      "level": "w",
      "title": "Ngân sách đang tiêu nhanh hơn dự kiến",
      "actions": [
        "cap_daily",
        "budget_up"
      ],
      "effect": "Giới hạn voucher mỗi ngày để chạy đủ thời gian; hoặc thêm ngân sách nếu đang hiệu quả."
    },
    "GOOD": {
      "level": "g",
      "title": "Chạy tốt hơn dự kiến",
      "actions": [
        "budget_up"
      ],
      "effect": "Có thể thêm ngân sách để tận dụng đà tốt."
    },
    "PEAK_HOURS": {
      "level": "i",
      "title": "Khách dùng nhiều nhất lúc {hours}",
      "actions": [
        "notify"
      ],
      "effect": "Gửi nhắc nhở ngay trước các giờ này."
    },
    "ON_TRACK": {
      "level": "g",
      "title": "Đang đúng kế hoạch, chưa cần chỉnh",
      "actions": []
    },
    "WAITING": {
      "level": "i",
      "title": "Đang thu thập số liệu",
      "actions": []
    }
  },
  "data_levels": [
    {
      "key": "campaign",
      "label": "Dữ liệu chương trình",
      "note": "Voucher đã gửi, đã dùng, chi phí: MoMo luôn có"
    },
    {
      "key": "momo_txn",
      "label": "Giao dịch MoMo của quán",
      "note": "Cần quán đồng ý chia sẻ (merchant nội bộ: có sẵn). Mở thêm: khách mới / khách cũ, so sánh trước–sau"
    },
    {
      "key": "total_revenue",
      "label": "Doanh thu tổng của quán",
      "note": "Quán tự nhập theo tuần (cả tiền mặt). Mở thêm: tỉ trọng doanh thu đến từ khuyến mãi"
    }
  ]
} as unknown as UiConfig
