import { test } from 'node:test'
import assert from 'node:assert'
import { triageMessage, heuristicTriage } from '../server/triage.mjs'

const geminiReply = (obj) => async () => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }),
})

test('gemini path: needs-a-reply returns rank and draft', async () => {
  const out = await triageMessage(
    { text: 'Can you confirm the venue for Saturday?', senderName: 'Chiamaka', chatTitle: 'Test Group' },
    { apiKey: 'test-key', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Confirmed, I will be there.' }) })
  assert.equal(out.rank, 'needs-a-reply')
  assert.equal(out.draftReply, 'Confirmed, I will be there.')
  assert.equal(out.source, 'gemini')
})

test('gemini path: noise gets no draft', async () => {
  const out = await triageMessage(
    { text: 'lol', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'test-key', fetchFn: geminiReply({ rank: 'noise', draftReply: 'ignored' }) })
  assert.equal(out.rank, 'noise')
  assert.equal(out.draftReply, null)
})

test('gemini failure falls back to heuristic, honestly labelled', async () => {
  const out = await triageMessage(
    { text: 'Can you send me the file?', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'test-key', fetchFn: async () => { throw new Error('down') } })
  assert.equal(out.source, 'heuristic')
  assert.equal(out.rank, 'needs-a-reply')
  assert.ok(out.draftReply)
})

test('no key: heuristic only', async () => {
  const out = await triageMessage({ text: 'Standup moved to 10am tomorrow.' }, { apiKey: '' })
  assert.equal(out.source, 'heuristic')
  assert.equal(out.rank, 'worth-knowing')
})

test('heuristic: plain greeting is noise', () => {
  assert.equal(heuristicTriage('Good morning everyone').rank, 'noise')
})

test('grounding: fabricated link draft is replaced with an honest fallback', async () => {
  const out = await triageMessage(
    { text: "Can someone share the registration link for Saturday's workshop?", senderName: 'X', chatTitle: 'C' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Here is the registration link for the workshop: [link]. Let me know if you need anything else!' }) })
  assert.equal(out.rank, 'needs-a-reply')
  assert.ok(!/\[/.test(out.draftReply), 'no bracketed placeholder')
  assert.ok(!/https?:\/\//.test(out.draftReply), 'no URL')
  assert.ok(/don't have/i.test(out.draftReply), 'honestly says it does not have the link')
})

test('grounding: invented URL is replaced, not posted', async () => {
  const out = await triageMessage(
    { text: 'Where do I register for the workshop?', senderName: 'X', chatTitle: 'C' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Register here: https://example.com/signup' }) })
  assert.ok(!/https?:\/\//.test(out.draftReply))
  assert.ok(/don't have/i.test(out.draftReply))
})

test('grounding: invented start time is replaced with an honest fallback', async () => {
  const out = await triageMessage(
    { text: 'What time does the keynote start tomorrow?', senderName: 'X', chatTitle: 'C' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'It starts at nine in the morning tomorrow.' }) })
  assert.ok(!/nine/i.test(out.draftReply), 'no specific time')
  assert.ok(!/\d/.test(out.draftReply), 'no digits')
  assert.ok(/hasn't been announced|don't have/i.test(out.draftReply))
})

test('grounding: a time stated in the message itself may be used', async () => {
  const out = await triageMessage(
    { text: 'Standup moved to 10am, can you still make it?', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Yes, 10am works for me.' }) })
  assert.equal(out.draftReply, 'Yes, 10am works for me.')
})

test('grounding: a link stated in the message itself may be repeated', async () => {
  const out = await triageMessage(
    { text: 'The form is at https://example.com/form, can you confirm it opens?', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Confirmed, https://example.com/form opens fine.' }) })
  assert.equal(out.draftReply, 'Confirmed, https://example.com/form opens fine.')
})

test('drafts never contain em dashes from the gemini path', async () => {
  const out = await triageMessage(
    { text: 'Are you coming?', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Yes — see you there.' }) })
  assert.ok(!out.draftReply.includes('—'))
})
