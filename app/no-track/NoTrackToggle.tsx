'use client'

import { useSyncExternalStore } from 'react'

/** layout.tsx の計測スクリプトも、この値を見て計測を止める */
const NO_TRACK_KEY = 'cv_no_track'
const CHANGED = 'cv-no-track-changed'

type State = 'off' | 'on' | 'unavailable' | 'loading'

function snapshot(): State {
  try {
    return localStorage.getItem(NO_TRACK_KEY) === '1' ? 'off' : 'on'
  } catch {
    return 'unavailable' // プライベートブラウズなどで保存できない
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener('storage', onChange)
  }
}

function set(off: boolean) {
  try {
    if (off) localStorage.setItem(NO_TRACK_KEY, '1')
    else localStorage.removeItem(NO_TRACK_KEY)
  } catch {
    /* 保存できないブラウザ */
  }
  window.dispatchEvent(new Event(CHANGED))
}

export function NoTrackToggle() {
  const state = useSyncExternalStore<State>(subscribe, snapshot, () => 'loading')
  if (state === 'loading') return null
  if (state === 'unavailable') {
    return <p className="mt-6 text-text-secondary">このブラウザでは設定を保存できません（プライベートブラウズなど）。</p>
  }
  const off = state === 'off'
  return (
    <div className="mt-8 rounded border border-border p-5">
      <p className="font-bold text-text-primary" style={{ fontSize: '17px' }}>
        {off ? '✅ このブラウザは計測していません' : '📊 このブラウザは計測しています'}
      </p>
      <button
        type="button"
        onClick={() => set(!off)}
        className="mt-4 rounded px-4 py-2 font-bold"
        style={{ background: off ? 'var(--bg-secondary)' : 'var(--accent)', color: off ? 'inherit' : '#fff' }}
      >
        {off ? '計測を再開する' : 'このブラウザを計測しない'}
      </button>
      {off && (
        <p className="mt-3 text-text-secondary" style={{ fontSize: '13px' }}>
          次に開いたページから、Google Analytics に送られなくなります。
        </p>
      )}
    </div>
  )
}
