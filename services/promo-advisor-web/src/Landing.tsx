import Link from './Link'
import { ROUTES } from './router'

type Props = { authenticated: boolean }

// Figures from one real run of the bánh mì test case on the kit's mock data (ưu tiên ROI).
const TRACE = [
  { tool: 'get_industry_benchmark', text: 'F&B – Nhà hàng / Quán ăn · 39 campaign so sánh · RR 8,1%' },
  { tool: 'design_plan', text: 'plan v1 · giảm 8.000đ cho đơn từ 96.000đ · 804 lượt · 6,4 tr' },
  { tool: 'suggest_target', text: 'Quận 1 · tệp Đề xuất ~47.700 người' },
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
        <span>Agent đã gọi 3 tool</span>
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
        <span className="chip-mock">Chốt plan → tạo draft</span>
      </div>
    </div>
  )
}

function AppFrame() {
  return (
    <div className="frame app-frame" aria-hidden="true">
      <div className="frame-bar">
        <span>Promo Advisor · Plan v1 · Tăng giá trị đơn hàng</span>
        <span className="badge strong">Dữ liệu mô phỏng</span>
      </div>
      <div className="app-body">
        <div className="app-chat">
          <div className="m user">
            Tiệm bánh mì ở Q1, 1 cửa hàng, muốn tăng giá trị đơn bằng combo bánh mì + nước, ngân sách 10 triệu,
            chạy 14 ngày
          </div>
          <div className="m agent">
            <small>Agent đã gọi 3 tool</small>
            Với ưu tiên ROI, voucher chính giảm 8.000đ cho đơn từ 96.000đ: khoảng 804 lượt, chi 6,4 triệu trên phần 7
            triệu. AOV đang là mặc định ngành (80.000đ), bạn cho mình AOV thật để chỉnh min spend.
          </div>
          <div className="m user">Ưu tiên ROI</div>
        </div>
        <div className="app-plan">
          <div className="vouchers">
            <div className="v primary">
              <span className="ticket">-8k</span>
              <div>
                <b>Voucher chính · 70%</b>
                <span>đơn từ 96.000đ · stock 9.485 · RR 8,5%</span>
              </div>
              <span className="score">85</span>
            </div>
            <div className="v">
              <span className="ticket sec">-13k</span>
              <div>
                <b>Voucher phụ · 30%</b>
                <span>đơn từ 96.000đ · stock 2.191 · RR 9,7%</span>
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
  const startLabel = authenticated ? 'Mở phiên lập plan' : 'Đăng nhập để lập plan'
  return (
    <div className="landing">
      <Nav authenticated={authenticated} />
      <main>
        <section className="l-section l-hero" data-enter>
          <div className="l-wrap l-hero-grid">
            <div className="l-hero-copy">
              <h1>Trợ lý thiết kế voucher cho đội Merchant Success</h1>
              <p className="lead">
                Bạn mô tả merchant, mục tiêu và ngân sách. Agent gọi script của team DA để ra voucher và tệp khách; bạn
                chọn phương án, chốt plan và tự duyệt bản nháp.
              </p>
              <p className="fact">Benchmark trên 3.000 campaign mô phỏng của 400 merchant, 5 ngành.</p>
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
            <h2 id="phien-mau-h">Một phiên lập plan cho tiệm bánh mì Quận 1</h2>
            <p className="section-lead">
              Chat bên trái, plan bên phải. Mỗi lần bạn đổi ưu tiên hay ngân sách, agent chạy lại tool và plan cập nhật
              theo số mới.
            </p>
            <AppFrame />
          </div>
        </section>

        <section className="l-section" aria-labelledby="vai-tro-h">
          <div className="l-wrap">
            <h2 id="vai-tro-h">Agent tính số, bạn ra quyết định</h2>
            <div className="roles-split">
              <div>
                <h3>Agent làm</h3>
                <ul className="rows">
                  <li>
                    <code>get_industry_benchmark</code>
                    <span>Đoán ngành từ câu chat, lấy nhóm campaign so sánh và tỷ lệ dùng voucher của nhóm đó.</span>
                  </li>
                  <li>
                    <code>design_plan</code>
                    <span>Thiết kế voucher chính 70% và phụ 30%, chấm điểm các phương án, ghi rõ trường nào đang dùng mặc định ngành.</span>
                  </li>
                  <li>
                    <code>suggest_target</code>
                    <span>Tính tệp Hẹp, Đề xuất và Rộng theo quận, kèm số lượt mỗi tệp hấp thụ được.</span>
                  </li>
                  <li>
                    <code>fetch_campaign_performance</code>
                    <span>Chạy lại 7 ngày đầu của một campaign mô phỏng để so thực tế với dự báo.</span>
                  </li>
                  <li>
                    <code>create_campaign_draft</code>
                    <span>Soạn bản nháp ở trạng thái chờ duyệt.</span>
                  </li>
                </ul>
              </div>
              <div>
                <h3>Bạn quyết</h3>
                <ul className="rows human">
                  <li>Xác nhận ngành khi agent chỉ đoán được ngành gần nhất.</li>
                  <li>Bổ sung AOV, biên lợi nhuận, khu vực qua form hoặc câu chat.</li>
                  <li>Chọn ưu tiên ROI hay tăng trưởng, thử ngân sách thấp hơn 30%.</li>
                  <li>Chọn tệp khách cho voucher chính.</li>
                  <li>Xem replay rồi áp dụng hay bỏ đề xuất chỉnh.</li>
                  <li>Duyệt hoặc từ chối bản nháp. Agent không có quyền gọi API duyệt.</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="l-section" aria-labelledby="du-lieu-h">
          <div className="l-wrap">
            <h2 id="du-lieu-h">Số liệu lấy từ đâu</h2>
            <dl className="sources">
              <div>
                <dt>Benchmark và merchant</dt>
                <dd>Bộ CSV mô phỏng của team DA: 400 merchant, 3.000 campaign. Xem được từng bảng trong app.</dd>
              </div>
              <div>
                <dt>Tệp khách</dt>
                <dd>
                  Aggregate thật theo quận, snapshot 25/11/2026, 66 quận ở 4 tỉnh. Số người làm tròn tới trăm, không
                  xuất danh sách user.
                </dd>
              </div>
              <div>
                <dt>Replay</dt>
                <dd>Campaign mô phỏng REPLAY_BM_01, cùng ngành và mục tiêu với tiệm bánh mì.</dd>
              </div>
              <div>
                <dt>LLM</dt>
                <dd>Hiểu câu chat và giải thích kết quả. Mọi con số trong plan đến từ tool.</dd>
              </div>
              <div>
                <dt>Bản nháp</dt>
                <dd>Lưu trong DB sandbox của app. Không gọi API voucher production.</dd>
              </div>
            </dl>
          </div>
        </section>
      </main>
      <footer className="l-section l-close">
        <div className="l-wrap">
          <h2>Lập plan voucher cho merchant tiếp theo</h2>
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
