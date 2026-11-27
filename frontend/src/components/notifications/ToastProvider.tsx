import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react'

type ToastKind = 'success' | 'info' | 'warning' | 'error'
interface ToastRecord {
  id: string
  kind: ToastKind
  title: string
  description: string
  duration: number
}
interface ToastInput {
  duration?: number
}
interface ToastPreferences {
  duration: number
  routineEnabled: boolean
  reducedMotion: boolean
  soundEnabled: boolean
}
interface ToastApi {
  success: (title: string, description: string, input?: ToastInput) => void
  info: (title: string, description: string, input?: ToastInput) => void
  warning: (title: string, description: string, input?: ToastInput) => void
  error: (title: string, description: string, input?: ToastInput) => void
  dismiss: (id: string) => void
  clear: () => void
  configure: (preferences: Partial<ToastPreferences>) => void
}

const ToastContext = createContext<ToastApi | null>(null)
const icons = {
  success: CheckCircle2,
  info: Info,
  warning: TriangleAlert,
  error: AlertCircle,
}

function ToastCard({ toast, dismiss }: { toast: ToastRecord; dismiss: (id: string) => void }) {
  const [remaining, setRemaining] = useState(toast.duration)
  const [paused, setPaused] = useState(false)
  const remainingRef = useRef(toast.duration)
  const startedAt = useRef(Date.now())
  const Icon = icons[toast.kind]

  // Timers are local to each mounted toast, so queue movement never resets another toast's lifetime.
  useEffect(() => {
    if (paused) return
    startedAt.current = Date.now()
    const timer = window.setInterval(() => {
      const value = Math.max(0, remainingRef.current - (Date.now() - startedAt.current))
      setRemaining(value)
      if (value <= 0) dismiss(toast.id)
    }, 40)
    return () => window.clearInterval(timer)
  }, [paused, toast.id, dismiss])

  const onEnter = () => {
    if (paused) return
    remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt.current))
    setRemaining(remainingRef.current)
    setPaused(true)
  }
  const onLeave = () => {
    if (!paused) return
    setPaused(false)
  }
  const progress = Math.max(0, Math.min(100, (remaining / toast.duration) * 100))

  return (
    <article
      className={`toast-card toast-${toast.kind}`}
      role={toast.kind === 'error' ? 'alert' : 'status'}
      aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <Icon aria-hidden="true" size={19} className="toast-icon" />
      <div className="toast-copy">
        <strong>{toast.title}</strong>
        <p>{toast.description}</p>
      </div>
      <button className="toast-close" type="button" aria-label={`Dismiss ${toast.title}`} onClick={() => dismiss(toast.id)}>
        <X size={18} />
      </button>
      <span className="toast-progress" style={{ transform: `scaleX(${progress / 100})` }} />
    </article>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([])
  const [preferences, setPreferences] = useState<ToastPreferences>({ duration: 6000, routineEnabled: true, reducedMotion: false, soundEnabled: false })
  const idCounter = useRef(0)
  const queryErrorTimes = useRef(new Map<string, number>())
  const dismiss = useCallback((id: string) => setToasts((current) => current.filter((toast) => toast.id !== id)), [])
  const clear = useCallback(() => setToasts([]), [])

  const notify = useCallback((kind: ToastKind, title: string, description: string, input?: ToastInput) => {
    if (!preferences.routineEnabled && (kind === 'success' || kind === 'info')) return
    if (preferences.soundEnabled) {
      const audio = new window.AudioContext()
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.frequency.value = kind === 'error' ? 520 : 760
      gain.gain.setValueAtTime(0.035, audio.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.09)
      oscillator.connect(gain)
      gain.connect(audio.destination)
      oscillator.onended = () => { void audio.close() }
      oscillator.start()
      oscillator.stop(audio.currentTime + 0.09)
    }
    const duration = Math.max(5000, Math.min(7000, input?.duration ?? preferences.duration))
    const id = `toast-${Date.now()}-${++idCounter.current}`
    setToasts((current) => [{ id, kind, title, description, duration }, ...current])
  }, [preferences.duration, preferences.routineEnabled, preferences.soundEnabled])

  const api = useMemo<ToastApi>(() => ({
    success: (title, description, input) => notify('success', title, description, input),
    info: (title, description, input) => notify('info', title, description, input),
    warning: (title, description, input) => notify('warning', title, description, input),
    error: (title, description, input) => notify('error', title, description, input),
    dismiss,
    clear,
    configure: (nextPreferences) => setPreferences((current) => ({ ...current, ...nextPreferences })),
  }), [clear, dismiss, notify])

  useEffect(() => {
    const onQueryError = (event: Event) => {
      const { key, message } = (event as CustomEvent<{ key: string; message: string }>).detail
      const now = Date.now()
      if (now - (queryErrorTimes.current.get(key) ?? 0) < 8000) return
      queryErrorTimes.current.set(key, now)
      api.error('Data loading failed', message || 'A service request could not be completed.')
    }
    window.addEventListener('logiscope:query-error', onQueryError)
    return () => window.removeEventListener('logiscope:query-error', onQueryError)
  }, [api])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className={`toast-viewport ${preferences.reducedMotion ? 'toast-motion-reduced' : ''}`} aria-label="Notifications">
        {toasts.slice(0, 4).map((toast) => <ToastCard key={toast.id} toast={toast} dismiss={dismiss} />)}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used within ToastProvider')
  return context
}
