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
//   tap            = approve (the bot posts the drafted reply, Day 4)
//   scroll down    = next card (peek without acting)
//   double-tap     = dismiss this card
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

async function api(path: string, method = 'GET'): Promise<any> {
  const token = localStorage.getItem('teleglance_token') || ''
  const r = await fetch(`/api${path}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!r.ok) throw new Error(`api ${r.status}`)
  return r.json()
}

async function ensureSession(): Promise<boolean> {
  if (localStorage.getItem('teleglance_token')) return true
  const m = location.hash.match(/code=(\d{6})/)
  if (!m) { statusLine = 'Not paired. DM @teleglancebot for a code.'; return false }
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
  s += '\n\nTap: send  Down: next  2-tap: dismiss'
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
  try {
    const j = await api(`/cards/next?after=${card.id}`)
    if (j.card) { card = j.card; statusLine = '' } else { statusLine = 'No more cards.' }
  } catch { statusLine = 'Next failed.' }
  render()
}

async function dismiss() {
  if (!card) return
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

bridge.onEvenHubEvent((event) => {
  const textEvent = event.textEvent
  if (!textEvent || textEvent.containerID !== 1) return
  switch (textEvent.eventType) {
    case OsEventTypeList.CLICK_EVENT:
    case undefined:
    case OsEventTypeList.SCROLL_TOP_EVENT:
      // Simulator 0.9.5 sends taps as eventType 1; see SIMULATOR-NOTES.md.
      // MUST be re-verified on real G2 hardware before submission.
      void approve()
      break
    case OsEventTypeList.SCROLL_BOTTOM_EVENT:
      // Simulator's "Double Click" button also arrives as eventType 2.
      void next()
      break
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      void dismiss()
      break
  }
})
