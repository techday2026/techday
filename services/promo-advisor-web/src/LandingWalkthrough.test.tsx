import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import Landing from './Landing'

afterEach(cleanup)

it('walks from merchant input through approval to campaign monitoring and restarts', () => {
  render(<Landing authenticated={false} />)
  expect(screen.getByRole('button', { name: 'Quay lại' })).toBeDisabled()
  expect(within(screen.getByRole('region', { name: 'Nhập thông tin quán' })).getByText(/Tiệm bánh mì ở Quận 1/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp theo' }))
  expect(screen.getByRole('region', { name: 'Chọn ưu đãi' })).toHaveTextContent('Giảm 8.000đ')
  fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp theo' }))
  expect(screen.getByRole('region', { name: 'Chọn nhóm khách' })).toHaveTextContent('47.700')
  fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp theo' }))
  expect(screen.getByRole('region', { name: 'Gửi duyệt chương trình' })).toHaveTextContent('Chờ duyệt')
  expect(screen.queryByRole('button', { name: 'Duyệt' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Xem sau khi duyệt' }))
  const monitor = within(screen.getByRole('region', { name: 'Theo dõi chương trình' }))
  expect(monitor.getByRole('img', { name: 'Ví dụ lượt dùng voucher trong 7 ngày' })).toBeInTheDocument()
  expect(monitor.getByRole('link', { name: 'Mở mục Chương trình →' })).toHaveAttribute('href', '/campaigns')
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại từ đầu' }))
  expect(screen.getByRole('region', { name: 'Nhập thông tin quán' })).toBeInTheDocument()
})

it('allows direct step selection and back navigation while retaining the real start link', () => {
  render(<Landing authenticated />)
  const steps = within(screen.getByRole('list', { name: 'Các bước tạo và theo dõi chương trình' }))
  fireEvent.click(steps.getByRole('button', { name: /^Theo dõi chương trình/ }))
  expect(steps.getByRole('button', { name: /^Theo dõi chương trình/ })).toHaveAttribute('aria-current', 'step')
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
  expect(screen.getByRole('region', { name: 'Gửi duyệt chương trình' })).toBeInTheDocument()
  expect(steps.getByRole('button', { name: /^Gửi duyệt chương trình/ })).toHaveAttribute('aria-current', 'step')
  for (const link of screen.getAllByRole('link', { name: 'Bắt đầu lập kế hoạch' })) expect(link).toHaveAttribute('href', '/chat')
})
