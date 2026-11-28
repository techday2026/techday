import { useState, type FormEvent } from 'react'
import { CITY_REGION, REGION_CITY, SCALE_LABEL, kfmt } from './format'
import type { Catalog, Field, PanelState } from './types'

type Props = {
  catalog: Catalog | null
  state: PanelState
  busy: boolean
  onSubmit: (input: Record<string, unknown>, location: string) => void
  onClose: () => void
}

const fieldValue = (f: unknown): Field | null =>
  f && typeof f === 'object' && 'source' in (f as Field) ? (f as Field) : null

// Only what the user declared is prefilled; industry defaults stay as placeholders.
function declared(f: unknown): string {
  const v = fieldValue(f)
  return v && (v.source === 'declared' || v.source === 'data') && v.value != null ? String(v.value) : ''
}

function initial(state: PanelState) {
  const plan = state.plan
  const pv = plan?.plan_version_inputs
  const m = plan?.profile.merchant ?? {}
  const b = plan?.profile.business ?? {}
  const loc = state.target?.location
  const region = fieldValue(m.region)?.value as string | undefined
  const margin = declared(b.margin_pct)
  return {
    merchantId: typeof m.merchant_id === 'string' ? m.merchant_id : '',
    name: declared(m.merchant_name),
    industry: pv?.industry ?? '',
    scale: pv?.scale ?? '',
    objective: pv?.objective ?? 'increase_aov',
    budget: pv ? String(pv.budget_vnd) : '',
    days: pv?.days ? String(pv.days) : '',
    city: loc?.city ?? (region ? REGION_CITY[region] : '') ?? '',
    district: loc?.districts?.[0] ?? '',
    branches: declared(m.branch_count),
    aov: declared(b.aov),
    margin: margin ? String(Math.round(Number(margin) * 100)) : '',
    productName: '',
    productPrice: '',
    productMargin: '',
    productUsp: '',
  }
}

const digits = (s: string) => s.replace(/[^\d]/g, '')

function InputForm({ catalog, state, busy, onSubmit, onClose }: Props) {
  const [f, setF] = useState(() => initial(state))
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const merchant = catalog?.merchants.find((x) => x.merchant_id === f.merchantId)
  const defaults = state.plan?.profile.business
  const placeholder = (k: string, fmt: (v: number) => string) => {
    const d = fieldValue(defaults?.[k])
    return d?.source === 'industry_default' && typeof d.value === 'number' ? `mặc định ngành ${fmt(d.value)}` : ''
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const budget = Number(f.budget)
    if (!budget) return setError('Cần ngân sách.')
    if (!merchant && !f.industry) return setError('Cần ngành hoặc merchant nội bộ.')
    if (!merchant && !f.scale) return setError('Cần quy mô.')
    const isProduct = f.objective === 'push_new_product' && f.productName.trim()
    if (isProduct && !Number(f.productPrice)) return setError('Cần giá bán sản phẩm.')
    setError(null)

    const codes = new Set([...(catalog?.industries.map((i) => i.code) ?? []), 'overall'])
    const industry = merchant ? merchant.industry : f.industry.trim()
    const input: Record<string, unknown> = {
      merchant_id: merchant?.merchant_id,
      merchant_name: f.name.trim() || undefined,
      industry,
      industry_confirmed: codes.has(industry) || undefined,
      scale: merchant ? merchant.scale : f.scale,
      objective: f.objective,
      budget,
      days: Number(f.days) || undefined,
      region: f.city ? CITY_REGION[f.city] : merchant?.region,
      branch_count: Number(f.branches) || undefined,
      aov: Number(f.aov) || undefined,
      margin_pct: Number(f.margin) ? Number(f.margin) / 100 : undefined,
      products: isProduct
        ? [
            {
              product_name: f.productName.trim(),
              product_price: Number(f.productPrice),
              product_margin_pct: Number(f.productMargin) ? Number(f.productMargin) / 100 : undefined,
              product_usp: f.productUsp.trim() || undefined,
            },
          ]
        : undefined,
    }
    for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k]
    const location = f.city ? `${f.city}${f.district ? `|${f.district}` : ''}` : ''
    onSubmit(input, location)
  }

  const cities = Object.keys(catalog?.districts ?? {})
  const districts = f.city ? (catalog?.districts[f.city] ?? []) : []

  return (
    <form className="card form-card" onSubmit={submit} aria-labelledby="form-h">
      <h3 id="form-h">
        Thông tin đầu vào <span className="hu">Bạn quyết</span>
      </h3>
      <div className="fgrid">
        <label className="span2">
          Merchant nội bộ
          <select value={f.merchantId} onChange={(e) => set('merchantId')(e.target.value)}>
            <option value="">— Merchant bên ngoài (tự khai) —</option>
            {catalog?.merchants.map((m) => (
              <option key={m.merchant_id} value={m.merchant_id}>
                {m.merchant_id} · {m.merchant_name} ({m.industry}, {m.scale}, {m.region})
              </option>
            ))}
          </select>
        </label>
        {!merchant && (
          <>
            <label>
              Tên merchant
              <input value={f.name} onChange={(e) => set('name')(e.target.value)} />
            </label>
            <label>
              Ngành
              <select value={f.industry} onChange={(e) => set('industry')(e.target.value)}>
                <option value="">— Chọn —</option>
                {catalog?.industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
                <option value="overall">Không ngành nào hợp (benchmark tổng)</option>
                {f.industry && !catalog?.industries.some((i) => i.code === f.industry) && f.industry !== 'overall' && (
                  <option value={f.industry}>{f.industry}</option>
                )}
              </select>
            </label>
            <label>
              Quy mô
              <select value={f.scale} onChange={(e) => set('scale')(e.target.value)}>
                <option value="">—</option>
                {(catalog?.scales ?? Object.keys(SCALE_LABEL)).map((s) => (
                  <option key={s} value={s}>
                    {SCALE_LABEL[s] ?? s}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label>
          Mục tiêu
          <select value={f.objective} onChange={(e) => set('objective')(e.target.value)}>
            {catalog?.objectives.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ngân sách (đ)
          <input inputMode="numeric" required value={f.budget} onChange={(e) => set('budget')(digits(e.target.value))} />
        </label>
        <label>
          Số ngày
          <input inputMode="numeric" value={f.days} onChange={(e) => set('days')(digits(e.target.value))} />
        </label>
        <label>
          Tỉnh / thành phố
          <select
            value={f.city}
            onChange={(e) => setF((x) => ({ ...x, city: e.target.value, district: '' }))}
          >
            <option value="">— Theo khu vực merchant —</option>
            {cities.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Quận / huyện
          <select value={f.district} onChange={(e) => set('district')(e.target.value)} disabled={!f.city}>
            <option value="">— Cả tỉnh —</option>
            {districts.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        {!merchant && (
          <>
            <label>
              Số cửa hàng
              <input inputMode="numeric" value={f.branches} onChange={(e) => set('branches')(digits(e.target.value))} />
            </label>
            <label>
              AOV (đ)
              <input
                inputMode="numeric"
                value={f.aov}
                placeholder={placeholder('aov', kfmt)}
                onChange={(e) => set('aov')(digits(e.target.value))}
              />
            </label>
          </>
        )}
        <label>
          Biên lợi nhuận (%)
          <input
            inputMode="numeric"
            value={f.margin}
            placeholder={placeholder('margin_pct', (v) => `${Math.round(v * 100)}%`)}
            onChange={(e) => set('margin')(digits(e.target.value))}
          />
        </label>
      </div>
      {f.objective === 'push_new_product' && (
        <fieldset className="fgrid product">
          <legend>Sản phẩm mới</legend>
          <label>
            Tên sản phẩm
            <input value={f.productName} onChange={(e) => set('productName')(e.target.value)} />
          </label>
          <label>
            Giá bán (đ)
            <input inputMode="numeric" value={f.productPrice} onChange={(e) => set('productPrice')(digits(e.target.value))} />
          </label>
          <label>
            Biên lợi nhuận SP (%)
            <input inputMode="numeric" value={f.productMargin} onChange={(e) => set('productMargin')(digits(e.target.value))} />
          </label>
          <label>
            Điểm nổi bật (USP)
            <input value={f.productUsp} onChange={(e) => set('productUsp')(e.target.value)} />
          </label>
        </fieldset>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="controls">
        <button type="submit" className="primary" disabled={busy}>
          Chạy plan
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Đóng
        </button>
        <span className="muted-inline">Agent chạy lại tool với đúng thông tin này.</span>
      </div>
    </form>
  )
}

export default InputForm
