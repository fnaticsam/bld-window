import { expect, it } from 'vitest'
import { laneState } from '../state.web.ts'
import { lane } from './fixtures.ts'

const chat = (busy: boolean, old = false) => ({ lane: 'l-1', busy, old })

it('keeps an open Codex chat within what the lane list knows', () => {
  const listed = lane('l-1', { lead: 'codex', state: 'unknown' })
  expect(laneState(listed, false, { lane: listed.id, busy: null, old: false })).toBe('unknown')
  expect(laneState(listed, false, chat(false))).toBe('unknown')
  expect(laneState(listed, false, chat(true))).toBe('unknown')
  expect(laneState(listed, true, chat(true))).toBe('last known')
})

it('gives a lane one state: its open question first, then what its open chat knows, then the feed', () => {
  const working = lane('l-1')
  expect(laneState(lane('l-1', { questions: 1 }), true, chat(true))).toBe('asks')
  expect(laneState(working, false, chat(false))).toBe('idle')
  expect(laneState(lane('l-1', { state: 'unknown' }), true, chat(true))).toBe('working')
  expect(laneState(working, false, chat(true, true))).toBe('last known')
  expect(laneState(lane('l-2'), true, chat(true))).toBe('last known')
  expect(laneState(working, false, { ...chat(true), asks: true })).toBe('asks')
  expect(laneState(lane('l-1', { state: 'offline' }), true, chat(true))).toBe('ended')
})
