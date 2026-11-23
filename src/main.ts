import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

// Day 2 (23 Nov 2026): the card now comes from the TeleGlance backend.
// Tap = approve (status flips in SQLite). Swipe/next and dismiss arrive
// with the full gesture pass; double-tap exits, as on Day 1.
// Pairing: if no session token is stored, a pairing code placed in the
// URL hash (#code=123456, set by the companion/dev page) is claimed once
// and exchanged for a session token kept in localStorage.
const bridge = await waitForEvenAppBridge()

type Card = { id: number; sender: string; chat: string; text: string } | null
let card: Card = null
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

function content(): string {
  if (!card) return `TeleGlance\n\nNo messages need you yet.\n\n${statusLine}`
  const body = `${card.sender} (${card.chat}):\n${card.text}`
  return `TeleGlance\n\n${body.slice(0, 420)}\n\nTap: approve  Double-tap: exit`
}

function render() {
  bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: content() }),
  )
}

async function loadTop() {
  try {
    if (!(await ensureSession())) { card = null; render(); return }
    const j = await api('/cards/top')
    card = j.card
    statusLine = ''
  } catch { statusLine = 'Backend unreachable.'; card = null }
  render()
}

async function approve() {
  if (!card) return
  try {
    const j = await api(`/cards/${card.id}/approve`, 'POST')
    card = j.next
  } catch { statusLine = 'Approve failed.' }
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
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      bridge.shutDownPageContainer(1)
      break
  }
})
