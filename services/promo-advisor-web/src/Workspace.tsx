import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import {
  NotFoundError,
  UnauthorizedError,
  createConversation,
  decideDraft,
  getCatalog,
  getConversation,
  getDataInfo,
  sendMessage,
} from './api'
import Chat, { SAMPLE_PROMPT, type ChatMessage, type ChipRow } from './Chat'
import DataViewer from './DataViewer'
import HistoryMenu from './HistoryMenu'
import Link from './Link'
import { ROUTES } from './router'
import { SET_LABEL, num, roundPool } from './format'
import PlanPanel from './PlanPanel'
import { EMPTY_STATE, type AgentEvent, type Catalog, type DataInfo, type Field, type TranscriptEntry, type PanelState, type TargetSetName } from './types'
import {
  NO_DECISIONS,
  diff,
  displayText,
  sameSnapshot,
  snapshot,
  targetRow,
  ui,
  type Decided,
  type Snapshot,
} from './workflow'

type Props = { onLogout: () => void; onSessionExpired: () => void }

const BASE_EXAMPLES = [
  SAMPLE_PROMPT,
  'Quán trà sữa 3 chi nhánh ở Cầu Giấy Hà Nội, muốn thu hút khách mới, AOV khoảng 55k, ngân sách 30 triệu trong 21 ngày',
]

function examplesFor(catalog: Catalog | null): string[] {
  const m =
    catalog?.merchants.find((x) => x.has_customers && x.industry === 'fnb_cafe_tea') ??
    catalog?.merchants.find((x) => x.has_customers)
  if (!m) return BASE_EXAMPLES
  return [...BASE_EXAMPLES, `Merchant ${m.merchant_id} (${m.merchant_name}) muốn kéo khách cũ quay lại, ngân sách 20 triệu, 21 ngày`]
}

// The conversation reopened after a reload (ids are server-side; the history list shows all of them).
const CONVERSATION_KEY = 'promo-advisor:conversation'

function lastConversation(): string | null {
  try {
    return localStorage.getItem(CONVERSATION_KEY)
  } catch {
    return null
  }
}

function rememberConversation(id: string): void {
  try {
    localStorage.setItem(CONVERSATION_KEY, id)
  } catch {
    // storage disabled: the history menu still reopens it
  }
}

const fromTranscript = (entries: TranscriptEntry[]): ChatMessage[] =>
  entries.map((e) => ({
    id: newMessageId(),
    role: e.role,
    text: e.role === 'user' ? displayText(e.text) : e.text,
    error: e.error ?? undefined,
    trace: e.trace.map((t) => ({
      id: t.id,
      name: t.name,
      input: t.input,
      done: true,
      ok: t.ok ?? false,
      summary: t.summary ?? undefined,
      error: t.error ?? undefined,
      durationMs: t.duration_ms ?? undefined,
    })),
  }))

// Chat message ids only need to be unique within the page.
let messageSeq = 0
const newMessageId = () => ++messageSeq

const industryConfirmed = (p: PanelState) =>
  (p.plan?.profile.merchant.industry as Field | undefined)?.source === 'declared'

// Panel state, the chosen target set and version snapshots change together, so the snapshot
// for "Thay đổi so với bản trước" is always taken from the same render's values.
type PlanModel = { panel: PanelState; tset: TargetSetName; versions: Snapshot[] }
type PlanAction =
  | { type: 'state'; state: PanelState }
  | { type: 'patch'; patch: Partial<PanelState> }
  | { type: 'tset'; tset: TargetSetName }
  | { type: 'reset' }

const INITIAL_MODEL: PlanModel = { panel: EMPTY_STATE, tset: 'recommended', versions: [] }

function withSnapshot(m: PlanModel): PlanModel {
  const snap = snapshot(m.panel, m.tset)
  const last = m.versions[m.versions.length - 1]
  if (!snap || (last && sameSnapshot(last, snap))) return m
  return { ...m, versions: [...m.versions, snap] }
}

function planReducer(m: PlanModel, a: PlanAction): PlanModel {
  switch (a.type) {
    case 'state':
      return withSnapshot({ ...m, panel: a.state })
    case 'patch':
      return { ...m, panel: { ...m.panel, ...a.patch } }
    case 'tset':
      return withSnapshot({ ...m, tset: a.tset })
    case 'reset':
      return INITIAL_MODEL
  }
}

function Workspace({ onLogout, onSessionExpired }: Props) {
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [model, dispatch] = useReducer(planReducer, INITIAL_MODEL)
  const { panel, tset: chosenTarget, versions } = model
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [dataInfo, setDataInfo] = useState<DataInfo | null>(null)
  const [dataOpen, setDataOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deciding, setDeciding] = useState(false)
  const [internal, setInternal] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [decided, setDecided] = useState<Decided>(NO_DECISIONS)
  const [ages, setAges] = useState<string[]>([])
  const [gender, setGender] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  // Bumped by "Phiên mới": each value is one fresh conversation.
  // Which conversation to show: a saved one by id, or a new one (id null). n forces a reload.
  const [request, setRequest] = useState<{ id: string | null; n: number }>(() => ({ id: lastConversation(), n: 0 }))

  useEffect(() => {
    let cancelled = false
    // A saved id that no longer exists (other DB, deleted) falls back to a new conversation.
    const load = request.id
      ? getConversation(request.id).catch((err: unknown) => {
          if (err instanceof NotFoundError) return createConversation()
          throw err
        })
      : createConversation()
    load
      .then((conv) => {
        if (cancelled) return
        setConversationId(conv.id)
        rememberConversation(conv.id)
        dispatch({ type: 'state', state: conv.state })
        setMessages(fromTranscript(conv.transcript ?? []))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setStartError('Không mở được phiên làm việc. Tải lại trang để thử lại.')
      })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [request, onSessionExpired])

  useEffect(() => {
    // Form choices; the app still works from chat when they fail to load.
    getCatalog()
      .then(setCatalog)
      .catch((err: unknown) => console.error('catalog', err))
    getDataInfo()
      .then(setDataInfo)
      .catch((err: unknown) => console.error('data info', err))
  }, [])


  const decide = (k: keyof Decided) => setDecided((d) => (d[k] ? d : { ...d, [k]: true }))
  const effectiveDecided: Decided = {
    ...decided,
    replay: decided.replay || panel.replay != null,
    approve: decided.approve || (panel.draft != null && panel.draft.status !== 'pending_approval'),
  }

  // Clears the page and loads another conversation (id) or a new one (null).
  function openConversation(id: string | null) {
    abortRef.current?.abort()
    setStartError(null)
    setConversationId(null)
    setMessages([])
    dispatch({ type: 'reset' })
    setDecided(NO_DECISIONS)
    setAges([])
    setGender('')
    setFormOpen(false)
    setRequest((r) => ({ id, n: r.n + 1 }))
  }

  const addLocal = (role: ChatMessage['role'], text: string) =>
    setMessages((ms) => [...ms, { id: newMessageId(), role, text, trace: [], local: true }])

  const send = useCallback(
    async (text: string) => {
      if (!conversationId || busy) return
      const userMsg: ChatMessage = { id: newMessageId(), role: 'user', text: displayText(text), trace: [] }
      const replyId = newMessageId()
      setMessages((ms) => [...ms, userMsg, { id: replyId, role: 'assistant', text: '', trace: [], pending: true }])
      setBusy(true)
      const update = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((ms) => ms.map((m) => (m.id === replyId ? fn(m) : m)))

      const onEvent = (e: AgentEvent) => {
        switch (e.type) {
          case 'text':
            update((m) => ({ ...m, text: m.text + e.text }))
            break
          case 'status':
            update((m) => ({ ...m, status: e.status }))
            break
          case 'tool_start':
            update((m) => ({ ...m, trace: [...m.trace, { id: e.id, name: e.name, input: e.input, done: false }] }))
            break
          case 'tool_end':
            update((m) => ({
              ...m,
              trace: m.trace.map((t) =>
                t.id === e.id
                  ? { ...t, done: true, ok: e.ok, summary: e.summary, error: e.error, durationMs: e.duration_ms }
                  : t,
              ),
            }))
            break
          case 'state':
            dispatch({ type: 'state', state: e.state })
            break
          case 'error':
            update((m) => ({ ...m, error: e.message }))
            break
          default:
            break
        }
      }

      const controller = new AbortController()
      abortRef.current = controller
      try {
        await sendMessage(conversationId, text, onEvent, controller.signal)
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof UnauthorizedError) {
          onSessionExpired()
          return
        }
        update((m) => ({ ...m, error: 'Mất kết nối với máy chủ. Gửi lại tin nhắn để thử lại.' }))
      } finally {
        update((m) => ({ ...m, pending: false }))
        setBusy(false)
      }
    },
    [busy, conversationId, onSessionExpired],
  )

  const decideDraftAction = useCallback(
    async (decision: 'approve' | 'reject') => {
      const draft = panel.draft
      if (!draft) return
      setDeciding(true)
      try {
        const updated = await decideDraft(draft.draft_id, decision)
        dispatch({ type: 'patch', patch: { draft: updated } })
        if (decision === 'approve') decide('approve')
        addLocal('user', `${decision === 'approve' ? 'Duyệt' : 'Từ chối'} ${draft.draft_id}`)
        addLocal(
          'assistant',
          decision === 'approve'
            ? 'Draft đã được bạn duyệt (sandbox, không gọi API voucher production).'
            : 'Đã ghi nhận từ chối. Bạn muốn chỉnh gì?',
        )
      } catch (err) {
        if (err instanceof UnauthorizedError) onSessionExpired()
        else window.alert('Không cập nhật được bản nháp. Thử lại.')
      } finally {
        setDeciding(false)
      }
    },
    [onSessionExpired, panel.draft],
  )

  function confirmIndustry(label: string, code: string) {
    decide('industry')
    void send(code === 'overall' ? ui.overallIndustry() : ui.confirmIndustry(label, code))
  }

  function chooseTarget(k: TargetSetName) {
    dispatch({ type: 'tset', tset: k })
    decide('tset')
  }

  // The "Bạn quyết" row under the latest agent reply depends on where the flow is.
  const chips = ((): ChipRow | null => {
    const last = [...messages].reverse().find((m) => m.role === 'assistant')
    if (!last || last.pending) return null
    const r = panel.industry_resolution
    if (r?.status === 'suggested' && !industryConfirmed(panel)) {
      return {
        label: 'Bạn quyết',
        items: [
          ...r.candidates.map((c, i) => ({
            label: `${c.label}${i === 0 ? ' (gợi ý)' : ''}`,
            onClick: () => confirmIndustry(c.label, c.industry),
          })),
          {
            label: 'Không ngành nào hợp → benchmark tổng',
            onClick: () => confirmIndustry('Tổng mọi ngành', 'overall'),
          },
        ],
      }
    }
    if (!panel.plan) return null
    const replayTurn = last.trace.some((t) => t.name === 'fetch_campaign_performance' && t.ok)
    const replay = panel.replay
    if (replayTurn && replay) {
      const narrow = targetRow(panel, 'P', 'narrow')
      const primaryRedeems = panel.plan.primary.expected_redeems
      const items = [
        ...(chosenTarget !== 'narrow' && narrow
          ? [
              {
                label: 'Thu hẹp tệp → Hẹp',
                onClick: () => {
                  decide('replay')
                  chooseTarget('narrow')
                  addLocal('user', 'Áp dụng: thu hẹp tệp sang Hẹp')
                  addLocal(
                    'assistant',
                    `Đã chuyển sang tệp **Hẹp**: ~${roundPool(narrow.pool)} người, hấp thụ ~${num(narrow.capacity)} lượt.` +
                      (narrow.capacity < primaryRedeems
                        ? ' Tệp hấp thụ ít hơn số lượt voucher chính dự kiến → ngân sách có thể không tiêu hết.'
                        : '') +
                      ' Bản nháp sẽ dùng tệp này khi bạn chốt plan.',
                  )
                },
              },
            ]
          : []),
        ...((panel.plan.plan_version_inputs.min_spend_factor ?? 1) === 1
          ? [
              {
                label: 'Hạ min spend (min_spend_factor 0,85)',
                onClick: () => {
                  decide('replay')
                  void send(ui.lowerMinSpend())
                },
              },
            ]
          : []),
        {
          label: 'Giữ nguyên',
          onClick: () => {
            decide('replay')
            addLocal('user', 'Giữ nguyên plan')
            addLocal('assistant', 'OK, giữ plan hiện tại.')
          },
        },
        ...(replay.through_day < replay.duration_days
          ? [{ label: 'Xem tiếp hết kỳ', onClick: () => void send(ui.replay(replay.duration_days)) }]
          : []),
      ]
      return { label: 'Bạn quyết', items }
    }
    const pref = panel.plan.plan_version_inputs.preference
    const budget = panel.plan.plan_version_inputs.budget_vnd
    return {
      label: 'Bạn quyết',
      items: [
        ...(
          [
            ['balanced', 'Cân bằng'],
            ['roi', 'Ưu tiên ROI'],
            ['growth', 'Ưu tiên tăng trưởng'],
          ] as const
        )
          .filter(([k]) => k !== pref)
          .map(([k, label]) => ({
            label,
            onClick: () => {
              decide('pref')
              void send(ui.preference(k))
            },
          })),
        {
          label: 'Ngân sách -30%?',
          onClick: () => {
            decide('pref')
            void send(ui.budgetWhatIf(Math.round((budget * 0.7) / 100_000) * 100_000))
          },
        },
        { label: 'So sánh phương án', onClick: () => void send(ui.compare()) },
        {
          label: 'Chạy thử 7 ngày (replay)',
          onClick: () => {
            decide('replay')
            void send(ui.replay(7))
          },
        },
        { label: `Chốt plan → tạo draft (tệp ${SET_LABEL[chosenTarget]})`, onClick: () => void send(ui.finalize(chosenTarget)) },
      ],
    }
  })()

  const prev = versions[versions.length - 2]
  const cur = versions[versions.length - 1]
  const changes = prev && cur ? diff(prev, cur) : null

  return (
    <div className={`workspace ${internal ? 'internal' : ''}`}>
      <header className="topbar">
        <Link to={ROUTES.home} className="brand-link" aria-label="Promo Advisor, trang chủ">
          <span className="logo" aria-hidden="true">
            P
          </span>
          <span className="brand">
            <strong>Merchant Promotion Advisor Agent</strong>
            <span className="muted-inline">Agent đề xuất, người quyết định: voucher và tệp khách</span>
          </span>
        </Link>
        <span className="badge strong">Dữ liệu mô phỏng</span>
        <span className="topbar-spacer" />
        <div className="seg" role="group" aria-label="Chế độ xem">
          <button type="button" aria-pressed={!internal} className={!internal ? 'on' : ''} onClick={() => setInternal(false)}>
            Operator view
          </button>
          <button type="button" aria-pressed={internal} className={internal ? 'on' : ''} onClick={() => setInternal(true)}>
            Internal view
          </button>
        </div>
        <HistoryMenu
          currentId={conversationId}
          disabled={busy}
          onOpen={(id) => openConversation(id)}
          onDeleted={(id) => {
            if (id === conversationId) openConversation(null)
          }}
          onSessionExpired={onSessionExpired}
        />
        <button type="button" className="secondary small" onClick={() => openConversation(null)}>
          Phiên mới
        </button>
        <button type="button" className="secondary small" onClick={onLogout}>
          Đăng xuất
        </button>
      </header>
      {startError && (
        <p className="error banner" role="alert">
          {startError}
        </p>
      )}
      <main className="split">
        <Chat
          messages={messages}
          busy={busy}
          ready={conversationId !== null}
          internal={internal}
          examples={examplesFor(catalog)}
          chips={chips}
          onSend={(t) => void send(t)}
        />
        <PlanPanel
          state={panel}
          catalog={catalog}
          dataInfo={dataInfo}
          onOpenData={() => setDataOpen(true)}
          busy={busy || !conversationId}
          decided={effectiveDecided}
          changes={changes}
          chosenTarget={chosenTarget}
          onChooseTarget={chooseTarget}
          ages={ages}
          gender={gender}
          onFilter={(a, g) => {
            setAges(a)
            setGender(g)
            void send(ui.filterTarget(a, g))
          }}
          formOpen={formOpen}
          onToggleForm={() => setFormOpen((o) => !o)}
          onSubmitForm={(input, location) => {
            decide('info')
            if ((input as { industry_confirmed?: boolean }).industry_confirmed) decide('industry')
            setFormOpen(false)
            void send(ui.form(input, location, panel.target != null))
          }}
          onSend={(t) => void send(t)}
          onConfirmIndustry={confirmIndustry}
          onDecide={(d) => void decideDraftAction(d)}
          deciding={deciding}
        />
      </main>
      {dataOpen && dataInfo && <DataViewer info={dataInfo} onClose={() => setDataOpen(false)} />}
    </div>
  )
}

export default Workspace
