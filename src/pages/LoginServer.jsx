import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { getServerApiUrl } from '../config'
import Button from '../components/Button/Button'
import Card from '../components/Card/Card'
import Input from '../components/Input/Input'
import Section from '../components/Section/Section'
import { setServerSession, getServerSession } from '../services/session'
import { loginToServer } from '../services/server-connection'

export default function LoginServer() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const session = getServerSession()
    if (session) {
      navigate('/display')
    }
  }, [navigate])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)

    try {
      const data = await loginToServer(getServerApiUrl(), { username, password })
      
      if (data.success && data.role === 'server') {
        setServerSession({ role: data.role })
        navigate('/display')
      } else {
        setError('Kredensial server tidak valid.')
      }
    } catch (error) {
      setError(error.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div style={{ width: '100%', minHeight: '100dvh', height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--background)' }}>
      <Section>
        <Card>
          <div className="page-header-row">
            <Button type="button" onClick={() => navigate(-1)}>
              ← Kembali
            </Button>
          </div>
          <h1>Login Server</h1>
          <form className="form-group" onSubmit={handleSubmit}>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" required />
            <Input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Password" required />
            <Button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Menghubungkan...' : 'Masuk'}</Button>
          </form>
          {error && <p className="error">{error}</p>}
        </Card>
      </Section>
    </div>
  )
}
