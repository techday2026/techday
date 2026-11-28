import Link from './Link'
import { ROUTES } from './router'

type Props = { authenticated: boolean }

// Figures from one real run of the bánh mì test case on the kit's mock data (ưu tiên ROI).
const TRACE = [
  { tool: 'Hiểu cửa hàng', text: 'So sánh với các quán ăn cùng ngành' },
  { tool: 'Đề xuất ưu đãi', text: 'Giảm 8.000đ cho đơn từ 96.000đ' },
  { tool: 'Chọn khách phù hợp', text: 'Quận 1 · khoảng 47.700 người' },
]

function Nav({ authenticated }: Props) {
  return (
    <header className="l-nav">
      <div className="l-wrap l-nav-row">
        <Link to={ROUTES.home} className="wordmark" aria-label="Promo Advisor, trang chủ">
          <span className="wordmark-mark" aria-hidden="true">
            P
          </span>
          Promo Advisor
        </Link>
        {authenticated ? (
          <Link to={ROUTES.chat} className="btn btn-primary">
            Vào chat
          </Link>
        ) : (
          <Link to={ROUTES.login} className="btn btn-ghost">
            Đăng nhập
          </Link>
        )}
      </div>
    </header>
  )
}

function TraceCard() {
  return (
    <div className="frame trace-card" aria-hidden="true">
      <div className="frame-bar">
        <span>Kế hoạch đề xuất</span>
        <span className="badge strong">Dữ liệu mô phỏng</span>
      </div>
      <ol className="trace-lines">
        {TRACE.map((t, i) => (
          <li key={t.tool} style={{ animationDelay: `${600 + i * 450}ms` }}>
            <span className="tick">✓</span>
            <div>
              <code>{t.tool}</code>
              <span>{t.text}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="frame-chips">
        <span className="qr-label">Bạn quyết</span>
        <span className="chip-mock">Ưu tiên ROI</span>
        <span className="chip-mock">Chạy thử 7 ngày</span>
        <span className="chip-mock">Gửi duyệt</span>
      </div>
    </div>
  )
}

function AppFrame() {
  return (
    <div className="frame app-frame" aria-hidden="true">
      <div className="frame-bar">
        <span>Kế hoạch tăng giá trị đơn hàng</span>
        <span className="badge strong">Dữ liệu mô phỏng</span>
      </div>
      <div className="app-body">
        <div className="app-chat">
          <div className="m user">
            Tiệm bánh mì Quận 1, ngân sách 10 triệu, chạy 14 ngày. Tôi muốn tăng giá trị đơn hàng.
          </div>
          <div className="m agent">
            Đề xuất giảm 8.000đ cho đơn từ 96.000đ. Bạn có thể chỉnh ưu đãi và khách nhận trước khi duyệt.
          </div>
          <div className="m user">Ưu tiên ROI</div>
        </div>
        <div className="app-plan">
          <div className="vouchers">
            <div className="v primary">
              <span className="ticket">-8k</span>
              <div>
                <b>Voucher chính · 70%</b>
                <span>đơn từ 96.000đ</span>
              </div>
              <span className="score">85</span>
            </div>
            <div className="v">
              <span className="ticket sec">-13k</span>
              <div>
                <b>Voucher phụ · 30%</b>
                <span>đơn từ 96.000đ</span>
              </div>
              <span className="score">83</span>
            </div>
          </div>
          <div className="sets-mock">
            <div>
              <small>Hẹp</small>
              <b>4.700</b>
            </div>
            <div className="on">
              <small>Đề xuất</small>
              <b>47.700</b>
            </div>
            <div>
              <small>Rộng</small>
              <b>128.400</b>
            </div>
          </div>
          <div className="totals">
            <div>
              <small>Lượt dùng</small>
              <b>1.016</b>
            </div>
            <div>
              <small>Chi phí dự kiến</small>
              <b>9,2 tr / 10 tr</b>
            </div>
            <div>
              <small>Bản nháp</small>
              <b className="pending">Chờ bạn duyệt</b>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Landing({ authenticated }: Props) {
  const start = authenticated ? ROUTES.chat : ROUTES.login
  const startLabel = 'Bắt đầu lập kế hoạch'
  return (
    <div className="landing">
      <Nav authenticated={authenticated} />
      <main>
        <section className="l-section l-hero" data-enter>
          <div className="l-wrap l-hero-grid">
            <div className="l-hero-copy">
              <h1>Trợ lý thiết kế voucher cho cửa hàng</h1>
              <p className="lead">
                Từ mục tiêu và ngân sách, nhận đề xuất ưu đãi và khách phù hợp. Bạn xem, chỉnh và duyệt.
              </p>
              <div className="actions">
                <Link to={start} className="btn btn-primary btn-lg">
                  {startLabel}
                </Link>
                <a href="#phien-mau" className="btn btn-ghost btn-lg">
                  Xem phiên mẫu
                </a>
              </div>
            </div>
            <TraceCard />
          </div>
        </section>

        <section className="l-section" id="phien-mau" aria-labelledby="phien-mau-h">
          <div className="l-wrap">
            <h2 id="phien-mau-h">Một kế hoạch mẫu</h2>
            <AppFrame />
          </div>
        </section>

      </main>
      <footer className="l-section l-close">
        <div className="l-wrap">
          <h2>Sẵn sàng cho chương trình tiếp theo?</h2>
          <Link to={start} className="btn btn-primary btn-lg">
            {startLabel}
          </Link>
          <p className="legal">© 2026 Promo Advisor · Dữ liệu mô phỏng, dùng cho demo nội bộ.</p>
        </div>
      </footer>
    </div>
  )
}

export default Landing
