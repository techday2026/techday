import { describe, expect, it, vi } from 'vitest'
import { createNdjsonParser } from './api'
import { pct, roundPool, vnd, voucherTitle } from './format'
import { PLAN_STATE } from './test/fixtures'

describe('format', () => {
  it('rounds pool numbers to hundreds and hides small segments', () => {
    expect(roundPool(69098)).toBe('69.100')
    expect(roundPool(99)).toBe('<100')
    expect(roundPool(0)).toBe('<100')
  })

  it('formats money, percent and voucher titles in Vietnamese', () => {
    expect(vnd(6000)).toBe('6.000đ')
    expect(pct(0.083)).toBe('8,3%')
    expect(voucherTitle(PLAN_STATE.plan!.primary)).toBe('Giảm 6.000đ')
    expect(voucherTitle(PLAN_STATE.plan!.secondary!)).toBe('Giảm 20% tối đa 6.000đ')
  })
})

describe('createNdjsonParser', () => {
  it('handles events split across chunks', () => {
    const onEvent = vi.fn()
    const p = createNdjsonParser(onEvent)
    const enc = new TextEncoder()
    p.push(enc.encode('{"type":"text","text":"Xin'))
    p.push(enc.encode(' chào"}\n{"type":"do'))
    p.push(enc.encode('ne"}'))
    p.end()
    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([
      { type: 'text', text: 'Xin chào' },
      { type: 'done' },
    ])
  })
})
