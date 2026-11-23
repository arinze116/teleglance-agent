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

test('drafts never contain em dashes from the gemini path', async () => {
  const out = await triageMessage(
    { text: 'Are you coming?', senderName: 'X', chatTitle: 'G' },
    { apiKey: 'k', fetchFn: geminiReply({ rank: 'needs-a-reply', draftReply: 'Yes — see you there.' }) })
  assert.ok(!out.draftReply.includes('—'))
})
