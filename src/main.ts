import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

// Day 1 (23 Nov 2026): one line of text on the glasses + one input event.
// Backend, Telegram intake and LLM triage land on Days 2-3; this build
// proves the app boots in the simulator and input reaches the app.
const bridge = await waitForEvenAppBridge()

let taps = 0

function content(): string {
  return `TeleGlance\n\nNo messages need you yet.\n\nTap to count: ${taps}\nDouble-tap to exit`
}

const mainText = new TextContainerProperty({
  xPosition: 0,
  yPosition: 0,
  width: 576,
  height: 288,
  borderWidth: 0,
  borderColor: 5,
  paddingLength: 4,
  containerID: 1,
  containerName: 'main',
  content: content(),
  isEventCapture: 1,
})

const result = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [mainText],
  }),
)

if (result !== 0) {
  console.error('[teleglance] createStartUpPageContainer failed:', result)
} else {
  console.log('[teleglance] ready')
}

bridge.onEvenHubEvent((event) => {
  const textEvent = event.textEvent
  if (!textEvent || textEvent.containerID !== 1) return

  switch (textEvent.eventType) {
    case OsEventTypeList.CLICK_EVENT:
    case undefined:
      // Canonical tap, per the Even Hub docs (hardware / older simulators).
      taps += 1
      console.log(`[teleglance] tap ${taps}`)
      bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: 1,
          containerName: 'main',
          content: content(),
        }),
      )
      break
    case OsEventTypeList.SCROLL_TOP_EVENT:
      // SIMULATOR QUIRK (0.9.5, observed 23 Nov 2026, SDK 0.0.10 and 0.0.14):
      // the simulator window's Click button delivers a textEvent on the
      // capturing container with eventType 1, not CLICK_EVENT (0). Its
      // Double Click button likewise delivers eventType 2, not
      // DOUBLE_CLICK_EVENT (3). Treat 1 as a tap here so the tap path works
      // in the simulator. MUST be re-verified on real G2 hardware before
      // submission: on hardware a tap should arrive as CLICK_EVENT, and a
      // real scroll-up (eventType 1) must not be mistaken for a tap.
      // See SIMULATOR-NOTES.md.
      taps += 1
      console.log(`[teleglance] tap ${taps} (sim eventType 1)`)
      bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: 1,
          containerName: 'main',
          content: content(),
        }),
      )
      break
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      // Mode 1 shows the system exit-confirmation dialog; required on the root page.
      bridge.shutDownPageContainer(1)
      break
  }
})
