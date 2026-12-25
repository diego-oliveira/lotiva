import { NextResponse, type NextRequest } from 'next/server'

const publicPathPrefixes = [
  '/signin',
  '/auth',
  '/offline',
  '/manifest.webmanifest',
  '/sw.js',
  '/icons',
  '/p',
  '/uploads',
  '/api/auth',
  '/api/public',
  '/api/integrations/v1',
  '/api/webhooks/asaas',
  '/api/jobs/payments',
]

function hasSessionCookie(request: NextRequest) {
  return (
    request.cookies.has('next-auth.session-token') ||
    request.cookies.has('__Secure-next-auth.session-token')
  )
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  if (publicPathPrefixes.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next()
  }

  if (hasSessionCookie(request)) {
    return NextResponse.next()
  }

  if (pathname.startsWith('/api')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const publicBaseUrl = process.env.AUTH_URL || process.env.NEXTAUTH_URL || request.url
  const signInUrl = new URL('/signin', publicBaseUrl)
  const callbackUrl = new URL(`${pathname}${request.nextUrl.search}`, publicBaseUrl)
  signInUrl.searchParams.set('callbackUrl', callbackUrl.href)

  return NextResponse.redirect(signInUrl)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
