import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react'
import {
  NotFoundError,
  UnauthorizedError,
  createConversation,
  editDraft,
  decideDraft,
  getCatalog,
  getConversation,
  getDataInfo,
  getDraft,
  sendMessage,
} from './api'
import CampaignList from './CampaignList'
import './campaign.css'
import CampaignScreen from './CampaignScreen'
import DraftDetail from './DraftDetail'
import ProgramCard from './ProgramCard'
import Chat, { SAMPLE_PROMPT, type ChatMessage, type ChipRow } from './Chat'
import { fill, industryNoun } from './copy'
import DataViewer from './DataViewer'
import HistoryMenu from './HistoryMenu'
import { SET_LABEL, num, roundPool } from './format'
import PlanPanel from './PlanPanel'
import Sidebar, { type Screen } from './Sidebar'
import { ROUTES, campaignIdFromPath, campaignPath, isCampaignPath, navigate, usePath } from './router'
import Splitter from './Splitter'
import { readChatWidth, saveChatWidth } from './chatWidth'
import {
  EMPTY_STATE,
  type AgentEvent,
  type CampaignView,
  type Catalog,
  type DataInfo,
  type Field,
  type TranscriptEntry,
  type PanelState,
  type TargetSetName,
} from './types'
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
  const path = usePath()
  const routeDraftId = campaignIdFromPath(path)
  const resolvedRoute = useRef<{ draftId: string; cid: string } | null>(null)
  const [resolvedDraftId, setResolvedDraftId] = useState<string | null>(null)
  const [routeFailure, setRouteFailure] = useState<{ id: string; message: string } | null>(null)
  const routeError = routeFailure?.id === routeDraftId ? routeFailure.message : null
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
  const screen: Screen = isCampaignPath(path) ? 'campaign' : 'plan'
  const setScreen = (value: Screen) => navigate(value === 'campaign' ? ROUTES.campaigns : ROUTES.chat)
  const [chatWidth, setChatWidth] = useState(readChatWidth)
  // Chương trình: the list of all campaigns, or one campaign's dashboard (this conversation's).
  // which campaign of the open conversation the dashboard shows (null = its current one)
  const [campaignDraft, setCampaignDraft] = useState<string | null>(null)
  // a draft opened from the list (its own detail view, any conversation)
  const [draftView, setDraftView] = useState<string | null>(null)

  // "Chỉnh kế hoạch (phiên mới)": a new conversation with the program's plan, then a first message
  // that tells the agent which program it edits. The message goes once that conversation is open.
  const pendingSend = useRef<{ cid: string; text: string } | null>(null)
  const [editError, setEditError] = useState<string | null>(null)

  async function editProgram(draftId: string, about: string) {
    setEditError(null)
    try {
      const conv = await editDraft(draftId)
      pendingSend.current = { cid: conv.id, text: ui.editProgram(draftId, about) }
      setDraftView(null)
      openConversation(conv.id)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setEditError(err instanceof Error ? err.message : 'Không tạo được phiên chỉnh kế hoạch.')
    }
  }

  // The dashboard of one campaign, whichever conversation it belongs to.
  function openCampaignOf(cid: string, draftId: string) {
    if (cid !== conversationId) openConversation(cid, true)
    setScreen('campaign')
    setDraftView(null)
    setCampaignDraft(draftId)
    navigate(campaignPath(draftId))
  }

  const [formOpen, setFormOpen] = useState(false)
  const [decided, setDecided] = useState<Decided>(NO_DECISIONS)
  const [ages, setAges] = useState<string[]>([])
  const [gender, setGender] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  // Bumped by "Phiên mới": each value is one fresh conversation.
  // Which conversation to show: a saved one by id, or a new one (id null). n forces a reload.
  const [request, setRequest] = useState<{ id: string | null; n: number }>(() => ({ id: lastConversation(), n: 0 }))

  useEffect(() => {
    if (!routeDraftId) return
    let cancelled = false
    getDraft(routeDraftId).then(draft => {
      if (cancelled) return
      setRouteFailure(null)
      resolvedRoute.current = { draftId: routeDraftId, cid: draft.conversation_id }
      setCampaignDraft(routeDraftId)
      setDraftView(draft.status === 'approved' ? null : routeDraftId)
      setRequest(r => ({ id: draft.conversation_id, n: r.n + 1 }))
    }).catch((err: unknown) => {
      if (cancelled) return
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setRouteFailure({ id: routeDraftId, message: err instanceof NotFoundError ? 'Không tìm thấy chương trình này.' : 'Không tải được chương trình. Tải lại trang để thử lại.' })
    })
    return () => { cancelled = true }
  }, [routeDraftId, onSessionExpired])

  useEffect(() => {
    if (routeDraftId && (resolvedRoute.current?.draftId !== routeDraftId || resolvedRoute.current.cid !== request.id)) return
    let cancelled = false
    // A saved id that no longer exists (other DB, deleted) falls back to a new conversation.
    const load = request.id
      ? getConversation(request.id).catch((err: unknown) => {
          if (err instanceof NotFoundError && !routeDraftId) return createConversation()
          throw err
        })
      : createConversation()
    load
      .then((conv) => {
        if (cancelled) return
        setConversationId(conv.id)
        if (routeDraftId) setResolvedDraftId(routeDraftId)
        rememberConversation(conv.id)
        dispatch({ type: 'state', state: conv.state })
        setMessages(fromTranscript(conv.transcript ?? []))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else if (routeDraftId) setRouteFailure({ id: routeDraftId, message: 'Phiên của chương trình này không còn tồn tại.' })
        else setStartError('Không mở được phiên làm việc. Tải lại trang để thử lại.')
      })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [request, routeDraftId, onSessionExpired])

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
  function openConversation(id: string | null, keepScreen = false) {
    abortRef.current?.abort()
    setStartError(null)
    setConversationId(null)
    setMessages([])
    dispatch({ type: 'reset' })
    setDecided(NO_DECISIONS)
    setAges([])
    setGender('')
    setFormOpen(false)
    if (!keepScreen) setScreen('plan')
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

  // The first message of a "Chỉnh kế hoạch" conversation, once that conversation is the open one.
  useEffect(() => {
    const p = pendingSend.current
    if (p && conversationId === p.cid && !busy) {
      pendingSend.current = null
      void send(p.text)
    }
  }, [conversationId, busy, send])

  const decideDraftAction = useCallback(
    async (decision: 'approve' | 'reject') => {
      const draft = panel.draft
      if (!draft) return
      setDeciding(true)
      try {
        const updated = await decideDraft(draft.draft_id, decision)
        dispatch({ type: 'patch', patch: { draft: updated } })
        if (decision === 'approve') {
          decide('approve')
          // The API starts the (simulated) campaign on approval: reload the state that carries it.
          if (conversationId) {
            getConversation(conversationId)
              .then((conv) => dispatch({ type: 'patch', patch: { campaign: conv.state.campaign ?? null } }))
              .catch((err: unknown) => console.error('reload after approval', err))
          }
        }
        addLocal('user', `${decision === 'approve' ? 'Duyệt' : 'Từ chối'} ${draft.draft_id}`)
        addLocal(
          'assistant',
          decision === 'approve'
            ? 'Kế hoạch đã được duyệt, chương trình bắt đầu chạy: xem ở mục **Chương trình**.'
            : 'Đã ghi nhận từ chối. Bạn muốn chỉnh gì?',
        )
      } catch (err) {
        if (err instanceof UnauthorizedError) onSessionExpired()
        else window.alert('Không cập nhật được bản nháp. Thử lại.')
      } finally {
        setDeciding(false)
      }
    },
    [conversationId, onSessionExpired, panel.draft],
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
  const uiCfg = catalog?.ui ?? null
  // "Chủ quán" (default) shows the plain 3-step panel; "Nội bộ" the detailed tool output.
  const owner = internal ? null : uiCfg
  const modes = uiCfg?.copy.modes ?? { merchant: 'Chủ quán', internal: 'Nội bộ' }
  const nav = uiCfg?.copy.navigation ?? ['Lên kế hoạch', 'Chương trình', 'Cấu hình (Nội bộ)']
  const shownScreen: Screen = screen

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
    const c = owner?.copy
    const replayTurn = last.trace.some((t) => t.name === 'fetch_campaign_performance' && t.ok)
    const replay = panel.replay
    if (replayTurn && replay) {
      const narrow = targetRow(panel, 'P', 'narrow')
      const primaryRedeems = panel.plan.primary.expected_redeems
      const items = [
        ...(chosenTarget !== 'narrow' && narrow
          ? [
              {
                label: c
                  ? fill(c.replay_plain.actions.narrow, { industry_noun: industryNoun(panel.plan.plan_version_inputs.industry, c) })
                  : 'Thu hẹp tệp → Hẹp',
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
                label: c ? c.replay_plain.actions.min_spend : 'Hạ min spend (min_spend_factor 0,85)',
                onClick: () => {
                  decide('replay')
                  void send(ui.lowerMinSpend())
                },
              },
            ]
          : []),
        {
          label: c ? c.replay_plain.actions.keep : 'Giữ nguyên',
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
            ['balanced', c?.quick_adjust.balanced ?? 'Cân bằng'],
            ['roi', c?.quick_adjust.roi ?? 'Ưu tiên ROI'],
            ['growth', c?.quick_adjust.growth ?? 'Ưu tiên tăng trưởng'],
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
          label: c ? c.steps[2].secondary_button! : 'Chạy thử 7 ngày (replay)',
          onClick: () => {
            decide('replay')
            void send(ui.replay(7))
          },
        },
        ...(c && !targetRow(panel, 'P', chosenTarget)
          ? []
          : [
              {
                label: c
                  ? `${c.steps[2].primary_button} (${c.target_sets[chosenTarget].title})`
                  : `Chốt plan → tạo draft (tệp ${SET_LABEL[chosenTarget]})`,
                onClick: () => void send(ui.finalize(chosenTarget)),
              },
            ]),
      ],
    }
  })()

  function onApplied(label: string, view: CampaignView) {
    dispatch({
      type: 'patch',
      patch: { campaign: view.campaign, ...(view.entry?.action === 'apply_estimate' ? { estimate: null } : {}) },
    })
    addLocal('user', `Áp dụng: ${label}`)
    const applied = uiCfg?.copy.adjust_chat.applied
    addLocal('assistant', applied ? fill(applied, { day: view.entry?.day ?? view.day, change: label.toLowerCase() }) : `Đã áp dụng: ${label}`)
  }

  const prev = versions[versions.length - 2]
  const cur = versions[versions.length - 1]
  const changes = prev && cur ? diff(prev, cur) : null

  return (
    <div className={`workspace ${internal ? 'internal' : ''}`}>
      <Sidebar
        screen={shownScreen}
        onScreen={(s) => {
          setScreen(s)
          setDraftView(null)
        }}
        campaignRunning={panel.campaign != null}
        internal={internal}
        onMode={setInternal}
        labels={{ ...modes, config: 'Cấu hình', campaign: nav[1] }}
        onLogout={onLogout}
      />
      <div className="workspace-main">
        {editError && (
          <p className="error banner" role="alert">
            {editError}
          </p>
        )}
        {startError && (
          <p className="error banner" role="alert">
            {startError}
          </p>
        )}
        {/* Campaign pages use the full workspace width. */}
        <main
          className={`split ${shownScreen === 'campaign' ? 'solo' : ''}`}
          style={{ '--chat-w': `${chatWidth}%` } as CSSProperties}
        >
          {shownScreen === 'plan' && (
            <Chat
              messages={messages}
              busy={busy}
              ready={conversationId !== null}
              internal={internal}
              examples={examplesFor(catalog)}
              chips={chips}
              onSend={(t) => void send(t)}
            />
          )}
          {shownScreen === 'plan' && (
            <Splitter
              value={chatWidth}
              onChange={(w) => {
                setChatWidth(w)
                saveChatWidth(w)
              }}
            />
          )}
          <div className="pane">
            {/* Toolbar of the right half: stays put while the panel below scrolls. */}
            {shownScreen === 'plan' && <div className="pane-bar" role="toolbar" aria-label="Phiên làm việc">
                <button
                  type="button"
                  className={`secondary small ${formOpen ? 'on' : ''}`}
                  aria-expanded={formOpen}
                  onClick={() => setFormOpen((o) => !o)}
                >
                  Thông tin đầu vào
                </button>
              <span className="topbar-spacer" />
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
            </div>}
            {shownScreen === 'campaign' && routeDraftId && (routeError || resolvedDraftId !== routeDraftId) ? (
              <section className="plan"><p role={routeError ? 'alert' : 'status'}>{routeError ?? 'Đang tải chương trình…'}</p>
                {routeError && <button className="secondary" onClick={() => navigate(ROUTES.campaigns)}>← Tất cả chương trình</button>}
              </section>
            ) : shownScreen === 'campaign' && uiCfg && routeDraftId && draftView === routeDraftId ? (
              <section className="plan" aria-label="Bản nháp">
                <DraftDetail
                  key={draftView}
                  draftId={draftView}
                  cfg={uiCfg}
                  onBack={() => navigate(ROUTES.campaigns)}
                  onEdit={(id, about) => void editProgram(id, about)}
                  onSessionExpired={onSessionExpired}
                  onDecided={(d, decision) => {
                    if (d.conversation_id === conversationId) {
                      // keep the open conversation's panel in step (draft status, new campaign)
                      getConversation(d.conversation_id)
                        .then((conv) => dispatch({ type: 'patch', patch: { draft: conv.state.draft, campaign: conv.state.campaign ?? null } }))
                        .catch((err: unknown) => console.error('reload after decision', err))
                    }
                    if (decision !== 'approve') return
                    // approved: show the campaign it started
                    if (d.conversation_id !== conversationId) openConversation(d.conversation_id, true)
                    setDraftView(null)
                    setCampaignDraft(d.draft_id)
                    navigate(campaignPath(d.draft_id))
                  }}
                />
              </section>
            ) : shownScreen === 'campaign' && uiCfg && !routeDraftId ? (
              <section className="plan" aria-label="Chương trình">
                <CampaignList
                  cfg={uiCfg}
                  currentId={conversationId}
                  onSessionExpired={onSessionExpired}
                  onOpen={(row) => {
                    if (row.kind === 'draft') {
                      setDraftView(row.draft_id)
                      navigate(campaignPath(row.draft_id))
                      return
                    }
                    if (row.conversation_id !== conversationId) openConversation(row.conversation_id, true)
                    setCampaignDraft(row.draft_id)
                    navigate(campaignPath(row.draft_id))
                  }}
                />
              </section>
            ) : shownScreen === 'campaign' && uiCfg ? (
              <section className="plan" aria-label="Chương trình">
                <CampaignScreen
                  key={`${conversationId ?? 'none'}|${campaignDraft ?? 'current'}`}
                  draftId={campaignDraft}
                  onBack={() => navigate(ROUTES.campaigns)}
                  onEdit={(id, about) => void editProgram(id, about)}
                  conversationId={conversationId}
                  state={panel}
                  cfg={uiCfg}
                  busy={busy || !conversationId}
                  internal={internal}
                  onApplied={onApplied}
                  onSessionExpired={onSessionExpired}
                  onPlanNew={(days) => {
                    if (!conversationId) return
                    pendingSend.current = { cid: conversationId, text: ui.campaignSummary(days) }
                    openConversation(conversationId)
                  }}
                />
              </section>
            ) : (
            <PlanPanel
              programCard={
                panel.source_draft && uiCfg ? (
                  <ProgramCard
                    key={panel.source_draft}
                    draftId={panel.source_draft}
                    cfg={uiCfg}
                    onOpenCampaign={openCampaignOf}
                    onSessionExpired={onSessionExpired}
                  />
                ) : null
              }
              owner={owner}
              onOpenCampaign={() => {
                if (conversationId && panel.campaign) openCampaignOf(conversationId, panel.campaign.draft_id)
                else navigate(ROUTES.campaigns)
              }}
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
            )}
          </div>
        </main>
      </div>
      {dataOpen && dataInfo && <DataViewer info={dataInfo} onClose={() => setDataOpen(false)} />}
    </div>
  )
}

export default Workspace
