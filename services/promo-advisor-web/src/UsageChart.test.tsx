import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import UsageChart from './UsageChart'

afterEach(cleanup)

it('labels both axes with redemption counts, ticks and an independent forecast', () => {
  render(<UsageChart values={[{ label: '1', value: 70 }, { label: '2', value: 120 }]} forecast={100} xLabel="Ngày" label="Lượt dùng theo ngày" />)
  const chart = within(screen.getByRole('img', { name: 'Lượt dùng theo ngày' }))
  expect(chart.getByText('Lượt dùng voucher')).toBeInTheDocument()
  expect(chart.getByText('Ngày')).toBeInTheDocument()
  for (const tick of ['0', '50', '100', '150', '200']) expect(chart.getByText(tick)).toBeInTheDocument()
  expect(chart.getByText('Ngày 2: 120 lượt dùng voucher')).toBeInTheDocument()
  expect(chart.getByText('Kế hoạch: 100 lượt dùng mỗi ngày')).toBeInTheDocument()
})

it('keeps a visible zero-based scale when there are no redemptions', () => {
  render(<UsageChart values={[{ label: '0', value: 0 }]} xLabel="Giờ trong ngày" label="Theo giờ" />)
  expect(screen.getByText('Giờ trong ngày')).toBeInTheDocument()
  expect(screen.getByText('4')).toBeInTheDocument()
  expect(screen.getByRole('img').innerHTML).not.toMatch(/NaN|Infinity/)
})
