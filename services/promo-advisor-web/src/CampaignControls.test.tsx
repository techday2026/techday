import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CampaignControls, { HourlyStats } from './CampaignControls'
import { CAMPAIGN_DAY7 } from './test/campaign'
import type { CampaignView } from './types'
import { ConflictError, updateCampaign } from './api'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const view: CampaignView = {
  ...CAMPAIGN_DAY7,
  settings: {
    scenario: 'slow', scenarios: [{ code: 'slow', label: 'Chậm hơn kế hoạch' }, { code: 'fast', label: 'Tiêu ngân sách nhanh' }],
    share_transactions: false, internal_merchant: false, weekly_revenue: {},
  },
}

describe('campaign data controls', () => {
  it('requires an explicit reset, converts declared revenue to VND, and changes consent', () => {
    const update = vi.fn().mockResolvedValue(undefined)
    render(<CampaignControls view={view} busy={false} internal onUpdate={update} />)
    fireEvent.change(screen.getByLabelText('Kịch bản mô phỏng'), { target: { value: 'fast' } })
    expect(update).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Đổi kịch bản và chạy lại' }))
    expect(update).toHaveBeenLastCalledWith({ scenario: 'fast' })
    fireEvent.click(screen.getByLabelText('Quán đồng ý cho dùng giao dịch MoMo'))
    expect(update).toHaveBeenLastCalledWith({ share_transactions: true })
    fireEvent.change(screen.getByLabelText('Tổng doanh thu'), { target: { value: '50.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu doanh thu' }))
    expect(update).toHaveBeenLastCalledWith({ week: 1, revenue_vnd: 50_500_000 })
  })

  it('shows saved data, permits zero revenue, and clears the field when moving weeks', () => {
    const update = vi.fn().mockResolvedValue(undefined)
    const saved = { ...view, settings: { ...view.settings!, weekly_revenue: { '1': 50_000_000 }, share_transactions: true } }
    const { rerender } = render(<CampaignControls view={saved} busy={false} internal={false} onUpdate={update} />)
    expect(screen.queryByLabelText('Kịch bản mô phỏng')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Đã lưu: 50')
    expect(screen.getByText(/Lượt dùng của khách mới/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Tổng doanh thu'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu doanh thu' }))
    expect(update).toHaveBeenLastCalledWith({ week: 1, revenue_vnd: 0 })
    rerender(<CampaignControls view={{ ...saved, day: 8 }} busy={false} internal={false} onUpdate={update} />)
    expect(screen.getByRole('heading', { name: 'Doanh thu tuần 2' })).toBeInTheDocument()
    expect(screen.getByLabelText('Tổng doanh thu')).toHaveValue(null)
  })

  it('provides hourly counts as an accessible table as well as a chart', () => {
    const hours = Array.from({ length: 24 }, (_, h) => h)
    render(<HourlyStats view={{ ...view, replay: { ...view.replay, days: [{ day: 1, redeems: 276, cost_vnd: 1000, budget_used_pct: 1, hour_histogram: hours }] } }} />)
    expect(screen.getByRole('img', { name: /Lượt dùng theo giờ/ })).toBeInTheDocument()
    fireEvent.click(screen.getByText('Xem số lượt theo giờ'))
    expect(screen.getByRole('row', { name: '23h 23' })).toBeInTheDocument()
  })

  it('sends the draft and day, and exposes server validation errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(view), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await updateCampaign('conv', 'DRAFT-12345678', 7, { week: 1, revenue_vnd: 50_000_000 })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ draft_id: 'DRAFT-12345678', day: 7, week: 1, revenue_vnd: 50_000_000 })
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: 'chương trình đã kết thúc' }), { status: 409 }))
    await expect(updateCampaign('conv', 'DRAFT-12345678', 7, { scenario: 'fast' })).rejects.toThrow(ConflictError)
  })
})
