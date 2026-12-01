'use client'

// React Imports
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

// MUI Imports
import Alert from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import CardHeader from '@mui/material/CardHeader'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import Snackbar from '@mui/material/Snackbar'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'

// Component Imports
import CustomTextField from '@core/components/mui/TextField'

// Style Imports
import tableStyles from '@core/styles/table.module.css'

/**
 * The Trackvid-CMS desktop app's release policies — one per SYSTEM.
 *
 * SYSTEMS. A release is no longer one object for the whole estate. There is:
 *
 *   Windows (default)    `appsettings.cmsApp`, read and written through
 *                        /api/cms/app-release. Served to the app at the public
 *                        `/cms/version`. Carries the extra latest.yml / backend
 *                        source fields edited in the advanced card.
 *   named systems        e.g. `mac-m3-pro`, `mac-air-m5`, read through
 *                        /api/cms/app-release/targets and written through
 *                        /api/cms/app-release/targets/<name>. Each has only a
 *                        version, a force flag and a download link, and is
 *                        served at the public `/cms/version/<name>`. A build
 *                        picks its system at BUILD time via
 *                        MAIN_VITE_UPDATE_CHANNEL=<name>.
 *
 * Neither is per-company: every installed copy on a system polls its endpoint
 * on launch and compares what it finds against its own build number. The
 * table at the top lists every system; the card below it is the Windows
 * policy's full form, including the feed fields only old Windows builds need.
 *
 * WHAT THE APP ACTUALLY DOES WITH IT, since that is what makes this page
 * dangerous and decides every rule below:
 *
 *   versionName          the build the system should be on. The app treats
 *                        anything older as out of date.
 *   isForceFullyUpdate   when on, an out-of-date machine gets a BLOCKING
 *                        screen. It outranks the login screen and there is no
 *                        way past it — the app cannot be used until it updates.
 *   link                 the installer the system downloads and installs
 *                        automatically (Windows .exe; Mac .zip or .dmg).
 *   ymlLink              (Windows only) the latest.yml feed that Windows builds
 *                        0.0.20 and older read.
 *   ymlLinkForBackend /  (Windows only) where the BACKEND proxies `latest.yml` /
 *   cmsLinkForBackend    the installer from (a Drive share or direct https URL).
 *                        Never sent to the app; empty serves BE's `cmsapp/`.
 *
 * THREE THINGS ARE EASY TO GET WRONG HERE, so the forms guard each:
 *
 * 1. A VERSION THE APP CANNOT PARSE IS A SILENT DEAD END. The app compares
 *    with a strict three-part `x.y.z` parse, and anything it cannot read
 *    compares EQUAL — deliberately, so a malformed value can never nag the
 *    whole estate. The effect is that "0.2" or "1.2.3.4" saves happily and
 *    then does nothing at all, for ever, with no error anywhere. The backend's
 *    own check is looser than the app's, so this form is the strict one.
 *
 * 2. FORCING ONLY BITES ON MACHINES BELOW `versionName`. The app enforces
 *    `mandatory && versionName is newer than mine`, so a forced policy set to
 *    a version at or below what a machine runs is a no-op there. Useful — it
 *    is what stops a force from locking out the very build you just shipped —
 *    but it means "nothing happened" is not proof the policy is wrong.
 *
 * 3. A FORCED POLICY POINTING AT A BUILD THAT DOES NOT EXIST LOCKS EVERYONE
 *    OUT. Hence the confirmation step: turning the block on is not something
 *    to do by nudging a switch.
 *
 * The Windows PUT overwrites `ymlLink` (and the backend sources) from its body,
 * so the table's Edit dialog sends the SAVED values of those fields back
 * unchanged — and is disabled while the Windows policy has failed to load,
 * because then there is no saved value to send back.
 */

type Toast = { severity: 'success' | 'error' | 'warning' | 'info'; message: string }

type Policy = {
  versionName: string
  isForceFullyUpdate: boolean
  link: string
  /** Absolute URL of the release manifest — the latest.yml beside the installer. */
  ymlLink: string
  /** Where BE proxies latest.yml from — a Drive share or a direct https URL. */
  ymlLinkForBackend: string
  /** Where BE proxies the installer from. Its bytes must match the yml's sha512/size. */
  cmsLinkForBackend: string
  updatedAt?: string
}

/** A named per-system release, e.g. `mac-m3-pro`. */
type Target = {
  name: string
  versionName: string
  isForceFullyUpdate: boolean
  link: string
  updatedAt?: string
}

/** One table row. `isDefault` is the Windows policy. */
type Row = Target & { isDefault: boolean }

type Editor = {
  mode: 'add' | 'edit'
  isDefault: boolean
  name: string
  versionName: string
  isForceFullyUpdate: boolean
  link: string
  /** The row as loaded, to tell whether an edit changed anything. */
  original: Row | null
}

const emptyPolicy = (): Policy => ({
  versionName: '',
  isForceFullyUpdate: false,
  link: '',
  ymlLink: '',
  ymlLinkForBackend: '',
  cmsLinkForBackend: ''
})

/**
 * Exactly what the desktop app's own parser accepts: three numeric parts, with
 * an optional pre-release tag. Tighter than the backend on purpose — see (1).
 */
const APP_PARSEABLE_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

/** The backend's rule for a system name: a lowercase slug, 1–40 characters. */
const TARGET_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

const WINDOWS_LABEL = 'Windows (default)'

const versionErrorOf = (value: string) =>
  value === '' || APP_PARSEABLE_VERSION.test(value)
    ? null
    : 'Use three parts — 0.1.17. The app ignores anything else without reporting an error.'

const linkErrorOf = (value: string) =>
  value === '' || /^https?:\/\//i.test(value) ? null : 'Must start with http:// or https://'

const UPDATED_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})

/** `27 Nov 2026, 18:46`, or an em dash when absent/unparseable. */
const formatUpdated = (value?: string) => {
  if (!value) return '—'

  const date = new Date(value)

  return Number.isNaN(date.getTime()) ? '—' : UPDATED_FORMAT.format(date)
}

/** Defensive read of the targets list — a malformed entry is dropped, not rendered. */
const normalizeTargets = (data: unknown): Target[] =>
  Array.isArray(data)
    ? data
        .filter((t): t is Record<string, any> => Boolean(t) && typeof t.name === 'string' && t.name !== '')
        .map(t => ({
          name: t.name as string,
          versionName: typeof t.versionName === 'string' ? t.versionName : '',
          isForceFullyUpdate: t.isForceFullyUpdate === true,
          link: typeof t.link === 'string' ? t.link : '',
          updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : undefined
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : []

/** The public endpoint a build reads. Only a hint, so a missing env var degrades to a placeholder. */
const publicVersionUrl = (name: string | null) => {
  const base = (process.env.NEXT_PUBLIC_TRACKVID_API_URL || 'https://<api-host>/api').replace(/\/$/, '')

  return name === null ? `${base}/cms/version` : `${base}/cms/version/${name || '<name>'}`
}

const CmsAppRelease = () => {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Policy>(emptyPolicy())
  const [versionName, setVersionName] = useState('')
  const [isForceFullyUpdate, setIsForceFullyUpdate] = useState(false)
  const [link, setLink] = useState('')
  const [ymlLink, setYmlLink] = useState('')
  const [ymlLinkForBackend, setYmlLinkForBackend] = useState('')
  const [cmsLinkForBackend, setCmsLinkForBackend] = useState('')
  const [saving, setSaving] = useState(false)

  /** Which save the force confirmation is guarding: the advanced card, or the Edit dialog. */
  const [confirm, setConfirm] = useState<'advanced' | 'editor' | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)

  const [targets, setTargets] = useState<Target[]>([])
  const [targetsLoading, setTargetsLoading] = useState(true)
  const [targetsError, setTargetsError] = useState<string | null>(null)

  // Bumped by every load AND every write that returns the list, so a slow
  // refresh that started before a save cannot overwrite the saved result.
  const targetsSeq = useRef(0)

  const [editor, setEditor] = useState<Editor | null>(null)
  const [editorSaving, setEditorSaving] = useState(false)

  const [deleting, setDeleting] = useState<Row | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  const apply = useCallback((policy: Policy) => {
    setSaved(policy)
    setVersionName(policy.versionName ?? '')
    setIsForceFullyUpdate(policy.isForceFullyUpdate === true)
    setLink(policy.link ?? '')
    setYmlLink(policy.ymlLink ?? '')
    setYmlLinkForBackend(policy.ymlLinkForBackend ?? '')
    setCmsLinkForBackend(policy.cmsLinkForBackend ?? '')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/cms/app-release', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      })
      const json = await res.json().catch(() => null)

      if (!res.ok || !json?.isSuccess) {
        setError(json?.displayMessage || json?.message || `Request failed (${res.status})`)

        return
      }

      apply((json?.data ?? emptyPolicy()) as Policy)
    } catch (err: any) {
      setError(err?.message || 'Failed to load the release policy')
    } finally {
      setLoading(false)
    }
  }, [apply])

  const loadTargets = useCallback(async () => {
    const seq = ++targetsSeq.current

    setTargetsLoading(true)
    setTargetsError(null)

    try {
      const res = await fetch('/api/cms/app-release/targets', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      })
      const json = await res.json().catch(() => null)

      if (seq !== targetsSeq.current) return

      if (!res.ok || !json?.isSuccess) {
        setTargetsError(json?.displayMessage || json?.message || `Request failed (${res.status})`)

        return
      }

      setTargets(normalizeTargets(json?.data))
    } catch (err: any) {
      if (seq === targetsSeq.current) setTargetsError(err?.message || 'Failed to load the systems')
    } finally {
      if (seq === targetsSeq.current) setTargetsLoading(false)
    }
  }, [])

  /** A write answered with the full list: take it, and retire any refresh in flight. */
  const takeTargets = useCallback((data: unknown) => {
    targetsSeq.current++
    setTargets(normalizeTargets(data))
    setTargetsLoading(false)
    setTargetsError(null)
  }, [])

  const refreshAll = useCallback(() => {
    void load()
    void loadTargets()
  }, [load, loadTargets])

  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  const trimmedVersion = versionName.trim()
  const trimmedLink = link.trim()
  const trimmedYml = ymlLink.trim()
  const trimmedYmlForBackend = ymlLinkForBackend.trim()
  const trimmedCmsForBackend = cmsLinkForBackend.trim()

  const versionError = useMemo(() => versionErrorOf(trimmedVersion), [trimmedVersion])

  const linkError = useMemo(() => linkErrorOf(trimmedLink), [trimmedLink])

  const ymlError = useMemo(() => {
    if (trimmedYml === '') return null
    if (/^https?:\/\/\S+\.ya?ml$/i.test(trimmedYml)) return null

    // electron-updater asks the DIRECTORY this sits in for `<channel>.yml`, so a
    // share page or a folder cannot work however valid the URL looks — and the
    // failure lands on machines nobody can reach to correct.
    return 'Must point straight at latest.yml — not a folder or a share page'
  }, [trimmedYml])

  // A Drive share page is fine for these two — the backend resolves it to a
  // direct download — so only the scheme is checked, matching BE.
  const backendSourceError = (value: string) =>
    value === '' || /^https?:\/\/\S+$/i.test(value) ? null : 'Must start with http:// or https://'

  const ymlForBackendError = backendSourceError(trimmedYmlForBackend)
  const cmsForBackendError = backendSourceError(trimmedCmsForBackend)

  // The backend refuses this too; catching it here explains it in place rather
  // than as a failed save.
  const forceWithoutVersion = isForceFullyUpdate && trimmedVersion === ''

  const dirty = useMemo(
    () =>
      trimmedVersion !== saved.versionName ||
      isForceFullyUpdate !== saved.isForceFullyUpdate ||
      trimmedLink !== saved.link ||
      trimmedYml !== saved.ymlLink ||
      trimmedYmlForBackend !== (saved.ymlLinkForBackend ?? '') ||
      trimmedCmsForBackend !== (saved.cmsLinkForBackend ?? ''),
    [trimmedVersion, trimmedLink, trimmedYml, trimmedYmlForBackend, trimmedCmsForBackend, isForceFullyUpdate, saved]
  )

  const canSave =
    dirty &&
    !saving &&
    !versionError &&
    !linkError &&
    !ymlError &&
    !ymlForBackendError &&
    !cmsForBackendError &&
    !forceWithoutVersion

  const submit = useCallback(async () => {
    setSaving(true)

    try {
      const res = await fetch('/api/cms/app-release', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          versionName: trimmedVersion,
          isForceFullyUpdate,
          link: trimmedLink,
          ymlLink: trimmedYml,
          ymlLinkForBackend: trimmedYmlForBackend,
          cmsLinkForBackend: trimmedCmsForBackend
        })
      })
      const json = await res.json().catch(() => null)

      if (!res.ok || !json?.isSuccess) {
        setToast({
          severity: 'error',
          message: json?.displayMessage || json?.message || `Save failed (${res.status})`
        })

        return
      }

      const next = (json?.data ?? emptyPolicy()) as Policy

      apply(next)
      setToast({
        severity: next.isForceFullyUpdate ? 'warning' : 'success',
        message: next.versionName
          ? next.isForceFullyUpdate
            ? `Saved. Machines below ${next.versionName} are now blocked until they update.`
            : `Saved. ${next.versionName} is offered to machines running anything older.`
          : 'Saved. No version is set, so nothing is enforced.'
      })
    } catch (err: any) {
      setToast({ severity: 'error', message: err?.message || 'Save failed' })
    } finally {
      setSaving(false)
      setConfirm(null)
    }
  }, [trimmedVersion, trimmedLink, trimmedYml, trimmedYmlForBackend, trimmedCmsForBackend, isForceFullyUpdate, apply])

  // Every save that leaves the block ON is confirmed, not only the one that
  // turns it on: changing the version under a live force is the same act with
  // the same blast radius.
  const save = useCallback(() => {
    if (isForceFullyUpdate) {
      setConfirm('advanced')

      return
    }

    void submit()
  }, [isForceFullyUpdate, submit])

  const reset = () => apply(saved)

  // ── The systems table ────────────────────────────────────────────────────

  const rows = useMemo<Row[]>(
    () => [
      {
        name: WINDOWS_LABEL,
        versionName: saved.versionName ?? '',
        isForceFullyUpdate: saved.isForceFullyUpdate === true,
        link: saved.link ?? '',
        updatedAt: saved.updatedAt,
        isDefault: true
      },
      ...targets.map(t => ({ ...t, isDefault: false }))
    ],
    [saved, targets]
  )

  const openAdd = () =>
    setEditor({
      mode: 'add',
      isDefault: false,
      name: '',
      versionName: '',
      isForceFullyUpdate: false,
      link: '',
      original: null
    })

  const openEdit = (row: Row) =>
    setEditor({
      mode: 'edit',
      isDefault: row.isDefault,
      name: row.isDefault ? '' : row.name,
      versionName: row.versionName,
      isForceFullyUpdate: row.isForceFullyUpdate,
      link: row.link,
      original: row
    })

  const edName = editor?.name.trim() ?? ''
  const edVersion = editor?.versionName.trim() ?? ''
  const edLink = editor?.link.trim() ?? ''
  const edForce = editor?.isForceFullyUpdate === true
  const edLabel = editor?.isDefault ? 'Windows' : edName

  const edNameError = useMemo(() => {
    if (!editor || editor.mode !== 'add' || edName === '') return null
    if (!TARGET_NAME.test(edName))
      return 'Lowercase letters, digits and dashes only, starting with a letter or digit (max 40).'
    if (targets.some(t => t.name === edName)) return 'A system with this name already exists — edit it instead.'

    return null
  }, [editor, edName, targets])

  const edVersionError = versionErrorOf(edVersion)
  const edLinkError = linkErrorOf(edLink)
  const edForceWithoutVersion = edForce && edVersion === ''

  const edChanged =
    !editor?.original ||
    edVersion !== editor.original.versionName ||
    edLink !== editor.original.link ||
    edForce !== editor.original.isForceFullyUpdate

  const canSaveEditor =
    Boolean(editor) &&
    !editorSaving &&
    (editor?.mode !== 'add' || (edName !== '' && !edNameError)) &&
    !edVersionError &&
    !edLinkError &&
    !edForceWithoutVersion &&
    edChanged

  const submitEditor = useCallback(async () => {
    if (!editor) return

    setEditorSaving(true)

    try {
      const res = editor.isDefault
        ? await fetch('/api/cms/app-release', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },

            // The Windows PUT overwrites ymlLink and the backend sources from the
            // body, so the SAVED values go back unchanged — never the advanced
            // card's unsaved edits, and never empty.
            body: JSON.stringify({
              versionName: edVersion,
              isForceFullyUpdate: edForce,
              link: edLink,
              ymlLink: saved.ymlLink ?? '',
              ymlLinkForBackend: saved.ymlLinkForBackend ?? '',
              cmsLinkForBackend: saved.cmsLinkForBackend ?? ''
            })
          })
        : await fetch(`/api/cms/app-release/targets/${encodeURIComponent(edName)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ versionName: edVersion, isForceFullyUpdate: edForce, link: edLink })
          })
      const json = await res.json().catch(() => null)

      if (!res.ok || !json?.isSuccess) {
        setToast({
          severity: 'error',
          message: json?.displayMessage || json?.message || `Save failed (${res.status})`
        })

        return
      }

      if (editor.isDefault) apply((json?.data ?? emptyPolicy()) as Policy)
      else takeTargets(json?.data)

      setToast({
        severity: edForce ? 'warning' : 'success',
        message: edVersion
          ? edForce
            ? `Saved ${edLabel}. Machines below ${edVersion} are now blocked until they update.`
            : `Saved ${edLabel}. ${edVersion} is offered to machines running anything older.`
          : `Saved ${edLabel}. No version is set, so nothing is enforced.`
      })
      setEditor(null)
    } catch (err: any) {
      setToast({ severity: 'error', message: err?.message || 'Save failed' })
    } finally {
      setEditorSaving(false)
      setConfirm(null)
    }
  }, [editor, edVersion, edForce, edLink, edName, edLabel, saved, apply, takeTargets])

  // Same rule as the advanced card: any save that leaves the block ON is confirmed.
  const saveEditor = () => {
    if (edForce) {
      setConfirm('editor')

      return
    }

    void submitEditor()
  }

  const confirmDelete = useCallback(async () => {
    if (!deleting || deleting.isDefault) return

    setDeleteBusy(true)

    try {
      const res = await fetch(`/api/cms/app-release/targets/${encodeURIComponent(deleting.name)}`, {
        method: 'DELETE',
        headers: { Accept: 'application/json' }
      })
      const json = await res.json().catch(() => null)

      if (!res.ok || !json?.isSuccess) {
        setToast({
          severity: 'error',
          message: json?.displayMessage || json?.message || `Delete failed (${res.status})`
        })

        return
      }

      takeTargets(json?.data)
      setToast({ severity: 'success', message: `Removed ${deleting.name}. Machines on it no longer receive updates.` })
      setDeleting(null)
    } catch (err: any) {
      setToast({ severity: 'error', message: err?.message || 'Delete failed' })
    } finally {
      setDeleteBusy(false)
    }
  }, [deleting, takeTargets])

  const confirmBusy = saving || editorSaving

  // Without the list, a duplicate name cannot be caught and the PUT would
  // silently replace an existing system.
  const addDisabled = targetsLoading || Boolean(targetsError)

  // The Windows save sends back the saved feed fields; with no saved policy
  // loaded it would blank them.
  const windowsEditDisabled = loading || Boolean(error)
  const confirmVersion = confirm === 'editor' ? edVersion : trimmedVersion
  const confirmScope = confirm === 'editor' ? edLabel : 'Windows'

  return (
    <>
      <Card className='mbe-6'>
        <CardHeader
          title='Desktop App Releases'
          subheader='The build each system should be on. One policy per system for the whole estate — this is not per-company.'
          action={
            <div className='flex items-center gap-2'>
              <Button
                size='small'
                variant='outlined'
                color='secondary'
                startIcon={<i className='tabler-refresh' />}
                disabled={loading || targetsLoading}
                onClick={refreshAll}
              >
                Refresh
              </Button>
              <Button
                size='small'
                variant='contained'
                startIcon={<i className='tabler-plus' />}
                disabled={addDisabled}
                onClick={openAdd}
              >
                Add system
              </Button>
            </div>
          }
        />

        {(error || targetsError) && (
          <CardContent className='flex flex-col gap-2 pbs-0'>
            {error && <Alert severity='error'>Windows release: {error}</Alert>}
            {targetsError && <Alert severity='error'>Systems: {targetsError}</Alert>}
          </CardContent>
        )}

        <div className='overflow-x-auto'>
          <table className={tableStyles.table}>
            <thead>
              <tr>
                <th>Software</th>
                <th>Version</th>
                <th>Download link</th>
                <th>Updated</th>
                <th>
                  <span className='sr-only'>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const rowLoading = row.isDefault && loading

                // Only http(s) becomes a clickable href — nothing else reaches <a>.
                const safeLink = /^https?:\/\//i.test(row.link) ? row.link : null

                return (
                  <tr key={row.isDefault ? '__windows__' : row.name}>
                    <td>
                      <Typography color='text.primary' className='font-medium'>
                        {row.name}
                      </Typography>
                    </td>
                    <td>
                      {rowLoading ? (
                        <CircularProgress size={16} />
                      ) : (
                        <div className='flex items-center gap-2'>
                          {row.versionName ? (
                            <Chip size='small' variant='tonal' color='primary' label={`v${row.versionName}`} />
                          ) : (
                            <Typography color='text.disabled'>—</Typography>
                          )}
                          {row.isForceFullyUpdate && <Chip size='small' variant='tonal' color='error' label='Forced' />}
                        </div>
                      )}
                    </td>
                    <td>
                      {rowLoading ? null : safeLink ? (
                        <Typography
                          component='a'
                          href={safeLink}
                          target='_blank'
                          rel='noopener noreferrer'
                          title={safeLink}
                          color='primary.main'
                          className='block truncate max-is-[280px] hover:underline'
                        >
                          {safeLink}
                        </Typography>
                      ) : (
                        <Typography
                          color='text.disabled'
                          title={row.link || undefined}
                          className='truncate max-is-[280px]'
                        >
                          {row.link ? row.link : '—'}
                        </Typography>
                      )}
                    </td>
                    <td>{rowLoading ? null : formatUpdated(row.updatedAt)}</td>
                    <td>
                      <div className='flex items-center justify-end gap-2'>
                        <Button
                          size='small'
                          variant='outlined'
                          color='secondary'
                          startIcon={<i className='tabler-pencil' />}
                          disabled={row.isDefault && windowsEditDisabled}
                          onClick={() => openEdit(row)}
                        >
                          Edit
                        </Button>
                        {!row.isDefault && (
                          <Button
                            size='small'
                            variant='outlined'
                            color='error'
                            startIcon={<i className='tabler-trash' />}
                            onClick={() => setDeleting(row)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}

              {targetsLoading && targets.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <div className='flex justify-center py-2'>
                      <CircularProgress size={20} />
                    </div>
                  </td>
                </tr>
              )}

              {!targetsLoading && !targetsError && targets.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <Typography variant='body2' color='text.secondary' className='text-center py-2 whitespace-normal'>
                      No other systems yet. Add one for each build (e.g. a Mac) that updates from its own channel.
                    </Typography>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader
          title='Windows — advanced feed settings'
          subheader='The latest.yml fields are only needed for Windows builds 0.0.20 and older.'
          action={
            <Button
              size='small'
              variant='outlined'
              color='secondary'
              startIcon={<i className='tabler-refresh' />}
              disabled={loading}
              onClick={load}
            >
              Refresh
            </Button>
          }
        />
        <Divider />
        <CardContent>
          {error && (
            <Alert severity='error' className='mbe-4'>
              {error}
            </Alert>
          )}

          {loading ? (
            <div className='flex justify-center py-6'>
              <CircularProgress size={22} />
            </div>
          ) : (
            <div className='flex flex-col gap-4'>
              <div className='max-is-[360px]'>
                <CustomTextField
                  fullWidth
                  label='Version'
                  placeholder='0.1.17'
                  value={versionName}
                  disabled={saving}
                  error={Boolean(versionError)}
                  onChange={e => setVersionName(e.target.value)}
                  helperText={
                    versionError ??
                    'Leave empty for no policy. An app on an older build is told an update is available.'
                  }
                />
              </div>

              <FormControlLabel
                control={
                  <Switch
                    checked={isForceFullyUpdate}
                    disabled={saving}
                    onChange={e => setIsForceFullyUpdate(e.target.checked)}
                  />
                }
                label={
                  <div className='flex flex-col gap-0.5'>
                    <Typography color='text.primary'>Make the update compulsory</Typography>
                    <Typography variant='caption' color='text.secondary'>
                      An out-of-date machine gets a blocking screen instead of the app. It comes before the login
                      screen and cannot be dismissed.
                    </Typography>
                  </div>
                }
                sx={{ m: 0, alignItems: 'flex-start' }}
              />

              {forceWithoutVersion && (
                <Alert severity='error'>Set the version first — there is nothing to enforce without one.</Alert>
              )}

              {isForceFullyUpdate && !forceWithoutVersion && (
                <Alert severity='warning'>
                  <AlertTitle>This locks people out of the app</AlertTitle>
                  Anything below {trimmedVersion} stops working until it updates. Check that {trimmedVersion} has
                  actually been published to the update feed — a forced version that was never released blocks the
                  whole estate with no way back in.
                </Alert>
              )}

              <div className='max-is-[520px]'>
                <CustomTextField
                  fullWidth
                  label='Manifest (latest.yml) link'
                  placeholder='https://…/latest.yml'
                  value={ymlLink}
                  disabled={saving}
                  error={Boolean(ymlError)}
                  onChange={e => setYmlLink(e.target.value)}
                  helperText={
                    ymlError ??
                    'Where the app reads the release from. Its FOLDER must also hold the installer named inside it. Leave empty and each machine uses the feed baked in when it was built.'
                  }
                />
              </div>

              <div className='max-is-[520px]'>
                <CustomTextField
                  fullWidth
                  label='Download link'
                  placeholder='https://…'
                  value={link}
                  disabled={saving}
                  error={Boolean(linkError)}
                  onChange={e => setLink(e.target.value)}
                  helperText={
                    linkError ??
                    'Optional fallback for a machine whose automatic update failed. Stored and served; the app updates itself from its own feed.'
                  }
                />
              </div>

              <Divider />

              <div className='flex flex-col gap-0.5'>
                <Typography color='text.primary'>Backend file source</Typography>
                <Typography variant='caption' color='text.secondary'>
                  Where the backend fetches the files it serves at /latest.yml and /&lt;installer&gt;.exe. A Google Drive
                  share link works here. Leave empty to serve them from the backend&apos;s own cmsapp folder.
                </Typography>
              </div>

              <div className='max-is-[520px]'>
                <CustomTextField
                  fullWidth
                  label='Manifest (latest.yml) source for backend'
                  placeholder='https://drive.google.com/file/d/…/view'
                  value={ymlLinkForBackend}
                  disabled={saving}
                  error={Boolean(ymlForBackendError)}
                  onChange={e => setYmlLinkForBackend(e.target.value)}
                  helperText={ymlForBackendError ?? 'Never sent to the app — only the backend reads it.'}
                />
              </div>

              <div className='max-is-[520px]'>
                <CustomTextField
                  fullWidth
                  label='Installer (.exe) source for backend'
                  placeholder='https://drive.google.com/file/d/…/view'
                  value={cmsLinkForBackend}
                  disabled={saving}
                  error={Boolean(cmsForBackendError)}
                  onChange={e => setCmsLinkForBackend(e.target.value)}
                  helperText={
                    cmsForBackendError ??
                    'Must be the exact build the manifest describes — its sha512 and size are checked on install.'
                  }
                />
              </div>

              <div className='flex items-center gap-2'>
                <Button
                  variant='contained'
                  color={isForceFullyUpdate ? 'error' : 'primary'}
                  disabled={!canSave}
                  onClick={save}
                  startIcon={
                    saving ? <CircularProgress size={14} color='inherit' /> : <i className='tabler-device-floppy' />
                  }
                >
                  Save
                </Button>
                <Button variant='outlined' color='secondary' disabled={!dirty || saving} onClick={reset}>
                  Reset
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit a system */}
      <Dialog open={Boolean(editor)} onClose={() => !editorSaving && setEditor(null)} maxWidth='sm' fullWidth>
        <DialogTitle>
          {editor?.mode === 'add' ? 'Add system' : `Edit ${editor?.isDefault ? 'Windows' : edName}`}
        </DialogTitle>
        <DialogContent>
          {editor && (
            <div className='flex flex-col gap-4 pbs-2'>
              <CustomTextField
                fullWidth
                label='Name'
                placeholder='mac-m3-pro'
                value={editor.isDefault ? WINDOWS_LABEL : editor.name}
                disabled={editor.mode !== 'add' || editorSaving}
                error={Boolean(edNameError)}
                onChange={e => setEditor({ ...editor, name: e.target.value })}
                helperText={
                  edNameError ??
                  (editor.mode === 'add'
                    ? 'Lowercase letters, digits and dashes, e.g. mac-m3-pro. Cannot be changed later.'
                    : undefined)
                }
              />

              <Typography variant='caption' color='text.secondary' className='break-all'>
                {editor.isDefault ? (
                  <>
                    Windows builds read {publicVersionUrl(null)} — the default when MAIN_VITE_UPDATE_CHANNEL is not
                    set.
                  </>
                ) : (
                  <>
                    This build reads {publicVersionUrl(edName)} — set MAIN_VITE_UPDATE_CHANNEL={edName || '<name>'}{' '}
                    when building it.
                  </>
                )}
              </Typography>

              <CustomTextField
                fullWidth
                label='Version'
                placeholder='0.1.17'
                value={editor.versionName}
                disabled={editorSaving}
                error={Boolean(edVersionError)}
                onChange={e => setEditor({ ...editor, versionName: e.target.value })}
                helperText={
                  edVersionError ??
                  'Leave empty for no policy. An app on an older build is told an update is available.'
                }
              />

              <CustomTextField
                fullWidth
                label='Download link'
                placeholder='https://…'
                value={editor.link}
                disabled={editorSaving}
                error={Boolean(edLinkError)}
                onChange={e => setEditor({ ...editor, link: e.target.value })}
                helperText={
                  edLinkError ??
                  'The installer this system downloads and installs automatically: Windows .exe; Mac .zip (preferred) or .dmg. Must be https for automatic install. The version here must equal the version inside that build.'
                }
              />

              <FormControlLabel
                control={
                  <Switch
                    checked={editor.isForceFullyUpdate}
                    disabled={editorSaving}
                    onChange={e => setEditor({ ...editor, isForceFullyUpdate: e.target.checked })}
                  />
                }
                label={
                  <div className='flex flex-col gap-0.5'>
                    <Typography color='text.primary'>Make the update compulsory</Typography>
                    <Typography variant='caption' color='text.secondary'>
                      An out-of-date machine gets a blocking screen instead of the app. It comes before the login
                      screen and cannot be dismissed.
                    </Typography>
                  </div>
                }
                sx={{ m: 0, alignItems: 'flex-start' }}
              />

              {edForceWithoutVersion && (
                <Alert severity='error'>Set the version first — there is nothing to enforce without one.</Alert>
              )}

              {edForce && !edForceWithoutVersion && (
                <Alert severity='warning'>
                  <AlertTitle>This locks people out of the app</AlertTitle>
                  Anything on {edLabel || 'this system'} below {edVersion} stops working until it updates. Check that{' '}
                  {edVersion} has actually been published — a forced version that was never released blocks every
                  machine on it with no way back in.
                </Alert>
              )}

              {editor.isDefault && dirty && (
                <Alert severity='info'>
                  Saving here replaces the unsaved changes in the Windows advanced card below.
                </Alert>
              )}
            </div>
          )}
        </DialogContent>
        <DialogActions>
          <Button color='secondary' disabled={editorSaving} onClick={() => setEditor(null)}>
            Cancel
          </Button>
          <Button
            variant='contained'
            color={edForce ? 'error' : 'primary'}
            disabled={!canSaveEditor}
            onClick={saveEditor}
            startIcon={
              editorSaving ? <CircularProgress size={14} color='inherit' /> : <i className='tabler-device-floppy' />
            }
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>

      {/* Forced-update confirmation — guards both the advanced card and the Edit dialog */}
      <Dialog open={confirm !== null} onClose={() => !confirmBusy && setConfirm(null)} maxWidth='xs' fullWidth>
        <DialogTitle>
          Block every {confirmScope} machine below {confirmVersion}?
        </DialogTitle>
        <DialogContent>
          <DialogContentText component='div'>
            <p className='mbe-3'>
              Every Trackvid-CMS installation on {confirmScope} running an older build will show a blocking screen on
              its next check and cannot be used until it updates.
            </p>
            <p>
              Confirm {confirmVersion} is published and installable before continuing. If it is not, nobody can get
              back into the app.
            </p>
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color='secondary' disabled={confirmBusy} onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            variant='contained'
            color='error'
            disabled={confirmBusy}
            onClick={() => void (confirm === 'editor' ? submitEditor() : submit())}
            startIcon={confirmBusy ? <CircularProgress size={14} color='inherit' /> : undefined}
          >
            Block older builds
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete a system */}
      <Dialog open={Boolean(deleting)} onClose={() => !deleteBusy && setDeleting(null)} maxWidth='xs' fullWidth>
        <DialogTitle>Delete {deleting?.name}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Machines on {deleting?.name} will stop receiving updates. Builds made with MAIN_VITE_UPDATE_CHANNEL=
            {deleting?.name} find no release until it is added again.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color='secondary' disabled={deleteBusy} onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button
            variant='contained'
            color='error'
            disabled={deleteBusy}
            onClick={() => void confirmDelete()}
            startIcon={deleteBusy ? <CircularProgress size={14} color='inherit' /> : <i className='tabler-trash' />}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={6000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        {toast ? (
          <Alert severity={toast.severity} onClose={() => setToast(null)} sx={{ width: '100%' }}>
            {toast.message}
          </Alert>
        ) : undefined}
      </Snackbar>
    </>
  )
}

export default CmsAppRelease
