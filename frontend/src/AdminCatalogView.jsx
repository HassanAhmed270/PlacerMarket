import { useEffect, useState } from 'react'
import { api } from './lib/api.js'
import { adminErrorMessage } from './lib/admin.js'

export default function AdminCatalogView() {
  const [categories, setCategories] = useState([])
  const [categoryId, setCategoryId] = useState('')
  const [subCategories, setSubCategories] = useState([])
  const [sizeOptions, setSizeOptions] = useState({})
  const [state, setState] = useState('loading')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    api.getMainCategories().then((items) => {
      if (!active) return
      setCategories(items)
      setCategoryId(items[0]?.id || '')
      setState(items.length ? 'loading' : 'empty')
    }).catch((cause) => {
      if (!active) return
      setError(adminErrorMessage(cause))
      setState('error')
    })
    return () => { active = false }
  }, [retry])

  useEffect(() => {
    let active = true
    if (!categoryId) {
      return () => { active = false }
    }
    api.getSubCategories(categoryId).then(async (items) => {
      const options = await Promise.all(items.map(async (item) => [item.id, await api.getSizeOptions(item.id)]))
      if (!active) return
      setSubCategories(items)
      setSizeOptions(Object.fromEntries(options))
      setError('')
      setState(items.length ? 'ready' : 'empty')
    }).catch((cause) => {
      if (!active) return
      setError(adminErrorMessage(cause))
      setState('error')
    })
    return () => { active = false }
  }, [categoryId])

  return <section>
    <div className="admin-toolbar">
      <div><p className="admin-eyebrow">Catalog</p><h1>Categories &amp; sizes</h1></div>
      {categories.length > 0 && <label className="admin-filter">Main category
        <select value={categoryId} onChange={(event) => { setState('loading'); setCategoryId(event.target.value) }}>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </label>}
    </div>
    <p>This view is read-only. Catalog changes are not available in the Admin UI.</p>
    {state === 'loading' && <p role="status">Loading catalog…</p>}
    {state === 'error' && <><p className="admin-error" role="alert">{error}</p><button className="admin-button" type="button" onClick={() => { setState('loading'); setRetry((value) => value + 1) }}>Retry</button></>}
    {state === 'empty' && <p role="status">No categories or sub-categories were found.</p>}
    {state === 'ready' && <div className="admin-list">{subCategories.map((subCategory) => {
      const sizeResult = sizeOptions[subCategory.id]
      return <article className="admin-card admin-row" key={subCategory.id}>
        <h2>{subCategory.name}</h2>
        <p><strong>Size system:</strong> {sizeResult?.sizeSystem || subCategory.sizeSystem || 'Unavailable'}</p>
        <p><strong>Size options:</strong> {sizeResult?.options?.length ? sizeResult.options.map((option) => option.label).join(', ') : 'None'}</p>
      </article>
    })}</div>}
  </section>
}
