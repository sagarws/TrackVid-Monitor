// Proxy for ONE named desktop-app release (a system such as `mac-m3-pro`).
//
// PUT    → BE PUT    /cms/app-release/targets/:name   { versionName, isForceFullyUpdate, link }  (create or replace)
// DELETE → BE DELETE /cms/app-release/targets/:name
//
// Both answer with the full list: { isSuccess, data: [...] }.
//
// Same pattern as ../../route.ts: the SystemAdmin token comes off the NextAuth
// session server-side and never reaches the browser. The name is
// encodeURIComponent'd so a stray `/` or `..` cannot address another BE route;
// the backend enforces the real slug rule.

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'

import { authOptions } from '@/libs/auth'

type Context = { params: Promise<{ name: string }> }

const upstream = (name: string) => {
  const base = process.env.TRACKVID_API_URL

  if (!base) return null

  return `${base.replace(/\/$/, '')}/cms/app-release/targets/${encodeURIComponent(name)}`
}

const notSignedIn = () =>
  NextResponse.json(
    { isSuccess: false, message: 'Not signed in', displayMessage: 'Session expired — please sign in again.' },
    { status: 401 }
  )

const notConfigured = () =>
  NextResponse.json({ isSuccess: false, message: 'TRACKVID_API_URL not configured' }, { status: 500 })

export async function PUT(req: Request, { params }: Context) {
  const session = await getServerSession(authOptions)
  const accessToken = session?.accessToken

  if (!accessToken) return notSignedIn()

  const { name } = await params
  const url = upstream(name)

  if (!url) return notConfigured()

  const body = await req.json().catch(() => ({}))

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify(body),
    cache: 'no-store'
  })

  const json = await res.json().catch(() => null)

  return NextResponse.json(json ?? { isSuccess: false, message: 'Empty response from server' }, { status: res.status })
}

export async function DELETE(_req: Request, { params }: Context) {
  const session = await getServerSession(authOptions)
  const accessToken = session?.accessToken

  if (!accessToken) return notSignedIn()

  const { name } = await params
  const url = upstream(name)

  if (!url) return notConfigured()

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    cache: 'no-store'
  })

  const json = await res.json().catch(() => null)

  return NextResponse.json(json ?? { isSuccess: false, message: 'Empty response from server' }, { status: res.status })
}
