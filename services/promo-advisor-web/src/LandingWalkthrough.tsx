import { useEffect, useRef, useState } from 'react'
import Link from './Link'
import { ROUTES } from './router'
import UsageChart from './UsageChart'

const STEP_DURATION = 8000

const STEPS = [
  { title: 'Nhập thông tin quán', description: 'Cho biết quán bán gì, ở đâu, mục tiêu, ngân sách và thời gian chạy.', screen: 'Chat · Thông tin đầu vào' },
  { title: 'Chọn ưu đãi', description: 'Xem voucher trợ lý đề xuất. Bạn có thể yêu cầu chỉnh mức giảm hoặc giá trị đơn tối thiểu.', screen: 'Chat · Kế hoạch ưu đãi' },
  { title: 'Chọn nhóm khách', description: 'So sánh các tệp khách, chọn tệp đề xuất hoặc tự chọn theo tiêu chí của quán.', screen: 'Chat · Đối tượng nhận voucher' },
  { title: 'Gửi duyệt chương trình', description: 'Kiểm tra bản nháp rồi gửi duyệt. Chỉ khi người dùng bấm Duyệt, chương trình mới bắt đầu.', screen: 'Chương trình · Bản nháp chờ duyệt' },
  { title: 'Theo dõi chương trình', description: 'Sau khi duyệt, trang chi tiết mở để bạn theo dõi lượt dùng, ngân sách và đề xuất điều chỉnh.', screen: 'Chương trình · Theo dõi hiệu quả' },
]

function SampleScreen({ step }: { step: number }) {
  switch (step) {
    case 0:
      return <>
        <p className="walkthrough-caption">Bạn nhập trong Chat</p>
        <blockquote className="walkthrough-message">Tiệm bánh mì ở Quận 1, ngân sách 10 triệu, chạy 14 ngày. Tôi muốn tăng giá trị đơn hàng.</blockquote>
        <dl className="walkthrough-facts">
          <div><dt>Ngành hàng</dt><dd>Ăn uống · Bánh mì</dd></div>
          <div><dt>Khu vực</dt><dd>Quận 1, TP.HCM</dd></div>
          <div><dt>Ngân sách</dt><dd>10 triệu đồng</dd></div>
          <div><dt>Thời gian</dt><dd>14 ngày</dd></div>
        </dl>
        <p className="walkthrough-note">Bạn cũng có thể điền các thông tin này trong form đầu vào.</p>
      </>
    case 1:
      return <>
        <p className="walkthrough-caption">Trợ lý đề xuất · Bạn chọn</p>
        <div className="walkthrough-voucher"><span>Ưu đãi mẫu</span><strong>Giảm 8.000đ</strong><p>Cho đơn từ 96.000đ</p></div>
        <blockquote className="walkthrough-message">Tôi muốn ưu tiên hiệu quả chi phí. Hãy so sánh các phương án giúp tôi.</blockquote>
        <p className="walkthrough-note">Xem chi phí dự kiến và điều kiện voucher trước khi chọn đối tượng.</p>
      </>
    case 2:
      return <>
        <p className="walkthrough-caption">Ba quy mô tệp để so sánh</p>
        <dl className="walkthrough-audiences">
          <div><dt>Hẹp</dt><dd>4.700 <span>người</span></dd></div>
          <div className="selected"><dt>Đề xuất <span aria-label="Được chọn">✓</span></dt><dd>47.700 <span>người</span></dd></div>
          <div><dt>Rộng</dt><dd>128.400 <span>người</span></dd></div>
        </dl>
        <blockquote className="walkthrough-message">Chọn tệp đề xuất ở Quận 1.</blockquote>
        <p className="walkthrough-note">Quy mô tệp là số khách có thể nhận ưu đãi, không phải số lượt dùng dự kiến.</p>
      </>
    case 3:
      return <>
        <div className="walkthrough-program-head"><span>Bản nháp minh họa</span><span className="walkthrough-state">Chờ duyệt</span></div>
        <h4>Giảm 8.000đ cho đơn từ 96.000đ</h4>
        <dl className="walkthrough-facts">
          <div><dt>Mục tiêu</dt><dd>Tăng giá trị đơn hàng</dd></div>
          <div><dt>Ngân sách</dt><dd>10 triệu đồng</dd></div>
          <div><dt>Nhóm khách</dt><dd>Tệp đề xuất · Quận 1</dd></div>
          <div><dt>Thời gian</dt><dd>14 ngày</dd></div>
        </dl>
        <p className="walkthrough-note">Trong ứng dụng, chọn Gửi duyệt rồi mở bản nháp để Duyệt hoặc Từ chối. Agent không tự quyết định.</p>
      </>
    default:
      return <>
        <div className="walkthrough-program-head"><span>Tiệm bánh mì · Ngày 7/14</span><span className="walkthrough-state running">Đang chạy</span></div>
        <dl className="walkthrough-monitor-kpis">
          <div><dt>Lượt dùng voucher</dt><dd>350</dd></div>
          <div><dt>Ngân sách đã dùng</dt><dd>2,8 / 10 <span>triệu</span></dd></div>
        </dl>
        <UsageChart values={[34, 41, 48, 42, 55, 61, 69].map((value, i) => ({ label: String(i + 1), value }))} xLabel="Ngày" label="Ví dụ lượt dùng voucher trong 7 ngày" />
        <p className="walkthrough-note">Vào mục Chương trình trên thanh bên để mở lại màn theo dõi. Bạn quyết định áp dụng đề xuất, tạm dừng hoặc kết thúc.</p>
        <Link to={ROUTES.campaigns} className="walkthrough-monitor-link">Mở mục Chương trình →</Link>
      </>
  }
}

export default function LandingWalkthrough() {
  const root = useRef<HTMLDivElement>(null)
  const [timeline, setTimeline] = useState({ step: 0, elapsed: 0 })
  const { step, elapsed } = timeline
  const [playing, setPlaying] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [tabVisible, setTabVisible] = useState(() => document.visibilityState !== 'hidden')
  const finished = step === STEPS.length - 1
  const advancing = playing && visible && tabVisible && !finished

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !root.current) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.25), { threshold: 0.25 })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const onMotionChange = () => { if (preference?.matches) setPlaying(false) }
    const onVisibilityChange = () => setTabVisible(document.visibilityState !== 'hidden')
    preference?.addEventListener('change', onMotionChange)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      preference?.removeEventListener('change', onMotionChange)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  useEffect(() => {
    if (!advancing) return
    let previous = Date.now()
    const timer = window.setInterval(() => {
      const now = Date.now()
      const delta = now - previous
      previous = now
      setTimeline(current => current.elapsed + delta >= STEP_DURATION
        ? { step: Math.min(current.step + 1, STEPS.length - 1), elapsed: 0 }
        : { ...current, elapsed: current.elapsed + delta })
    }, 100)
    return () => window.clearInterval(timer)
  }, [advancing, step])

  function selectStep(next: number) {
    setPlaying(false)
    setTimeline({ step: next, elapsed: 0 })
  }

  function togglePlayback() {
    if (finished) {
      setTimeline({ step: 0, elapsed: 0 })
      setPlaying(true)
    } else setPlaying(value => !value)
  }

  return <div className="walkthrough" ref={root}>
    <ol className="walkthrough-steps" aria-label="Các bước tạo và theo dõi chương trình">
      {STEPS.map((item, i) => <li key={item.title}>
        <button type="button" aria-current={step === i ? 'step' : undefined} aria-controls="walkthrough-preview" onClick={() => selectStep(i)}>
          <span className="walkthrough-step-number" aria-hidden="true">{i + 1}</span>
          <span><strong>{item.title}</strong><span className="walkthrough-step-description">{item.description}</span></span>
        </button>
      </li>)}
    </ol>
    <div className="frame walkthrough-preview" id="walkthrough-preview" role="region" aria-label={STEPS[step].title}>
      <div className="frame-bar"><span>{STEPS[step].screen}</span><span className="badge">Ví dụ mô phỏng</span></div>
      <div className="walkthrough-playback">
        <span>{finished ? 'Đã đến màn theo dõi' : playing ? 'Tự chạy' : 'Đang tạm dừng'}</span>
        <button type="button" onClick={togglePlayback} aria-label={finished ? 'Chạy lại tự động' : playing ? 'Tạm dừng trình diễn' : 'Tiếp tục trình diễn'}>
          <span aria-hidden="true">{finished ? '↻' : playing ? 'Ⅱ' : '▷'}</span>
          {finished ? 'Chạy lại' : playing ? 'Tạm dừng' : 'Tiếp tục'}
        </button>
      </div>
      <div className="walkthrough-progress" role="progressbar" aria-label="Tiến trình bước hiện tại" aria-valuemin={0} aria-valuemax={100} aria-valuenow={finished ? 100 : Math.round(elapsed / STEP_DURATION * 100)}>
        <span style={{ width: `${finished ? 100 : elapsed / STEP_DURATION * 100}%` }} />
      </div>
      <div className="walkthrough-screen" aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
        <div className="walkthrough-content" key={step}><SampleScreen step={step} /></div>
      </div>
      <div className="walkthrough-controls">
        <button type="button" className="btn btn-ghost" disabled={step === 0} onClick={() => selectStep(step - 1)}>Quay lại</button>
        <span aria-label={`Bước ${step + 1} trên ${STEPS.length}`}>{step + 1} / {STEPS.length}</span>
        <button type="button" className="btn btn-primary" onClick={() => selectStep(finished ? 0 : step + 1)}>
          {step === STEPS.length - 1 ? 'Xem lại từ đầu' : step === 3 ? 'Xem sau khi duyệt' : 'Bước tiếp theo'}
        </button>
      </div>
    </div>
  </div>
}
