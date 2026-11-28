// "Cấu hình" page (/config, internal): edit the agent's rules. Defaults come from the kit's
// knowledge/*.yaml; saved changes are stored by the API (the kit files are never written) and apply
// from the next run of a tool. Only numbers and on/off switches are editable; locked fields stay read-only.
import { useEffect, useRef, useState } from 'react'
import {
  UnauthorizedError,
  ValidationError,
  getCatalog,
  getDataInfo,
  getKnowledgeConfig,
  importDataTable,
  resetDataTable,
  updateKnowledgeConfig,
} from './api'
import DataViewer from './DataViewer'
import { OBJECTIVE_LABEL, num } from './format'
import Link from './Link'
import { ROUTES } from './router'
import type { ConfigField, DataInfo, DataTableInfo, KnowledgeConfig, UiConfig } from './types'

type Props = { onLogout: () => void; onSessionExpired: () => void }

// Edits in progress, by field path: text for numbers (so "0." can be typed), boolean for switches.
type Draft = Record<string, string | boolean>

const FILE_LABEL: Record<string, string> = {
  'common.yaml': 'Guardrail chung',
  'design.yaml': 'Thiết kế voucher & ngân sách',
  'target.yaml': 'Đối tượng khách hàng',
  'monitor.yaml': 'Theo dõi chương trình',
  'flow.yaml': 'Luồng làm việc',
}

const fmt = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Bật' : 'Tắt') : v == null ? '—' : String(v))

function groupLabel(file: string, data: KnowledgeConfig): string {
  const m = file.match(/^objectives\/(.+)\.yaml$/)
  if (m) return OBJECTIVE_LABEL[m[1]] ?? data.objectives[m[1]]?.label ?? m[1]
  return FILE_LABEL[file] ?? file
}

function parsed(f: ConfigField, d: string | boolean | undefined): number | boolean | null | undefined {
  if (d === undefined) return undefined
  if (f.kind === 'bool') return d as boolean
  const t = String(d).trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

const isBad = (v: number | boolean | null | undefined) => v === null || (typeof v === 'number' && (Number.isNaN(v) || v < 0))

function FieldRow({ f, draft, setDraft, busy }: { f: ConfigField; draft: Draft; setDraft: (fn: (d: Draft) => Draft) => void; busy: boolean }) {
  const id = `f-${f.path.replace(/[^\w]/g, '-')}`
  const edited = draft[f.path] !== undefined
  const shown = edited ? draft[f.path] : f.value
  const invalid = edited && f.kind === 'number' && isBad(parsed(f, draft[f.path]))
  return (
    <div className={`cfg-row ${edited ? 'edited' : ''} ${f.changed ? 'changed' : ''}`}>
      <label htmlFor={id} className="cfg-key">
        <code>{f.key}</code>
        {f.help && <span className="cfg-help">{f.help}</span>}
      </label>
      <div className="cfg-input">
        {f.kind === 'bool' ? (
          <label className="switch">
            <input
              id={id}
              type="checkbox"
              role="switch"
              checked={shown as boolean}
              disabled={busy || f.locked}
              onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.checked }))}
            />
            <span>{(shown as boolean) ? 'Bật' : 'Tắt'}</span>
          </label>
        ) : (
          <input
            id={id}
            type="text"
            inputMode="decimal"
            value={String(shown)}
            disabled={busy || f.locked}
            aria-invalid={invalid || undefined}
            onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.value }))}
          />
        )}
        {f.locked && <span className="cfg-note">🔒 Khoá</span>}
        {invalid && <span className="cfg-error">Cần một số ≥ 0</span>}
        {!f.locked && f.changed && !edited && (
          <span className="cfg-note">
            Mặc định {fmt(f.default)}{' '}
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => setDraft((d) => ({ ...d, [f.path]: f.kind === 'bool' ? (f.default as boolean) : String(f.default) }))}
            >
              Đặt lại
            </button>
          </span>
        )}
        {edited && (
          <button
            type="button"
            className="link cfg-undo"
            disabled={busy}
            onClick={() => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== f.path)))}
          >
            Huỷ
          </button>
        )}
      </div>
    </div>
  )
}

const API_BASE = '/api/v1'

// "⋯" menu of one data table: view, download, import, and reset when it was imported.
function RowMenu({ t, busy, onView, onImport, onReset }: { t: DataTableInfo; busy: boolean; onView: () => void; onImport: () => void; onReset: () => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const act = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  return (
    <div className="row-menu" ref={rootRef}>
      <button
        type="button"
        className="secondary small icon-only"
        aria-label={`Thao tác bảng ${t.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        {busy ? '…' : '⋯'}
      </button>
      {open && (
        <div className="row-menu-pop" role="menu" aria-label={`Bảng ${t.name}`}>
          <button type="button" role="menuitem" onClick={act(onView)}>
            Xem
          </button>
          <a role="menuitem" href={`${API_BASE}/data/${encodeURIComponent(t.name)}/csv`} download={`${t.name}.csv`} onClick={() => setOpen(false)}>
            Tải CSV
          </a>
          <button type="button" role="menuitem" onClick={act(onImport)}>
            Import CSV
          </button>
          {t.source === 'import' && (
            <button type="button" role="menuitem" onClick={act(onReset)}>
              Khôi phục từ kit
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function DataTab({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [info, setInfo] = useState<DataInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const target = useRef<DataTableInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    getDataInfo()
      .then((d) => !cancelled && setInfo(d))
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError('Không tải được danh sách bảng.')
      })
    return () => {
      cancelled = true
    }
  }, [onSessionExpired])

  async function run(name: string, fn: () => Promise<DataInfo>, done: string) {
    setBusy(name)
    setNotice(null)
    setError(null)
    try {
      setInfo(await fn())
      setNotice(done)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError(err instanceof ValidationError ? err.message : 'Không thực hiện được. Thử lại.')
    } finally {
      setBusy(null)
    }
  }

  function pick(t: DataTableInfo) {
    target.current = t
    fileRef.current?.click()
  }

  async function onFile(file: File | undefined) {
    const t = target.current
    if (fileRef.current) fileRef.current.value = ''
    if (!file || !t) return
    if (!window.confirm(`Thay toàn bộ ${num(t.rows)} dòng của bảng ${t.name} bằng file ${file.name}?`)) return
    const text = await file.text()
    await run(t.name, () => importDataTable(t.name, text), `Đã import ${file.name} vào ${t.name}.`)
  }

  function reset(t: DataTableInfo) {
    if (!window.confirm(`Đưa bảng ${t.name} về dữ liệu gốc của kit?`)) return
    void run(t.name, () => resetDataTable(t.name), `Đã khôi phục ${t.name} từ kit.`)
  }

  if (!info) return error ? <p className="error">{error}</p> : <p className="muted">Đang tải…</p>
  return (
    <>
      {notice && (
        <p className="note ok" role="status">
          ✓ {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      <ul className="data-rows" aria-label="Bảng dữ liệu">
        {info.tables.map((t) => (
          <li key={t.name} className="data-row">
            <div className="data-name">
              <code>{t.name}</code>
              <span className="muted-inline">
                {num(t.rows)} dòng · {t.source === 'import' ? 'Import' : 'Kit'}
                {t.loaded_at ? ` · ${new Date(t.loaded_at).toLocaleDateString('vi-VN')}` : ''}
              </span>
            </div>
            <div className="used-by" aria-label="Dùng bởi">
              {(t.used_by ?? []).map((u) => (
                <span key={u} className="pill">
                  {u}
                </span>
              ))}
            </div>
            <RowMenu t={t} busy={busy === t.name} onView={() => setViewing(t.name)} onImport={() => pick(t)} onReset={() => reset(t)} />
          </li>
        ))}
      </ul>
      <p className="muted-inline">Import thay toàn bộ bảng; file phải có đúng các cột của bảng. Tool dùng dữ liệu mới từ lần chạy tiếp theo.</p>
      {viewing && <DataViewer info={info} initial={viewing} onClose={() => setViewing(null)} />}
    </>
  )
}

export default function ConfigPage({ onLogout, onSessionExpired }: Props) {
  const [cfg, setCfg] = useState<UiConfig | null>(null)
  const [tab, setTab] = useState(0)
  const [data, setData] = useState<KnowledgeConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [busy, setBusy] = useState(false)
  const c = cfg?.copy.config_screen

  useEffect(() => {
    let cancelled = false
    Promise.all([getKnowledgeConfig(), getCatalog()])
      .then(([d, cat]) => {
        if (cancelled) return
        setData(d)
        setCfg(cat.ui ?? null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError('Không tải được cấu hình.')
      })
    return () => {
      cancelled = true
    }
  }, [onSessionExpired])

  // The kit's tabs, plus "Dữ liệu" (the data tables the tools read) before the history.
  const tabs = c ? [...c.tabs.slice(0, -1), 'Dữ liệu', c.tabs[c.tabs.length - 1]] : []
  const dataTab = tabs.length - 2
  const historyTab = tabs.length - 1
  const fields = data && tab < data.tabs.length ? data.tabs[tab].fields : []
  const byPath: Record<string, ConfigField> = Object.fromEntries((data?.tabs ?? []).flatMap((t) => t.fields).map((f) => [f.path, f]))
  // Only real changes are sent: an edit back to the current value is not one.
  const pending = Object.entries(draft)
    .filter(([path]) => byPath[path])
    .map(([path, d]) => ({ path, value: parsed(byPath[path], d) }))
    .filter((x) => x.value !== undefined && x.value !== byPath[x.path].value)
  const invalid = pending.some((x) => isBad(x.value))

  async function save(changes: { path: string; value: number | boolean | null }[], done: string) {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const d = await updateKnowledgeConfig(changes)
      setData(d)
      setDraft({})
      setNotice(d.changed?.length ? `${done} ${d.changed.length} mục. Áp dụng từ lần chạy tiếp theo của trợ lý.` : 'Không có gì thay đổi.')
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError(err instanceof ValidationError ? err.message : 'Không lưu được. Thử lại.')
    } finally {
      setBusy(false)
    }
  }

  function resetTab() {
    const changed = fields.filter((f) => f.changed && !f.locked)
    if (changed.length === 0 || !window.confirm(`Đưa ${changed.length} mục của tab này về mặc định của kit?`)) return
    void save(
      changed.map((f) => ({ path: f.path, value: null })),
      'Đã khôi phục mặc định',
    )
  }

  const groups: [string, ConfigField[]][] = []
  for (const f of fields) {
    const g = groups.find(([file]) => file === f.file)
    if (g) g[1].push(f)
    else groups.push([f.file, [f]])
  }

  return (
    <div className="config-page">
      <header className="topbar">
        <Link to={ROUTES.chat} className="back-link">
          ← Về trang làm việc
        </Link>
        <span className="topbar-spacer" />
        <button type="button" className="secondary small" onClick={onLogout}>
          Đăng xuất
        </button>
      </header>
      <main className="config-main">
        <header className="config-head">
          <h1>Cấu hình</h1>
        </header>
        {!data || !c ? (
          error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : (
            <p className="muted">Đang tải…</p>
          )
        ) : (
          <div className="config-layout">
            <nav className="config-tabs" role="tablist" aria-label="Nhóm cấu hình" aria-orientation="vertical">
              {tabs.map((t, i) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === i}
                  className={tab === i ? 'on' : ''}
                  onClick={() => {
                    setTab(i)
                    setNotice(null)
                    setError(null)
                  }}
                >
                  {t}
                  {i < data.tabs.length && data.tabs[i].fields.some((f) => f.changed) && <span className="dot" aria-hidden="true" />}
                </button>
              ))}
            </nav>
            <section className="card config-pane" role="tabpanel" aria-label={tabs[tab]}>
              <h2>{tabs[tab]}</h2>
              {notice && (
                <p className="note ok" role="status">
                  ✓ {notice}
                </p>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              {tab === dataTab ? (
                <DataTab onSessionExpired={onSessionExpired} />
              ) : tab === historyTab ? (
                data.history.length === 0 ? (
                  <p className="muted">Chưa có thay đổi nào: đang dùng nguyên mặc định của kit.</p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Lúc</th>
                          <th>Mục</th>
                          <th>Trước</th>
                          <th>Sau</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.history.map((h, i) => (
                          <tr key={i}>
                            <td>{new Date(h.at).toLocaleString('vi-VN')}</td>
                            <td>
                              <code>{h.path}</code>
                            </td>
                            <td>{fmt(h.before)}</td>
                            <td>
                              {fmt(h.after)}
                              {h.reset && <span className="muted-inline"> (mặc định)</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <>
                  {groups.map(([file, rows]) => (
                    <details key={file} className="cfg-group" open={groups.length <= 2 || rows.some((f) => f.changed)}>
                      <summary>
                        {groupLabel(file, data)} <code>{file}</code>
                        {rows.some((f) => f.changed) && <span className="tag ag">đã chỉnh</span>}
                      </summary>
                      {rows.map((f) => (
                        <FieldRow key={f.path} f={f} draft={draft} setDraft={setDraft} busy={busy} />
                      ))}
                    </details>
                  ))}
                  <div className="row-actions cfg-actions">
                    <button type="button" className="primary" disabled={busy || pending.length === 0 || invalid} onClick={() => void save(pending as { path: string; value: number | boolean }[], 'Đã lưu')}>
                      {busy ? 'Đang lưu…' : `Lưu thay đổi${pending.length ? ` (${pending.length})` : ''}`}
                    </button>
                    <button type="button" className="secondary" disabled={busy || Object.keys(draft).length === 0} onClick={() => setDraft({})}>
                      Huỷ
                    </button>
                    <span className="topbar-spacer" />
                    <button type="button" className="secondary" disabled={busy || !fields.some((f) => f.changed && !f.locked)} onClick={resetTab}>
                      {c.reset}
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  )
}
