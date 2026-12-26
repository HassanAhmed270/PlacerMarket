import { useCallback, useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage } from './lib/admin.js'
import { isValidAuthenticatorCode, normalizeAuthenticatorCode } from './lib/payoutForm.js'
import { limitAdminMessageText, messageOrderLabel, validateAdminMessageDraft } from './lib/adminMessages.js'
import { formatPakistanDateTime } from './lib/pakistanTime.js'

const emptyDraft = {
  type: 'direct',
  recipientId: '',
  audience: 'all_sellers',
  category: 'service',
  subject: '',
  body: '',
  orderId: '',
}

export default function AdminMessages() {
  const [inbox, setInbox] = useState({ threads: [], announcements: [] })
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [recipients, setRecipients] = useState([])
  const [recipientError, setRecipientError] = useState('')
  const [draft, setDraft] = useState(emptyDraft)
  const [draftError, setDraftError] = useState('')
  const [pending, setPending] = useState(false)
  const [announcementDraft, setAnnouncementDraft] = useState(null)
  const [recipientCount, setRecipientCount] = useState(null)
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const [stepUpGrant, setStepUpGrant] = useState('')
  const [selectedThreadId, setSelectedThreadId] = useState('')
  const [threadDetails, setThreadDetails] = useState(null)
  const [selectedAnnouncementId, setSelectedAnnouncementId] = useState('')
  const [announcementDetails, setAnnouncementDetails] = useState(null)
  const [reply, setReply] = useState('')
  const [replyError, setReplyError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setInbox(await api.getAdminMessages(includeArchived))
      setError('')
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [includeArchived])

  useEffect(() => {
    const timer = window.setTimeout(refresh, 0)
    return () => window.clearTimeout(timer)
  }, [refresh, reload])

  useEffect(() => {
    if (!selectedThreadId) return undefined
    let active = true
    api.getAdminMessageThread(selectedThreadId).then((result) => {
      if (active) setThreadDetails(result)
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    })
    return () => { active = false }
  }, [selectedThreadId, reload])

  useEffect(() => {
    if (!selectedAnnouncementId) return undefined
    let active = true
    api.getAdminAnnouncement(selectedAnnouncementId).then((result) => {
      if (active) setAnnouncementDetails(result)
    }).catch((cause) => {
      if (active) setError(adminErrorMessage(cause))
    })
    return () => { active = false }
  }, [selectedAnnouncementId, reload])

  async function searchRecipients(event) {
    event.preventDefault()
    setRecipientError('')
    setRecipients([])
    try {
      setRecipients(await api.searchAdminMessageRecipients(query.trim()))
    } catch (cause) {
      setRecipientError(adminErrorMessage(cause))
    }
  }

  function updateDraft(field, value) {
    setDraft((current) => ({ ...current, [field]: value }))
    setDraftError('')
    setAnnouncementDraft(null)
    setRecipientCount(null)
    setAuthenticatorCode('')
    setStepUpGrant('')
  }

  async function submitDirect(event) {
    event.preventDefault()
    const validation = validateAdminMessageDraft(draft)
    if (validation) {
      setDraftError(validation)
      return
    }
    setPending(true)
    setDraftError('')
    setNotice('')
    try {
      const result = await api.sendAdminDirectMessage({
        recipientId: draft.recipientId,
        category: draft.category,
        subject: draft.subject,
        body: draft.body,
        ...(draft.orderId.trim() ? { orderId: draft.orderId.trim() } : {}),
      })
      setNotice('Direct message sent.')
      setDraft(emptyDraft)
      setRecipients([])
      setQuery('')
      setReload((current) => current + 1)
      setSelectedThreadId(result.id)
    } catch (cause) {
      setDraftError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  async function prepareAnnouncement(event) {
    event.preventDefault()
    const validation = validateAdminMessageDraft(draft)
    if (validation) {
      setDraftError(validation)
      return
    }
    setPending(true)
    setDraftError('')
    setNotice('')
    setStepUpGrant('')
    setAuthenticatorCode('')
    try {
      const count = await api.getAdminAnnouncementRecipientCount(draft.audience, draft.category)
      if (!Number.isSafeInteger(count.recipientCount) || count.recipientCount < 1) {
        setDraftError('There are no eligible recipients for this announcement.')
        return
      }
      setRecipientCount(count.recipientCount)
      setAnnouncementDraft({ ...draft })
    } catch (cause) {
      setDraftError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  async function authorizeAnnouncement() {
    const code = normalizeAuthenticatorCode(authenticatorCode)
    if (!isValidAuthenticatorCode(code)) {
      setDraftError('Enter a six-digit authenticator code or a 24-character recovery code.')
      return
    }
    setPending(true)
    setDraftError('')
    try {
      const result = await api.createStepUpGrant('message.broadcast', code)
      setStepUpGrant(result.grant)
      setAuthenticatorCode('')
    } catch (cause) {
      setDraftError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  async function sendAnnouncement() {
    if (!announcementDraft || !stepUpGrant || pending) return
    setPending(true)
    setDraftError('')
    setNotice('')
    try {
      const result = await api.sendAdminAnnouncement({
        audience: announcementDraft.audience,
        category: announcementDraft.category,
        subject: announcementDraft.subject,
        body: announcementDraft.body,
        stepUpGrant,
      })
      setNotice(`Announcement sent to ${result.recipientCount} recipients.`)
      setDraft(emptyDraft)
      setAnnouncementDraft(null)
      setRecipientCount(null)
      setStepUpGrant('')
      setReload((current) => current + 1)
      setSelectedAnnouncementId(result.announcementId)
    } catch (cause) {
      setDraftError(adminErrorMessage(cause))
      setStepUpGrant('')
    } finally {
      setPending(false)
    }
  }

  async function sendReply(event) {
    event.preventDefault()
    if (!selectedThreadId || !reply.trim() || pending) return
    setPending(true)
    setReplyError('')
    try {
      await api.replyToAdminMessageThread(selectedThreadId, reply)
      setReply('')
      setReload((current) => current + 1)
    } catch (cause) {
      setReplyError(cause.status === 429
        ? 'Please wait a moment before sending another reply.'
        : adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  async function archiveThread() {
    if (!selectedThreadId || pending || !window.confirm('Archive this support thread?')) return
    setPending(true)
    setError('')
    try {
      await api.archiveAdminMessageThread(selectedThreadId)
      setSelectedThreadId('')
      setReload((current) => current + 1)
    } catch (cause) {
      setError(adminErrorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="admin-messages">
      <div className="admin-toolbar">
        <div><p className="admin-eyebrow">Support</p><h1>Messages</h1></div>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}

      <section className="admin-card" aria-labelledby="new-message-title">
        <h2 id="new-message-title">New message</h2>
        <form className="admin-message-form" onSubmit={draft.type === 'direct' ? submitDirect : prepareAnnouncement}>
          <label>Type
            <select value={draft.type} onChange={(event) => updateDraft('type', event.target.value)}>
              <option value="direct">Direct support message</option>
              <option value="announcement">Announcement</option>
            </select>
          </label>
          {draft.type === 'direct' ? <>
            <label>Find a buyer or seller by name, email, or phone
              <input value={query} onChange={(event) => {
                setQuery(event.target.value)
                setRecipients([])
                setDraft((current) => ({ ...current, recipientId: '' }))
              }} minLength={2} maxLength={100} />
            </label>
            <button className="admin-button" type="button" onClick={searchRecipients} disabled={pending || query.trim().length < 2}>Search recipients</button>
            {recipientError && <p className="admin-error" role="alert">{recipientError}</p>}
            {recipients.length > 0 && <label>Recipient
              <select value={draft.recipientId} onChange={(event) => updateDraft('recipientId', event.target.value)} required>
                <option value="">Choose a recipient</option>
                {recipients.map((recipient) => (
                  <option key={recipient.userId} value={recipient.userId}>{recipient.displayName} · {recipient.role}</option>
                ))}
              </select>
            </label>}
            <label>Optional order reference (UUID)
              <input value={draft.orderId} onChange={(event) => updateDraft('orderId', event.target.value)} maxLength={36} />
            </label>
          </> : <>
            <label>Group
              <select value={draft.audience} onChange={(event) => updateDraft('audience', event.target.value)}>
                <option value="all_sellers">All sellers</option>
                <option value="all_buyers">All buyers</option>
                <option value="all_users">All users</option>
              </select>
            </label>
            <p className="admin-form-hint">Promotions go only to users who opted in. Announcements are in-app only and do not send email.</p>
          </>}
          <label>Category
            <select value={draft.category} onChange={(event) => updateDraft('category', event.target.value)}>
              <option value="service">Service</option>
              <option value="promotion">Promotion</option>
            </select>
          </label>
          <label>Subject
            <input value={draft.subject} onChange={(event) => updateDraft('subject', limitAdminMessageText(event.target.value, 120))} required />
          </label>
          <label>Message (plain text)
            <textarea value={draft.body} onChange={(event) => updateDraft('body', limitAdminMessageText(event.target.value, 2000))} required />
          </label>
          {draftError && <p className="admin-error" role="alert">{draftError}</p>}
          {draft.type === 'direct'
            ? <button className="admin-button admin-button-primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send direct message'}</button>
            : !announcementDraft
              ? <button className="admin-button admin-button-primary" type="submit" disabled={pending}>{pending ? 'Checking recipients…' : 'Review announcement'}</button>
              : <div className="admin-message-confirmation">
                <p role="status">This will reach {recipientCount} {announcementDraft.audience.replace('all_', '')}.</p>
                {!stepUpGrant ? <>
                  <label>Fresh authenticator code or recovery code
                    <input value={authenticatorCode} onChange={(event) => setAuthenticatorCode(event.target.value)} autoComplete="one-time-code" maxLength={29} />
                  </label>
                  <button className="admin-button" type="button" disabled={pending} onClick={authorizeAnnouncement}>Authorize broadcast</button>
                </> : <>
                  <p>Authenticator confirmed. Confirm to send this announcement.</p>
                  <button className="admin-button admin-button-primary" type="button" disabled={pending} onClick={sendAnnouncement}>Send to {recipientCount} recipients</button>
                </>}
                <button className="admin-button" type="button" disabled={pending} onClick={() => {
                  setAnnouncementDraft(null)
                  setRecipientCount(null)
                  setStepUpGrant('')
                  setAuthenticatorCode('')
                }}>Cancel</button>
              </div>}
        </form>
      </section>

      <div className="admin-message-columns">
        <section className="admin-card" aria-labelledby="message-history-title">
          <div className="admin-message-list-heading">
            <h2 id="message-history-title">Message history</h2>
            <label><input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} /> Include archived threads</label>
          </div>
          {loading ? <p role="status">Loading messages…</p> : <>
            <h3>Direct threads</h3>
            {inbox.threads.length === 0 ? <p className="admin-message-empty" role="status">No direct threads.</p> : <ul className="admin-message-list">
              {inbox.threads.map((thread) => (
                <li key={thread.id}>
                  <button type="button" onClick={() => {
                    setReplyError('')
                    setSelectedThreadId(thread.id)
                    setSelectedAnnouncementId('')
                  }}>
                    <strong>{thread.subject}</strong>
                    <span>{thread.recipientName} · {thread.recipientRole || 'unavailable'}</span>
                    {thread.lastMessageBody && <span>{thread.lastMessageBody}</span>}
                    <small>{thread.unreadCount ? `${thread.unreadCount} unread` : formatPakistanDateTime(thread.updatedAt)}</small>
                  </button>
                </li>
              ))}
            </ul>}
            <h3>Announcements</h3>
            {inbox.announcements.length === 0 ? <p className="admin-message-empty" role="status">No announcements sent.</p> : <ul className="admin-message-list">
              {inbox.announcements.map((announcement) => (
                <li key={announcement.id}>
                  <button type="button" onClick={() => {
                    setReplyError('')
                    setSelectedAnnouncementId(announcement.id)
                    setSelectedThreadId('')
                  }}>
                    <strong>{announcement.subject}</strong>
                    <span>{announcement.audience.replaceAll('_', ' ')} · {announcement.category}</span>
                    <small>{announcement.recipientCount} recipients · {formatPakistanDateTime(announcement.createdAt)}</small>
                  </button>
                </li>
              ))}
            </ul>}
          </>}
        </section>

        <section className="admin-card admin-message-detail" aria-label="Selected message">
          {selectedThreadId && threadDetails && <>
            <p className="admin-eyebrow">Direct support thread</p>
            <h2>{threadDetails.thread.subject}</h2>
            <p className="admin-message-thread-meta">
              {threadDetails.thread.recipientName} · {threadDetails.thread.recipientRole || 'account unavailable'}
              {' · '}{formatPakistanDateTime(threadDetails.thread.createdAt)}
              {' · '}{threadDetails.thread.archivedAt ? 'Archived' : 'Open'}
            </p>
            {threadDetails.thread.orderId && <p>Related order: <a className="admin-button" href={`/admin/orders/${encodeURIComponent(threadDetails.thread.orderId)}`}>{messageOrderLabel(threadDetails.thread.orderId)}</a></p>}
            <ol className="admin-thread-messages">
              {threadDetails.messages.map((item, index) => {
                const isTeamMessage = item.senderRole === 'admin'
                const previousIsTeamMessage = threadDetails.messages[index - 1]?.senderRole === 'admin'
                return <li key={item.id} className={isTeamMessage ? 'is-team' : 'is-own'}>
                  {(index === 0 || previousIsTeamMessage !== isTeamMessage) &&
                    <strong>{isTeamMessage ? 'Official Poshaak team' : threadDetails.thread.recipientName}</strong>}
                  <p>{item.body}</p>
                  <time dateTime={item.createdAt}>{formatPakistanDateTime(item.createdAt)}</time>
                </li>
              })}
            </ol>
            {!threadDetails.thread.archivedAt && <form onSubmit={sendReply} className="admin-message-form">
              <label>Reply
                <textarea value={reply} onChange={(event) => setReply(limitAdminMessageText(event.target.value, 2000))} rows={4} maxLength={4000} disabled={pending} required />
              </label>
              {replyError && <p className="admin-error" role="alert">{replyError}</p>}
              <button className="admin-button admin-button-primary" type="submit" aria-busy={pending} disabled={pending || !reply.trim()}>{pending ? 'Sending…' : 'Send reply'}</button>
            </form>}
            <button className="admin-button" type="button" onClick={archiveThread} disabled={pending || Boolean(threadDetails.thread.archivedAt)}>
              {threadDetails.thread.archivedAt ? 'Archived' : 'Archive thread'}
            </button>
          </>}
          {selectedAnnouncementId && announcementDetails && <>
            <p className="admin-eyebrow">Announcement</p>
            <h2>{announcementDetails.subject}</h2>
            <p>{announcementDetails.audience.replaceAll('_', ' ')} · {announcementDetails.category}</p>
            <p>{announcementDetails.recipientCount} recipients · {formatPakistanDateTime(announcementDetails.createdAt)}</p>
            <p className="admin-message-plain-text">{announcementDetails.body}</p>
          </>}
          {!selectedThreadId && !selectedAnnouncementId && <p className="admin-message-empty" role="status">Select a thread or announcement to view it.</p>}
        </section>
      </div>
    </section>
  )
}
