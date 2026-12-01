import { useEffect, useState } from 'react'
import { sb, errMsg, slugify } from './lib.js'

// ---------- Entrar com código enviado por e-mail ----------
// Sem palavra-passe: a profissional recebe um código de 6 dígitos no e-mail.
// Limite local: 5 códigos errados em 15 min bloqueiam novas tentativas neste aparelho.
// (O Supabase aplica também os seus próprios limites por IP no servidor.)
const MAX_TRIES = 5
const WINDOW_MS = 15 * 60 * 1000
const RESEND_S = 60
const triesKey = (email) => 'login-tries:' + email.trim().toLowerCase()
function readTries(email) {
  try {
    const now = Date.now()
    return (JSON.parse(localStorage.getItem(triesKey(email))) || []).filter((t) => now - t < WINDOW_MS)
  } catch { return [] }
}
function saveTries(email, list) {
  try { list.length ? localStorage.setItem(triesKey(email), JSON.stringify(list)) : localStorage.removeItem(triesKey(email)) } catch {}
}
function lockLeft(email) {
  const t = readTries(email)
  return t.length >= MAX_TRIES ? Math.max(0, t[0] + WINDOW_MS - Date.now()) : 0
}
const mins = (ms) => Math.max(1, Math.ceil(ms / 60000))

function authMsg(error) {
  const m = error?.message ?? ''
  const status = error?.status
  if (status === 429 || /rate limit|too many|security purposes/i.test(m)) return 'Muitos pedidos seguidos. Aguarde um pouco e tente outra vez.'
  if (/signups not allowed|user not found/i.test(m)) return 'Não encontrámos uma conta com este e-mail. Escolha "Criar conta".'
  if (/expired|invalid/i.test(m)) return 'Código incorreto ou expirado.'
  return errMsg(error)
}

export function Login() {
  const [mode, setMode] = useState('in')
  const [step, setStep] = useState('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [wait, setWait] = useState(0) // segundos até poder reenviar
  const [, tick] = useState(0)
  // sem '#/…': o Supabase acrescenta os dados de acesso depois do '#'
  const back = () => location.href.split('#')[0]

  useEffect(() => {
    const id = setInterval(() => { setWait((w) => (w > 0 ? w - 1 : 0)); tick((n) => n + 1) }, 1000)
    return () => clearInterval(id)
  }, [])

  const locked = step === 'code' ? lockLeft(email) : 0

  async function sendCode(e) {
    e?.preventDefault()
    if (!email) return setError('Escreva o seu e-mail.')
    setBusy(true); setError(''); setNotice('')
    const { error } = await sb.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: mode === 'up', emailRedirectTo: back() },
    })
    setBusy(false)
    if (error) return setError(authMsg(error))
    setStep('code'); setCode(''); setWait(RESEND_S)
    setNotice(`Enviámos um código para ${email.trim()}. Veja também o spam.`)
  }

  async function verify(e) {
    e.preventDefault()
    if (lockLeft(email)) return
    const token = code.replace(/\D/g, '')
    if (token.length < 6) return setError('O código tem 6 dígitos.')
    setBusy(true); setError(''); setNotice('')
    const { error } = await sb.auth.verifyOtp({ email: email.trim(), token, type: 'email' })
    setBusy(false)
    if (!error) return saveTries(email, [])
    if (error.status === 429) return setError(authMsg(error))
    const list = [...readTries(email), Date.now()]
    saveTries(email, list)
    const left = MAX_TRIES - list.length
    setError(left > 0
      ? `Código incorreto ou expirado. ${left === 1 ? 'Resta 1 tentativa' : `Restam ${left} tentativas`}.`
      : `Demasiadas tentativas. Por segurança, tente de novo daqui a ${mins(lockLeft(email))} min.`)
  }

  return (
    <div className="page login">
      <header className="brand-head">
        <p className="eyebrow">Agenda</p>
        <h1>Marcações sem complicação</h1>
        <p className="muted">As suas clientes marcam pelo link, a profissional aprova e recebe tudo no calendário.</p>
      </header>
      {step === 'email' ? (
        <form className="card stack" onSubmit={sendCode}>
          <div className="seg" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'in'} className={mode === 'in' ? 'on' : ''} onClick={() => { setMode('in'); setError('') }}>Entrar</button>
            <button type="button" role="tab" aria-selected={mode === 'up'} className={mode === 'up' ? 'on' : ''} onClick={() => { setMode('up'); setError('') }}>Criar conta</button>
          </div>
          {error && <p className="alert" role="alert">{error}</p>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <label>E-mail<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <button className="btn primary big" disabled={busy}>{busy ? 'A enviar…' : 'Enviar código por e-mail'}</button>
          <p className="muted small">Vai receber um código de 6 dígitos — não precisa de palavra-passe.</p>
          {mode === 'up' && <p className="muted small legal-note">Ao criar conta aceita os <a href="termos.html" target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href="privacidade.html" target="_blank" rel="noreferrer">Política de Privacidade</a>.</p>}
        </form>
      ) : (
        <form className="card stack" onSubmit={verify}>
          {error && <p className="alert" role="alert">{error}</p>}
          {notice && !error && <p className="notice" role="status">{notice}</p>}
          <label>
            Código recebido
            <input
              required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,10}" maxLength={10}
              placeholder="000000" value={code} disabled={!!locked}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ''))}
            />
          </label>
          <button className="btn primary big" disabled={busy || !!locked}>
            {locked ? `Bloqueado — tente em ${mins(locked)} min` : busy ? 'A verificar…' : 'Entrar'}
          </button>
          <button type="button" className="link" disabled={busy || wait > 0 || !!locked} onClick={sendCode}>
            {wait > 0 ? `Reenviar código (${wait}s)` : 'Reenviar código'}
          </button>
          <button type="button" className="link" onClick={() => { setStep('email'); setError(''); setNotice('') }}>Usar outro e-mail</button>
        </form>
      )}
    </div>
  )
}

export function Onboarding({ email, onDone }) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError('')
    const { data: existing } = await sb.from('salons').select('id').limit(1)
    if (existing?.length) { setBusy(false); return onDone() }
    const { data, error } = await sb.from('salons').insert({ name, slug, notify_email: email }).select('id').single()
    if (error) { setBusy(false); return setError(errMsg(error)) }
    await sb.from('working_hours').insert([2, 3, 4, 5, 6].map((d) => ({ salon_id: data.id, weekday: d, start_time: '09:00', end_time: '19:00' })))
    setBusy(false)
    onDone()
  }

  return (
    <div className="page">
      <header className="brand-head">
        <p className="eyebrow">Bem-vinda!</p>
        <h1>Vamos criar o seu espaço</h1>
      </header>
      <form className="card stack" onSubmit={submit}>
        {error && <p className="alert">{error}</p>}
        <label>
          Nome do salão / marca
          <input required minLength={2} maxLength={80} value={name} onChange={(e) => { setName(e.target.value); if (!touched) setSlug(slugify(e.target.value)) }} />
        </label>
        <label>
          Endereço do seu link
          <div className="prefix-input">
            <span>…/#/s/</span>
            <input required pattern="[a-z0-9\-]{3,40}" value={slug} onChange={(e) => { setTouched(true); setSlug(slugify(e.target.value)) }} />
          </div>
          <span className="muted small">Só letras minúsculas, números e hífen.</span>
        </label>
        <button className="btn primary big" disabled={busy}>{busy ? 'A criar…' : 'Criar'}</button>
      </form>
    </div>
  )
}

// Aparece depois de abrir o link "Reset password" do e-mail
export function NewPassword({ onDone }) {
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    if (pass !== pass2) return setError('As palavras-passe não coincidem.')
    setBusy(true); setError('')
    const { error } = await sb.auth.updateUser({ password: pass })
    setBusy(false)
    if (error) return setError(errMsg(error))
    onDone()
  }

  return (
    <div className="page login">
      <header className="brand-head">
        <p className="eyebrow">Agenda</p>
        <h1>Nova palavra-passe</h1>
      </header>
      <form className="card stack" onSubmit={submit}>
        {error && <p className="alert" role="alert">{error}</p>}
        <label>Nova palavra-passe<input type="password" required minLength={6} autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
        <label>Repetir<input type="password" required minLength={6} autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} /></label>
        <button className="btn primary big" disabled={busy}>{busy ? 'A guardar…' : 'Guardar e entrar'}</button>
      </form>
    </div>
  )
}
