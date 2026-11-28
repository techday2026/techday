import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Landing from './Landing'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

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

it('starts only in view and preserves progress while the example is off screen', () => {
  vi.useFakeTimers()
  let notify!: IntersectionObserverCallback
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { notify = callback }
    observe() {}
    disconnect() {}
  })
  const visibility = (visible: boolean) => act(() => notify([
    { isIntersecting: visible, intersectionRatio: visible ? 1 : 0 } as IntersectionObserverEntry,
  ], {} as IntersectionObserver))
  render(<Landing authenticated={false} />)
  act(() => vi.advanceTimersByTime(12000))
  expect(screen.getByRole('region', { name: 'Nhập thông tin quán' })).toBeInTheDocument()
  visibility(true)
  act(() => vi.advanceTimersByTime(4000))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  visibility(false)
  act(() => vi.advanceTimersByTime(12000))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  visibility(true)
  act(() => vi.advanceTimersByTime(4000))
  expect(screen.getByRole('region', { name: 'Chọn ưu đãi' })).toBeInTheDocument()
})

it('pauses, resumes remaining time and gives manual navigation control', () => {
  vi.useFakeTimers()
  render(<Landing authenticated />)
  act(() => vi.advanceTimersByTime(3000))
  fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng trình diễn' }))
  act(() => vi.advanceTimersByTime(16000))
  expect(screen.getByRole('region', { name: 'Nhập thông tin quán' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục trình diễn' }))
  act(() => vi.advanceTimersByTime(5000))
  expect(screen.getByRole('region', { name: 'Chọn ưu đãi' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Bước tiếp theo' }))
  act(() => vi.advanceTimersByTime(16000))
  expect(screen.getByRole('region', { name: 'Chọn nhóm khách' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Tiếp tục trình diễn' })).toBeInTheDocument()
})

it('stays at the monitor until explicitly replayed and stops in a hidden browser tab', () => {
  vi.useFakeTimers()
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  render(<Landing authenticated />)
  act(() => vi.advanceTimersByTime(4000))
  visibility.mockReturnValue('hidden')
  fireEvent(document, new Event('visibilitychange'))
  act(() => vi.advanceTimersByTime(16000))
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  visibility.mockReturnValue('visible')
  fireEvent(document, new Event('visibilitychange'))
  act(() => vi.advanceTimersByTime(4000))
  for (let i = 0; i < 3; i++) act(() => vi.advanceTimersByTime(8000))
  expect(screen.getByRole('region', { name: 'Theo dõi chương trình' })).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(24000))
  expect(screen.getByRole('region', { name: 'Theo dõi chương trình' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Chạy lại tự động' }))
  expect(screen.getByRole('region', { name: 'Nhập thông tin quán' })).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(8000))
  expect(screen.getByRole('region', { name: 'Chọn ưu đãi' })).toBeInTheDocument()
})

it('starts paused for reduced motion but allows an explicit play request', () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  render(<Landing authenticated={false} />)
  act(() => vi.advanceTimersByTime(16000))
  expect(screen.getByRole('region', { name: 'Nhập thông tin quán' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục trình diễn' }))
  act(() => vi.advanceTimersByTime(8000))
  expect(screen.getByRole('region', { name: 'Chọn ưu đãi' })).toBeInTheDocument()
})
