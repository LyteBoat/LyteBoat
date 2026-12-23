/**
 * The login page: the voyage and the headline on the left, the form on the
 * right. It signs in with an account's username and password and returns to
 * the page that sent the visitor here (`?next=`, same-origin paths only).
 * Behind a gateway there is no form: people arrive signed in.
 * @module @lyteboat/studio-web/client/studio-login-page
 */

import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioAuth } from './studio-auth-context.tsx'
import { LyteboatMarkIcon } from './studio-icons.tsx'
import { StudioLoginVoyage } from './studio-login-voyage.tsx'
import { StudioThemeToggle } from './studio-theme-toggle.tsx'

/** A `?next=` target inside the Studio, never another origin or the login page itself. */
function studioNextPath(value: string | null): string {
  // `//host` and `/\host` name another origin (browsers read `\` as `/`); only a path on this one is followed.
  if (value === null || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/'
  if (value === '/login' || value.startsWith('/login?')) return '/'
  return value
}

function StudioLoginHero() {
  return (
    <div className="login-hero theme-rail">
      <StudioLoginVoyage />
      <div className="login-hero-inner">
        <div className="login-brand">
          <div className="studio-brand-mark"><LyteboatMarkIcon /></div>
          <span>Lyteboat Studio</span>
        </div>
        <div className="login-headline">
          <div className="login-eyebrow">Agent × Ontology</div>
          <h1 className="login-h1">轻舟已过<em>万重山</em></h1>
          <p className="login-lede">Ontology 负责定义和运行业务，Agent 负责理解和解决问题。</p>
        </div>
        <div className="login-foot"><span>© 2026 Lyteboat</span></div>
      </div>
    </div>
  )
}

function StudioLoginForm() {
  const { signIn } = useStudioAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      signIn(await studioApi.login({ username, password }))
      void navigate(studioNextPath(searchParams.get('next')), { replace: true })
    } catch (nextError: unknown) {
      setError(studioErrorCode(nextError) === 'unauthorized' ? '用户名或密码错误' : studioErrorMessage(nextError))
    } finally {
      setLoading(false)
    }
  }

  return (
    <form className="login-panel" onSubmit={event => void submit(event)}>
      <div className="login-panel-header"><strong>登录</strong></div>
      {error !== '' && <div className="login-error-banner" role="alert">{error}</div>}
      <label className="form-field">
        <span>用户名</span>
        <input autoComplete="username" autoFocus onChange={event => setUsername(event.target.value)} placeholder="请输入用户名" required value={username} />
      </label>
      <label className="form-field">
        <span>密码</span>
        <input autoComplete="current-password" onChange={event => setPassword(event.target.value)} placeholder="请输入密码" required type="password" value={password} />
      </label>
      <button className="action-button action-button-primary login-submit" disabled={username.trim() === '' || password.trim() === '' || loading} type="submit">
        {loading ? '登录中…' : '登录'}
      </button>
    </form>
  )
}

/** The page at `/login`. */
export function StudioLoginPage() {
  const { user, anonymous, loginRequired, initializing } = useStudioAuth()
  const [searchParams] = useSearchParams()
  if (initializing) return null
  if (user !== null && !anonymous) return <Navigate replace to={studioNextPath(searchParams.get('next'))} />
  return (
    <div className="login-shell">
      <div className="login-theme-toggle"><StudioThemeToggle /></div>
      <div className="login-container">
        <StudioLoginHero />
        {loginRequired ? <StudioLoginForm /> : (
          <div className="login-panel">
            <div className="login-panel-header">
              <strong>访问受限</strong>
              <span>请通过授权网关访问本服务。</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
