import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

// TeleGlance glasses app (Day 3-5).
// One card at a time from the backend: the top message that needs you, its
// AI rank, and the reply already drafted. Gestures:
//   tap            = arm the send; tap again = send (two-step, Day 6 fix)
//   scroll down    = next card (peek without acting)
//   double-tap     = dismiss this card
//   scroll up      = NEVER sends. It can only arm (see the event switch).
// The SDK event list has no long-press event, so dismiss lives on
// double-tap; see SIMULATOR-NOTES.md for the simulator's event quirks
// (tap arrives as eventType 1 there). Hardware re-verification is owed.
const bridge = await waitForEvenAppBridge()

type Card = {
  id: number; sender: string; chat: string; text: string
  rank: string | null; draftReply: string | null; deliveryStatus: string | null
} | null
type Brief = { pending: number; needsReply: number; worthKnowing: number; noiseFiltered: number; handled: number } | null

let card: Card = null
let brief: Brief = null
let statusLine = 'Loading...'
// Two-step send: the first tap arms the send for this card, a second true
// tap within the window confirms it. Scroll gestures can arm but can never
// confirm, so no scroll can ever post a reply.
let armedCardId: number | null = null
let armedUntil = 0
let armTimer: ReturnType<typeof setTimeout> | null = null

function disarm() {
  armedCardId = null
  armedUntil = 0
  if (armTimer) { clearTimeout(armTimer); armTimer = null }
}
function arm(id: number) {
  armedCardId = id
  armedUntil = Date.now() + 10000
  if (armTimer) clearTimeout(armTimer)
  armTimer = setTimeout(() => { disarm(); render() }, 10000)
}
const isArmed = () => card !== null && armedCardId === card.id && Date.now() < armedUntil

async function api(path: string, method = 'GET'): Promise<any> {
  const token = localStorage.getItem('teleglance_token') || ''
  const r = await fetch(`/api${path}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!r.ok) throw new Error(`api ${r.status}`)
  return r.json()
}

// A pairing code in the link is a fresh pairing intent. It must be claimed
// even when this browser already holds a session token from an earlier
// pairing (the 2026-11-23 live-take bug: a stored token made ensureSession
// skip the claim entirely, so the new code was never used and no pairing
// confirmation DM was sent). Each distinct code is attempted at most once;
// a hash-only navigation (no page reload) is handled by the hashchange
// listener below, which re-runs the claim for the new code.
let lastCodeAttempt = ''
async function claimFromHash(): Promise<boolean> {
  const m = location.hash.match(/code=(\d{6})/)
  if (!m || m[1] === lastCodeAttempt) return false
  lastCodeAttempt = m[1]
  const r = await fetch('/api/pair/claim', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: m[1] }),
  })
  if (!r.ok) { statusLine = 'Pairing code rejected.'; return false }
  const j = await r.json()
  localStorage.setItem('teleglance_token', j.token)
  history.replaceState(null, '', location.pathname)
  return true
}

async function ensureSession(): Promise<boolean> {
  if (await claimFromHash()) return true
  if (localStorage.getItem('teleglance_token')) return true
  if (!location.hash.match(/code=(\d{6})/)) statusLine = 'Not paired. DM @teleglancebot for a code.'
  return false
}

const rankLabel = (rank: string | null) =>
  rank === 'needs-a-reply' ? 'NEEDS A REPLY' : rank === 'worth-knowing' ? 'WORTH KNOWING' : 'MESSAGE'

function content(): string {
  if (!card) {
    let s = 'TeleGlance\n\nNo messages need you yet.'
    if (brief) s += `\n\nFiltered as noise: ${brief.noiseFiltered}. Handled: ${brief.handled}.`
    if (statusLine) s += `\n\n${statusLine}`
    return s.slice(0, 420)
  }
  let s = `TeleGlance - ${rankLabel(card.rank)}\n\n${card.sender} (${card.chat}):\n${card.text}`
  if (card.draftReply) s += `\n\nReply ready:\n${card.draftReply}`
  if (card.deliveryStatus === 'failed') s += '\n\nLast send failed. Tap retries.'
  if (isArmed()) {
    s += '\n\nARMED: tap again to SEND this reply.\nDown: cancel  2-tap: dismiss'
  } else {
    s += '\n\nTap: arm send  Down: next  2-tap: dismiss'
  }
  return s.slice(0, 420)
}

function render() {
  bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: content() }),
  )
}

async function loadBrief() {
  try { const j = await api('/brief'); brief = j.brief } catch { /* brief is decorative */ }
}

async function loadTop() {
  try {
    if (!(await ensureSession())) { card = null; render(); return }
    const j = await api('/cards/top')
    card = j.card
    statusLine = ''
    if (!card) await loadBrief()
  } catch { statusLine = 'Backend unreachable.'; card = null }
  render()
}

async function approve() {
  if (!card) return
  disarm()
  try {
    const j = await api(`/cards/${card.id}/approve`, 'POST')
    card = j.next
    statusLine = j.delivered ? 'Reply sent.' : ''
    if (!card) await loadBrief()
  } catch { statusLine = 'Send failed. Card kept.'; try { const j = await api('/cards/top'); card = j.card } catch { /* keep */ } }
  render()
}

async function next() {
  if (!card) return
  disarm()
  try {
    const j = await api(`/cards/next?after=${card.id}`)
    if (j.card) { card = j.card; statusLine = '' } else { statusLine = 'No more cards.' }
  } catch { statusLine = 'Next failed.' }
  render()
}

async function dismiss() {
  if (!card) return
  disarm()
  try {
    const j = await api(`/cards/${card.id}/dismiss`, 'POST')
    card = j.next
    statusLine = ''
    if (!card) await loadBrief()
  } catch { statusLine = 'Dismiss failed.' }
  render()
}

const mainText = new TextContainerProperty({
  xPosition: 0, yPosition: 0, width: 576, height: 288,
  borderWidth: 0, borderColor: 5, paddingLength: 4,
  containerID: 1, containerName: 'main', content: content(), isEventCapture: 1,
})

const result = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [mainText] }),
)
if (result !== 0) console.error('[teleglance] createStartUpPageContainer failed:', result)

await loadTop()

// Tap handling for the two-step send. canConfirm separates a true tap
// (CLICK_EVENT, or the SDK's undefined tap) from a scroll-top event: in
// simulator 0.9.5 the window's Click button emits eventType 1, and on real
// G2 hardware a scroll-up emits eventType 1 too. A scroll may ARM the send
// (which keeps the simulator flow usable) but can never CONFIRM it, so no
// scroll gesture, single or repeated, can ever post a reply. Sending
// always takes a second, true tap while armed.
function onTap(canConfirm: boolean) {
  if (!card) return
  if (isArmed()) {
    if (!canConfirm) { render(); return }
    disarm()
    void approve()
    return
  }
  arm(card.id)
  render()
}

// Hash-only navigation does not reload the page or re-run this module, so
// without this listener a corrected or newly pasted #code= link would never
// be claimed. When the hash gains a new code, claim it and refresh the card.
window.addEventListener('hashchange', () => {
  void (async () => { if (await claimFromHash()) await loadTop() })()
})

bridge.onEvenHubEvent((event) => {
  const textEvent = event.textEvent
  if (!textEvent || textEvent.containerID !== 1) return
  switch (textEvent.eventType) {
    case OsEventTypeList.CLICK_EVENT:
    case undefined:
      onTap(true)
      break
    case OsEventTypeList.SCROLL_TOP_EVENT:
      onTap(false)
      break
    case OsEventTypeList.SCROLL_BOTTOM_EVENT:
      // Simulator's "Double Click" button also arrives as eventType 2.
      if (isArmed()) { disarm(); render() } else { void next() }
      break
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      void dismiss()
      break
  }
})
